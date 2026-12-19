import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { JWTVerifyGetKey } from "jose";
import type { Config } from "./config.ts";
import { readCart, type SoldThing } from "./cart.ts";
import { decrypt, encrypt } from "./crypto.ts";
import type { Gateways } from "./gateways/index.ts";
import { APP_IDENTIFIER, manifest } from "./manifest.ts";
import { dashboardPage, entryAddress, entryPage } from "./pages.ts";
import { finishPayment, gatewayList, openPayment, readHandReturn, readReference, refundPayment } from "./payments.ts";
import { listPayments, orderPayments, paymentsWith, readOwnApp, type SaleorApi, SaleorError, saveOwnSettings } from "./saleor/api.ts";
import type { Installation, InstallationStore } from "./saleor/installation.ts";
import { checkStaff, isSignedBySaleor } from "./saleor/keys.ts";
import {
  applyChanges,
  defaultSettings,
  isGatewayId,
  missingCodes,
  parseSettings,
  publicSettings,
  type Settings,
  SettingsError,
} from "./settings.ts";

export interface Deps {
  config: Config;
  keys: JWTVerifyGetKey;
  api: SaleorApi;
  store: InstallationStore;
  gateways: Gateways;
  log?: (message: string) => void;
}

interface Amount {
  amount: number;
}
interface WebhookEvent {
  recipient: { privateMetafield: string | null } | null;
  data?: unknown;
  merchantReference?: string;
  action?: { amount: number; currency: string };
  sourceObject?: { channel?: { currencyCode: string }; totalBalance?: Amount } & SoldThing;
  transaction?: { id?: string; pspReference: string; chargedAmount?: Amount; privateMetafield?: string | null; events: { pspReference: string }[] };
}

/** TorobPay takes no less than 200,000 rials. */
const CHECK_AMOUNT = 1_000_000;

const sameAddress = (a: string | undefined, b: string) => {
  try {
    return new URL(a ?? "").href.replace(/\/$/, "") === b.replace(/\/$/, "");
  } catch {
    return false;
  }
};

export function createApp({ config, keys, api, store, gateways, log = console.log }: Deps) {
  const app = new Hono();
  const openSettings = (saved: string | null | undefined): Settings =>
    saved ? parseSettings(decrypt(saved, config.secretKey)) : defaultSettings();

  app.onError((error, c) => {
    // Only the kind of error: messages from libraries may repeat what was sent.
    log(`${c.req.method} ${c.req.path} failed: ${error instanceof SaleorError ? error.message : error.name}`);
    return c.json({ error: error instanceof SaleorError ? "saleor" : "unexpected" }, 500);
  });
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    // Saman opens only for shoppers whose browser says which shop they come from.
    const isForBank = c.req.path === "/enter" || c.req.path.startsWith("/test-shop");
    c.header("Referrer-Policy", isForBank ? "strict-origin-when-cross-origin" : "no-referrer");
  });
  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024 }));
  app.get("/health", (c) => c.json({ status: "ok" }));
  app.use("/static/*", serveStatic({ root: "public", rewriteRequestPath: (path) => path.replace(/^\/static/, "") }));

  /* ---------- installing ---------- */

  app.get("/api/manifest", (c) => c.json(manifest(config.appUrl)));

  app.post("/api/register", async (c) => {
    if (!sameAddress(c.req.header("saleor-api-url"), config.saleorApiUrl)) {
      log("Installation refused: it did not come from SALEOR_API_URL.");
      return c.json({ error: "unknown_saleor" }, 403);
    }
    const { auth_token: token } = (await c.req.json().catch(() => ({}))) as { auth_token?: unknown };
    if (typeof token !== "string" || !token) return c.json({ error: "no_token" }, 400);
    // Anyone can call this address, so Saleor itself has to say whom the token belongs to.
    const own = await readOwnApp(api, token).catch(() => null);
    if (own?.identifier !== APP_IDENTIFIER) return c.json({ error: "wrong_token" }, 403);
    await store.set({ appId: own.id, token });
    log("Installed.");
    return c.json({ success: true });
  });

  /* ---------- webhooks from Saleor ---------- */

  const webhook = (path: string, answer: (event: WebhookEvent, settings: Settings) => object | Promise<object>) =>
    app.post(`/api/webhooks/${path}`, async (c) => {
      const body = await c.req.text();
      if (!(await isSignedBySaleor(keys, body, c.req.header("saleor-signature")))) {
        return c.json({ error: "signature" }, 401);
      }
      const event = JSON.parse(body) as WebhookEvent;
      const result = await answer(event, openSettings(event.recipient?.privateMetafield));
      // The messages are this app's own texts with the gateway's code; they hold no personal data.
      if ("result" in result) log(`${path}: ${String(result.result)} ${"message" in result ? String(result.message) : ""}`);
      return c.json(result);
    });
  const request = ({ action, merchantReference, data }: WebhookEvent) => ({
    amount: action?.amount ?? 0,
    currency: action?.currency ?? "",
    merchantReference: merchantReference ?? "",
    data,
  });
  const referencesOf = ({ transaction }: WebhookEvent) => (transaction?.events ?? []).map((event) => event.pspReference);
  /** When Saleor cannot be asked, the error makes Saleor record "no answer", and the payment can be retried. */
  const isUsedElsewhere = (transactionId: string | undefined) => async (pspReference: string) => {
    const installation = await store.get();
    if (!installation) throw new SaleorError("The app is not installed.");
    return (await paymentsWith(api, installation.token, pspReference)).some((id) => id !== transactionId);
  };

  webhook("gateway-initialize", ({ sourceObject }, settings) =>
    gatewayList(gateways, settings, sourceObject?.channel?.currencyCode ?? ""),
  );
  webhook("transaction-initialize", (event, settings) =>
    openPayment(gateways, settings, {
      ...request(event),
      cart: readCart(event.sourceObject),
      addressOf: (form) => entryAddress(config, form),
    }),
  );
  webhook("transaction-process", (event, settings) =>
    finishPayment(gateways, settings, {
      ...request(event),
      references: referencesOf(event),
      isUsedElsewhere: isUsedElsewhere(event.transaction?.id),
      // Saleor's balance is "paid minus total", so what is owed is below zero.
      owed: -(event.sourceObject?.totalBalance?.amount ?? 0),
    }),
  );
  webhook("transaction-refund", (event, settings) =>
    refundPayment(gateways, settings, {
      amount: event.action?.amount ?? 0,
      charged: event.transaction?.chargedAmount?.amount ?? 0,
      pspReference: event.transaction?.pspReference ?? null,
      handReturn: readHandReturn(event.transaction?.privateMetafield, event.action?.amount ?? 0, Date.now()),
    }),
  );

  /* ---------- the way into banks that want a form ---------- */

  app.get("/enter", (c) => entryPage(c, config));

  /* ---------- pages in the dashboard ---------- */

  app.get("/dashboard/*", (c) => dashboardPage(c, config));
  app.get("/dashboard", (c) => dashboardPage(c, config));

  type StaffAnswer = (c: Context, token: string, installation: Installation) => Promise<Response>;
  const forStaff = (answer: StaffAnswer) => async (c: Context) => {
    const installation = await store.get();
    if (!installation) return c.json({ error: "not_installed" }, 409);
    const token = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
    const check = await checkStaff(keys, token, installation.appId);
    if (check !== "ok") return c.json({ error: check }, check === "signed_out" ? 401 : 403);
    c.header("Cache-Control", "no-store");
    return answer(c, token, installation);
  };
  const loadSettings = async ({ token }: Installation) => openSettings((await readOwnApp(api, token))?.privateMetafield);

  app.get(
    "/api/settings",
    forStaff(async (c, _token, installation) => c.json(publicSettings(await loadSettings(installation)))),
  );

  app.put(
    "/api/settings",
    forStaff(async (c, _token, installation) => {
      try {
        const next = applyChanges(await loadSettings(installation), await c.req.json().catch(() => null));
        await saveOwnSettings(api, installation.token, installation.appId, encrypt(JSON.stringify(next), config.secretKey));
        return c.json(publicSettings(next));
      } catch (error) {
        if (error instanceof SettingsError) return c.json({ field: error.field, code: error.code }, 422);
        throw error;
      }
    }),
  );

  /** Opens a payment nobody will pay: the gateway's answer shows whether code, domain and server are accepted. */
  app.post(
    "/api/settings/check/:gateway",
    forStaff(async (c, _token, installation) => {
      const id = c.req.param("gateway");
      if (!isGatewayId(id)) return c.json({ error: "gateway" }, 404);
      const settings = await loadSettings(installation);
      const { codes, testMode } = settings.gateways[id];
      const returnUrl = settings.returnOrigins[0];
      if (!returnUrl) return c.json({ ok: false, reason: "returnOrigins" });
      if (!testMode && missingCodes(id, settings.gateways[id]).length) return c.json({ ok: false, reason: "codes" });
      const opened = await gateways[id].open({
        codes,
        testMode,
        amount: CHECK_AMOUNT,
        cart: {
          items: [{ id: 1, name: "بررسی اتصال", category: "بررسی", count: 1, amount: CHECK_AMOUNT }],
          shipping: 0,
          discount: 0,
        },
        returnUrl,
        description: "بررسی اتصال",
        orderReference: crypto.randomUUID(),
      });
      return c.json(opened.status === "opened" ? { ok: true, testMode } : { ok: false, message: opened.reason });
    }),
  );

  const withDetails = (payments: Awaited<ReturnType<typeof orderPayments>>) =>
    payments.flatMap((payment) => {
      const reference = readReference(payment.pspReference);
      // Attempts that were refused before reaching a gateway have no reference; payments of other apps have another one.
      return reference || !payment.pspReference
        ? [{ ...payment, gateway: reference?.id ?? null, testMode: reference?.testMode ?? false }]
        : [];
    });

  app.get(
    "/api/payments",
    forStaff(async (c, token) => {
      const { payments, next } = await listPayments(api, token, APP_IDENTIFIER, c.req.query("after") ?? null);
      return c.json({ payments: withDetails(payments), next });
    }),
  );
  app.get(
    "/api/orders/:id/payments",
    forStaff(async (c, token) => {
      const payments = await orderPayments(api, token, c.req.param("id") ?? "");
      return c.json({ payments: withDetails(payments).filter(({ gateway }) => gateway) });
    }),
  );

  return app;
}

