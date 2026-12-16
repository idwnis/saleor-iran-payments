/**
 * A pretend shop for trying payments on this computer. It talks to Saleor exactly like a real frontend:
 * as an anonymous shopper, through checkout and transaction mutations. Off unless TEST_SHOP=true.
 */
import type { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import type { Config } from "./config.ts";
import { APP_IDENTIFIER } from "./manifest.ts";
import { toman } from "./payments.ts";

const CHANNEL = "iran";
const PATH = "/test-shop";
const CHECKOUT = `id totalPrice { gross { amount currency } } totalBalance { amount } chargeStatus
  lines { quantity variant { name product { name } } }`;
const address = {
  firstName: "سارا",
  lastName: "آزمایشی",
  streetAddress1: "خیابان آزادی، پلاک ۱",
  city: "تهران",
  countryArea: "استان تهران",
  country: "IR",
  postalCode: "1193653471",
  phone: "+989121234567",
};

interface Checkout {
  id: string;
  totalPrice: { gross: { amount: number } };
  totalBalance: { amount: number };
  chargeStatus: string;
  lines: { quantity: number; variant: { name: string; product: { name: string } } }[];
}
interface Answer {
  errors: { field: string | null; message: string | null; code: string }[];
  [key: string]: any;
}

export function addTestShop(app: Hono, config: Config) {
  async function saleor(query: string, variables: object = {}): Promise<any> {
    const response = await fetch(config.saleorApiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const answer = (await response.json()) as { data: any; errors?: { message: string }[] };
    if (answer.errors?.[0]) throw new Error(answer.errors[0].message);
    return answer.data;
  }
  async function mutate(query: string, variables: object): Promise<Answer> {
    const answer = Object.values(await saleor(query, variables))[0] as Answer;
    if (answer.errors[0]) throw new Error(JSON.stringify(answer.errors));
    return answer;
  }

  const layout = (content: unknown) => html`<!doctype html>
    <html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>فروشگاه آزمایشی</title>
    <style>
      body { font: 16px/1.9 Vazirmatn, system-ui, sans-serif; max-width: 34rem; margin: 2rem auto; padding: 0 1rem; color: #222; }
      @font-face { font-family: Vazirmatn; src: url(/static/fonts/vazirmatn.woff2); font-weight: 100 900; }
      button { font: inherit; padding: .4rem 1rem; border-radius: 8px; border: 1px solid #888; background: #fff; cursor: pointer; }
      fieldset { border: 1px solid #ccc; border-radius: 8px; margin: 1rem 0; } label { display: block; }
      input[type=text] { font: inherit; padding: .3rem .6rem; width: 14rem; }
    </style></head>
    <body><h1>فروشگاه آزمایشی</h1>${content}</body></html>`;

  app.get(PATH, async (c) => {
    const id = getCookie(c, "test-checkout");
    const message = c.req.query("message");
    const notice = message ? html`<p role="status"><strong>${message}</strong></p>` : "";
    const checkout = id
      ? ((await saleor(`query($id: ID!) { checkout(id: $id) { ${CHECKOUT} } }`, { id })).checkout as Checkout | null)
      : null;
    if (!checkout) {
      const { products } = await saleor(
        `query($channel: String!) { products(first: 20, channel: $channel) { edges { node { name variants {
          id name pricing { price { gross { amount } } } } } } } }`,
        { channel: CHANNEL },
      );
      const variants = products.edges.flatMap(({ node }: any) =>
        node.variants
          .filter((variant: any) => variant.pricing?.price)
          .map((variant: any) => ({ ...variant, title: `${node.name} ${variant.name}` })),
      );
      return c.html(
        layout(html`${notice}<form method="post" action="${PATH}/new"><fieldset><legend>کالا</legend>
          ${variants.map(
            (variant: any, index: number) => html`<label><input type="radio" name="variant" value="${variant.id}" ${index === 0 ? "checked" : ""}>
              ${variant.title}، ${toman(variant.pricing.price.gross.amount)}</label>`,
          )}</fieldset><button>خرید</button></form>`),
      );
    }
    const owed = -checkout.totalBalance.amount;
    const { paymentGatewayInitialize } = await saleor(
      `mutation($id: ID!, $app: String!) { paymentGatewayInitialize(id: $id, paymentGateways: [{ id: $app }]) {
        gatewayConfigs { id data errors { message } } errors { message } } }`,
      { id: checkout.id, app: APP_IDENTIFIER },
    );
    const gateways = paymentGatewayInitialize.gatewayConfigs?.[0]?.data?.gateways ?? [];
    return c.html(
      layout(html`${notice}
        <p>${checkout.lines.map((line) => `${line.variant.product.name} × ${line.quantity}`).join("، ")}</p>
        <p>مبلغ کل: ${toman(checkout.totalPrice.gross.amount)}<br>مانده: <strong id="owed">${toman(owed)}</strong></p>
        <form method="post" action="${PATH}/pay"><fieldset><legend>درگاه</legend>
          ${gateways.map(
            (gateway: any, index: number) => html`<label><input type="radio" name="gateway" value="${gateway.id}" ${index === 0 ? "checked" : ""}>
              ${gateway.name} ${gateway.maxAmount ? `(سقف هر پرداخت ${toman(gateway.maxAmount)})` : ""}</label>`,
          )}
          ${gateways.length ? "" : "هیچ درگاهی فعال نیست."}</fieldset><button>پرداخت</button></form>
        <form method="post" action="${PATH}/leave"><button>سبد تازه</button></form>`),
    );
  });

  app.post(`${PATH}/new`, async (c) => {
    const { variant } = await c.req.parseBody();
    const { checkout } = await mutate(
      `mutation($input: CheckoutCreateInput!) { checkoutCreate(input: $input) {
        checkout { id shippingMethods { id name } } errors { field message code } } }`,
      {
        input: {
          channel: CHANNEL,
          email: "shopper@example.com",
          lines: [{ variantId: variant, quantity: 1 }],
          shippingAddress: address,
          billingAddress: address,
          languageCode: "FA_IR",
        },
      },
    );
    await mutate(
      `mutation($id: ID!, $method: ID!) { checkoutDeliveryMethodUpdate(id: $id, deliveryMethodId: $method) {
        errors { field message code } } }`,
      { id: checkout.id, method: checkout.shippingMethods[0]?.id },
    );
    setCookie(c, "test-checkout", checkout.id, { path: PATH, httpOnly: true, sameSite: "Lax" });
    return c.redirect(PATH);
  });

  app.post(`${PATH}/leave`, (c) => {
    deleteCookie(c, "test-checkout", { path: PATH });
    return c.redirect(PATH);
  });

  const back = (message: string) => `${PATH}?message=${encodeURIComponent(message)}`;

  app.post(`${PATH}/pay`, async (c) => {
    const id = getCookie(c, "test-checkout");
    const { gateway } = await c.req.parseBody();
    const { checkout } = (await saleor(`query($id: ID!) { checkout(id: $id) { ${CHECKOUT} } }`, { id })) as { checkout: Checkout };
    const { paymentGatewayInitialize } = await saleor(
      `mutation($id: ID!, $app: String!) { paymentGatewayInitialize(id: $id, paymentGateways: [{ id: $app }]) { gatewayConfigs { data } } }`,
      { id, app: APP_IDENTIFIER },
    );
    const { maxAmount } = paymentGatewayInitialize.gatewayConfigs[0].data.gateways.find((g: any) => g.id === gateway);
    const owed = -checkout.totalBalance.amount;
    const answer = await mutate(
      `mutation($id: ID!, $amount: PositiveDecimal, $gateway: PaymentGatewayToInitialize!) {
        transactionInitialize(id: $id, amount: $amount, paymentGateway: $gateway) {
          transaction { id } transactionEvent { type message } data errors { field message code } } }`,
      {
        id,
        amount: maxAmount ? Math.min(owed, maxAmount) : owed,
        gateway: { id: APP_IDENTIFIER, data: { gateway, returnUrl: `${config.appUrl}${PATH}/return` } },
      },
    );
    if (!answer.data?.paymentUrl) return c.redirect(back(answer.data?.message ?? answer.transactionEvent?.message));
    // A real frontend does the same: it remembers the payment before sending the shopper away.
    setCookie(c, "test-payment", answer.transaction.id, { path: PATH, httpOnly: true, sameSite: "Lax" });
    return c.redirect(answer.data.paymentUrl);
  });

  // Some gateways send the shopper back with a form. The browser then leaves out SameSite=Lax cookies, so the
  // shop first turns it into an ordinary visit to its own page.
  app.post(`${PATH}/return`, async (c) => {
    const fields = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([name, value]) => [name, String(value)]));
    return c.redirect(`${PATH}/return?${new URLSearchParams(fields)}`, 303);
  });

  app.get(`${PATH}/return`, async (c) => {
    const id = getCookie(c, "test-checkout");
    const payment = getCookie(c, "test-payment");
    if (!id || !payment) return c.redirect(back("پرداختی در جریان نیست"));
    const answer = await mutate(
      `mutation($id: ID!, $data: JSON) { transactionProcess(id: $id, data: $data) {
        transactionEvent { type message } data errors { field message code } } }`,
      { id: payment, data: c.req.query() },
    );
    const { type, message } = answer.transactionEvent;
    if (type !== "CHARGE_SUCCESS") return c.redirect(back(message));
    const { checkout } = (await saleor(`query($id: ID!) { checkout(id: $id) { ${CHECKOUT} } }`, { id })) as { checkout: Checkout | null };
    if (checkout && checkout.totalBalance.amount < 0) return c.redirect(back(`این بخش پرداخت شد. ${message}`));
    if (!checkout) return c.redirect(back("این سفارش پیش‌تر ثبت شده است"));
    const { order } = await mutate(
      `mutation($id: ID!) { checkoutComplete(id: $id) { order { number } errors { field message code } } }`,
      { id },
    );
    deleteCookie(c, "test-checkout", { path: PATH });
    return c.redirect(back(`سفارش ${Number(order.number).toLocaleString("fa-IR", { useGrouping: false })} ثبت شد. ${message}`));
  });
}
