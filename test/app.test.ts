import assert from "node:assert/strict";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exportJWK, FlattenedSign, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { createApp } from "../src/app.ts";
import { decrypt, encrypt } from "../src/crypto.ts";
import { createGateways } from "../src/gateways/index.ts";
import { APP_IDENTIFIER } from "../src/manifest.ts";
import { entryAddress } from "../src/pages.ts";
import type { SaleorApi } from "../src/saleor/api.ts";
import { fileStore, type Installation } from "../src/saleor/installation.ts";
import { applyChanges, defaultSettings } from "../src/settings.ts";

const SECRET = "s".repeat(32);
const API = "https://api.shop.ir/graphql/";
const saleor = await generateKeyPair("RS256", { extractable: true });
const stranger = await generateKeyPair("RS256", { extractable: true });
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(saleor.publicKey)), alg: "RS256", use: "sig" }] });

/** Signs like Saleor: detached, with the payload itself not encoded. */
async function sign(body: string, key = saleor.privateKey) {
  const jws = await new FlattenedSign(new TextEncoder().encode(body))
    .setProtectedHeader({ alg: "RS256", b64: false, crit: ["b64"] })
    .sign(key);
  return `${jws.protected}..${jws.signature}`;
}

const staffToken = (claims: object = {}, key = saleor.privateKey, expires = "5m") =>
  new SignJWT({ app: "app-1", type: "thirdparty", user_permissions: ["HANDLE_PAYMENTS"], ...claims })
    .setProtectedHeader({ alg: "RS256" })
    .setExpirationTime(expires)
    .sign(key);

function setUp(installation: Installation | null = { appId: "app-1", token: "app-token" }) {
  let installed = installation;
  let saved: string | null = null;
  const logs: string[] = [];
  const api = (async (token: string, query: string, variables: any) => {
    if (query.includes("updatePrivateMetadata")) {
      saved = variables.input[0].value;
      return { updatePrivateMetadata: { errors: [] } };
    }
    if (token !== "app-token") throw new Error("Saleor does not know this token");
    return { app: { id: "app-1", identifier: APP_IDENTIFIER, privateMetafield: saved } };
  }) as SaleorApi;
  const app = createApp({
    config: {
      port: 0,
      appUrl: "https://pay.shop.ir",
      saleorApiUrl: API,
      dashboardOrigin: "https://admin.shop.ir",
      secretKey: SECRET,
      dataDir: "",
      isTestShopOn: false,
    },
    keys,
    api,
    store: { get: async () => installed, set: async (next) => void (installed = next) },
    gateways: createGateways((async () => Response.json({ data: { code: 100, authority: "S1" } })) as unknown as typeof fetch),
    log: (message) => logs.push(message),
  });
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method, headers, ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  return { send, logs, installed: () => installed, saved: () => saved };
}

const settings = applyChanges(defaultSettings(), {
  gateways: { zarinpal: { enabled: true } },
  returnOrigins: ["https://shop.ir"],
});
const webhookBody = JSON.stringify({
  recipient: { privateMetafield: encrypt(JSON.stringify(settings), SECRET) },
  data: { gateway: "zarinpal", returnUrl: "https://shop.ir/back" },
  merchantReference: "T1",
  action: { amount: 5_000_000, currency: "IRR" },
});

test("a webhook signed by Saleor opens a payment", async () => {
  const { send } = setUp();
  const answer = await send("POST", "/api/webhooks/transaction-initialize", webhookBody, {
    "saleor-signature": await sign(webhookBody),
  });
  assert.equal(answer.status, 200);
  assert.equal(((await answer.json()) as any).data.paymentUrl, "https://sandbox.zarinpal.com/pg/StartPay/S1");
});

test("a webhook that Saleor did not sign is refused", async () => {
  const { send } = setUp();
  const signatures = [undefined, "", "a.b.c", await sign(webhookBody, stranger.privateKey), await sign("{}")];
  for (const path of ["gateway-initialize", "transaction-initialize", "transaction-process", "transaction-refund"]) {
    for (const signature of signatures) {
      const headers = signature === undefined ? {} : { "saleor-signature": signature };
      assert.equal((await send("POST", `/api/webhooks/${path}`, webhookBody, headers as Record<string, string>)).status, 401);
    }
  }
});

test("installing works only for our Saleor, with a token Saleor accepts", async () => {
  const from = { "saleor-api-url": API };
  const { send, installed } = setUp(null);
  assert.equal((await send("POST", "/api/register", { auth_token: "app-token" })).status, 403);
  assert.equal((await send("POST", "/api/register", { auth_token: "app-token" }, { "saleor-api-url": "https://evil.ir/graphql/" })).status, 403);
  assert.equal((await send("POST", "/api/register", { auth_token: "made-up" }, from)).status, 403);
  assert.equal((await send("POST", "/api/register", {}, from)).status, 400);
  assert.equal(installed(), null);
  assert.equal((await send("POST", "/api/register", { auth_token: "app-token" }, from)).status, 200);
  assert.deepEqual(installed(), { appId: "app-1", token: "app-token" });
});

test("settings need a signed-in staff member who may handle payments", async () => {
  const { send } = setUp();
  const status = async (token: string) =>
    (await send("GET", "/api/settings", undefined, { authorization: `Bearer ${token}` })).status;
  assert.equal((await send("GET", "/api/settings")).status, 401);
  assert.equal(await status(await staffToken({}, stranger.privateKey)), 401);
  assert.equal(await status(await staffToken({}, saleor.privateKey, "-1m")), 401);
  assert.equal(await status(await staffToken({ app: "app-2" })), 401);
  assert.equal(await status(await staffToken({ type: "access" })), 401);
  assert.equal(await status(await staffToken({ user_permissions: ["MANAGE_ORDERS"] })), 403);
  assert.equal(await status(await staffToken()), 200);
});

test("saving encrypts the code and never sends it back or logs it", async () => {
  const { send, saved, logs } = setUp();
  const code = "1344b5d4-0048-11e8-94db-005056a205be";
  const headers = { authorization: `Bearer ${await staffToken()}` };
  const answer = await send("PUT", "/api/settings", { gateways: { zarinpal: { codes: { merchant: code } } } }, headers);
  assert.equal(answer.status, 200);
  assert.ok(!(await answer.text()).includes(code));
  assert.ok(!saved()!.includes(code));
  assert.ok(decrypt(saved()!, SECRET).includes(code));
  const wrong = await send("PUT", "/api/settings", { gateways: { zarinpal: { codes: { merchant: "x" } } } }, headers);
  assert.equal(wrong.status, 422);
  assert.deepEqual(await wrong.json(), { field: "zarinpal.merchant", code: "invalid_code" });
  assert.ok(!logs.join().includes(code));
});

test("the page that enters a bank only takes addresses this app made", async () => {
  const { send } = setUp();
  const config = { appUrl: "", secretKey: SECRET } as Parameters<typeof entryAddress>[0];
  const good = entryAddress(config, { action: "https://bank.ir/pay", fields: { Token: `"><script>` } });
  const page = await send("GET", good);
  const text = await page.text();
  assert.equal(page.status, 200);
  assert.ok(text.includes('action="https://bank.ir/pay"') && !text.includes('"><script>'));
  assert.equal((await send("GET", "/enter?to=made-up")).status, 400);
  const foreign = entryAddress({ ...config, secretKey: "x".repeat(32) }, { action: "https://evil.ir", fields: {} });
  assert.equal((await send("GET", foreign)).status, 400);
});

test("only the dashboard may show the pages", async () => {
  const policy = (await setUp().send("GET", "/dashboard/payments")).headers.get("content-security-policy");
  assert.match(policy ?? "", /frame-ancestors https:\/\/admin\.shop\.ir$/);
});

test("the saved token can be read only by its owner", async () => {
  const directory = join(await mkdtemp(join(tmpdir(), "payments-")), "data");
  const store = fileStore(directory);
  assert.equal(await store.get(), null);
  await store.set({ appId: "a", token: "t" });
  assert.equal((await stat(join(directory, "installation.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await fileStore(directory).get(), { appId: "a", token: "t" });
});
