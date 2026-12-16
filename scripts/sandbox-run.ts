/**
 * Real payments through Saleor and Zibal's test gateway, where no money moves.
 * Needs a LOCAL Saleor prepared by `npm run local-demo`, with Zibal on and in test mode.
 */
import assert from "node:assert/strict";

const API = process.env.SALEOR_API_URL ?? "";
const RETURN_URL = `${process.env.APP_URL}/test-shop/return`;
const APP = "saleor.iran-payments";
if (new URL(API).hostname !== "localhost") throw new Error("This script only works with a Saleor on localhost.");

async function saleor(query: string, variables: object = {}, token = ""): Promise<any> {
  const response = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ query, variables }),
  });
  const { data, errors } = (await response.json()) as any;
  if (errors) throw new Error(errors[0].message);
  return data;
}

const address = { firstName: "سارا", lastName: "آزمایشی", streetAddress1: "خیابان آزادی", city: "تهران", countryArea: "استان تهران", country: "IR", postalCode: "1193653471" };
const { products } = await saleor(`{ products(first: 20, channel: "iran") { edges { node { variants { id pricing { price { gross { amount } } } } } } } }`);
const variants = products.edges
  .flatMap(({ node }: any) => node.variants)
  .filter((variant: any) => variant.pricing?.price)
  .toSorted((a: any, b: any) => a.pricing.price.gross.amount - b.pricing.price.gross.amount);

async function newCheckout(variant: string): Promise<string> {
  const { checkoutCreate } = await saleor(
    `mutation($input: CheckoutCreateInput!) { checkoutCreate(input: $input) { checkout { id shippingMethods { id } } errors { message } } }`,
    { input: { channel: "iran", email: "shopper@example.com", lines: [{ variantId: variant, quantity: 1 }], shippingAddress: address, billingAddress: address } },
  );
  const { id, shippingMethods } = checkoutCreate.checkout;
  await saleor(`mutation($id: ID!, $method: ID!) { checkoutDeliveryMethodUpdate(id: $id, deliveryMethodId: $method) { errors { message } } }`, { id, method: shippingMethods[0].id });
  return id;
}
const owed = async (id: string) =>
  0 - (await saleor(`query($id: ID!) { checkout(id: $id) { totalBalance { amount } } }`, { id })).checkout.totalBalance.amount;

async function open(checkout: string, amount: number) {
  const { transactionInitialize: answer } = await saleor(
    `mutation($id: ID!, $amount: PositiveDecimal, $gateway: PaymentGatewayToInitialize!) {
      transactionInitialize(id: $id, amount: $amount, paymentGateway: $gateway) {
        transaction { id } transactionEvent { type message } data errors { message } } }`,
    { id: checkout, amount, gateway: { id: APP, data: { gateway: "zibal", returnUrl: RETURN_URL } } },
  );
  return { payment: answer.transaction.id as string, ...answer.transactionEvent, url: answer.data.paymentUrl as string | undefined };
}

/** Presses "successful" or "failed" on Zibal's test page and returns what Zibal adds to the return address. */
async function atZibal(url: string, button: "pay" | "cancel") {
  const page = await (await fetch(url)).text();
  const link = /https:\/\/gateway\.zibal\.ir\/redirect\/[0-9a-f]+/.exec(page)?.[0];
  assert.ok(link, "Zibal's test page has changed");
  const last = await (await fetch(button === "pay" ? link : `${link}?cancel=1`)).text();
  const back = last.replaceAll("&amp;", "&").match(/http:\/\/localhost[^"'\s<\\]+trackId=[^"'\s<\\]+/)?.[0];
  assert.ok(back, "Zibal's last page has changed");
  return Object.fromEntries(new URL(back).searchParams);
}

async function finish(payment: string, data: object) {
  const { transactionProcess: answer } = await saleor(
    `mutation($id: ID!, $data: JSON) { transactionProcess(id: $id, data: $data) { transactionEvent { type message amount { amount } } errors { message } } }`,
    { id: payment, data },
  );
  return answer.transactionEvent as { type: string; message: string };
}
async function complete(id: string) {
  const { checkoutComplete: answer } = await saleor(
    `mutation($id: ID!) { checkoutComplete(id: $id) { order { number } errors { code message } } }`,
    { id },
  );
  return answer;
}
const step = (text: string) => console.log(`✔ ${text}`);

const [cheap, expensive] = [variants[0].id, variants.at(-1).id];

{
  const checkout = await newCheckout(cheap);
  const total = await owed(checkout);
  const { payment, url } = await open(checkout, total);
  const early = await complete(checkout);
  assert.ok(!early.order, "an unpaid checkout must not become an order");
  step("an unpaid checkout cannot become an order");
  const returned = await atZibal(url!, "pay");
  assert.equal((await finish(payment, returned)).type, "CHARGE_SUCCESS");
  const again = await finish(payment, returned);
  assert.equal(again.type, "CHARGE_SUCCESS");
  assert.equal(await owed(checkout), 0);
  step("paying works, and refreshing the return page charges nothing more");
  const { order } = await complete(checkout);
  assert.ok(order);
  step(`order ${order.number} was placed`);
}
{
  const checkout = await newCheckout(cheap);
  const total = await owed(checkout);
  const { payment, url } = await open(checkout, total);
  assert.equal((await finish(payment, await atZibal(url!, "cancel"))).type, "CHARGE_FAILURE");
  assert.equal(await owed(checkout), total);
  step("cancelling leaves the cart as it was");
}
{
  const checkout = await newCheckout(cheap);
  const total = await owed(checkout);
  const { payment } = await open(checkout, total);
  assert.equal((await finish(payment, { success: "1", status: "2", trackId: "1" })).type, "CHARGE_FAILURE");
  assert.equal(await owed(checkout), total);
  step("a made-up return address pays nothing");
}
{
  const checkout = await newCheckout(cheap);
  const total = await owed(checkout);
  const [first, second] = [await open(checkout, total), await open(checkout, total)];
  const [a, b] = [await atZibal(first.url!, "pay"), await atZibal(second.url!, "pay")];
  assert.equal((await finish(first.payment, a)).type, "CHARGE_SUCCESS");
  const refused = await finish(second.payment, b);
  assert.equal(refused.type, "CHARGE_FAILURE");
  assert.equal(await owed(checkout), 0);
  step("paying the same cart twice: the second payment is not confirmed");
}
{
  const LIMIT = 1_000_000_000;
  const checkout = await newCheckout(expensive);
  const total = await owed(checkout);
  let parts = 0;
  for (let rest = total; rest > 0; rest = await owed(checkout)) {
    const { payment, url } = await open(checkout, Math.min(rest, LIMIT));
    assert.equal((await finish(payment, await atZibal(url!, "pay"))).type, "CHARGE_SUCCESS");
    parts++;
    if (parts === 1) assert.ok(!(await complete(checkout)).order, "a partly paid checkout must not become an order");
  }
  assert.equal(parts, 2);
  const { order } = await complete(checkout);
  assert.ok(order);
  step(`an order of ${(total / 10).toLocaleString("en")} toman was paid in ${parts} parts: order ${order.number}`);
}
