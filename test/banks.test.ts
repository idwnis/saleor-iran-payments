/** The gateways that cannot be tried without an account: their messages, and what they must never accept. */
import assert from "node:assert/strict";
import { constants, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { test } from "node:test";
import { readCart } from "../src/cart.ts";
import { describeCart } from "../src/gateways/credit.ts";
import { orderNumber } from "../src/gateways/http.ts";
import { createGateways, type Gateways } from "../src/gateways/index.ts";
import { envelope } from "../src/gateways/irankish.ts";
import { sign } from "../src/gateways/sadad.ts";
import type { ConfirmInput } from "../src/gateways/types.ts";
import { gatewayIds } from "../src/settings.ts";

const ORDER = "c3f8d7ac-be9c-446a-bc2e-acaced82ccf7";
const NUMBER = orderNumber(ORDER);
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const codes = {
  merchant: "shop",
  terminal: "12345678",
  acceptor: "992180012345678",
  username: "user<&>",
  password: "0123456789ABCDEF",
  clientId: "id",
  clientSecret: "hidden",
  key: Buffer.alloc(24, 7).toString("base64"),
  publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
};
const account = { codes, testMode: false };
const opening = {
  ...account,
  amount: 5_000_000,
  returnUrl: "https://shop.ir/back?a=1&b=2",
  description: "x",
  orderReference: ORDER,
  mobile: "09121234567",
  cart: { items: [{ id: 384, name: "گوشی", category: "موبایل", count: 2, amount: 2_500_000 }], shipping: 0, discount: 0 },
};
const confirming = (changes: Partial<ConfirmInput> = {}): ConfirmInput => ({
  ...account,
  amount: 5_000_000,
  reference: "own-token",
  orderReference: ORDER,
  returned: {},
  savedReferences: ["own-token"],
  isUsedElsewhere: async () => false,
  ...changes,
});

type Reply = object | string | Error;
/** Answers by part of the address; a list is used up one by one, its last entry repeats. */
function world(replies: Record<string, Reply | Reply[]>) {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body ?? ""), headers: init.headers as Record<string, string> });
    const reply = Object.entries(replies).find(([part]) => url.includes(part) || String(init.body).includes(part))?.[1];
    const one = Array.isArray(reply) ? (reply.length > 1 ? reply.shift() : reply[0]) : reply;
    if (one === undefined || one instanceof Error) throw one ?? new Error(`no reply for ${url}`);
    return new Response(typeof one === "string" ? one : JSON.stringify(one));
  }) as unknown as typeof fetch;
  return { calls, ...createGateways(fetcher) };
}
const soap = (fields: string) => `<?xml version="1.0"?><soap:Envelope><soap:Body><r>${fields}</r></soap:Body></soap:Envelope>`;

/* ---------- for all of them ---------- */

const everything = {
  RefNum: "receipt-1", trans_id: "5", SaleReferenceId: "77", retrievalReferenceNumber: "77", systemTraceAuditNumber: "1",
  digitalreceipt: "receipt-1", paymentRefId: "77", trackingCode: "track-77",
};

test("no gateway turns a lost or senseless answer into a payment or a failure", async () => {
  for (const answer of [new Error("timeout"), "<html>", "{}", "null", "[]", '""', "0"]) {
    const gateways = createGateways((async () => {
      if (answer instanceof Error) throw answer;
      return new Response(answer);
    }) as unknown as typeof fetch);
    for (const id of gatewayIds) {
      const confirmed = await gateways[id].confirm(confirming({ returned: everything }));
      assert.equal(confirmed.status, "unknown", `${id} after ${answer}`);
      assert.equal((await gateways[id].open(opening)).status, "failed", `${id} after ${answer}`);
    }
  }
});

test("a receipt from the browser pays for one order only, whichever bank it is", async () => {
  const banks: [keyof Gateways, Record<string, Reply>, object][] = [
    ["mellat", { bpVerifySettleRequest: soap("<return>0</return>") }, { SaleReferenceId: "77" }],
    ["irankish", { confirmation: { status: true, responseCode: "00", result: {} } }, { retrievalReferenceNumber: "77", systemTraceAuditNumber: "1" }],
    ["saderat", { Advice: { Status: "Ok", ReturnId: 5_000_000 } }, { digitalreceipt: "receipt-1" }],
    ["payping", { verify: { cardNumber: "6219****8080" } }, { data: '{"paymentRefId":77}' }],
    ["digipay", { oauth: { access_token: "t" }, "purchases/verify": { result: { status: 0 } } }, { trackingCode: "track-77" }],
  ];
  for (const [id, replies, returned] of banks) {
    const bank = world(replies)[id];
    const input = { returned: returned as Record<string, unknown> };
    assert.equal((await bank.confirm(confirming(input))).status, "paid", id);
    assert.equal((await bank.confirm(confirming({ ...input, orderReference: "another-order" }))).status, "failed", id);
    const afterRestart = world(replies)[id];
    const known = { ...input, isUsedElsewhere: async () => true };
    assert.equal((await afterRestart.confirm(confirming(known))).status, "failed", id);
  }
});

test("without a receipt nothing is asked and nothing is paid", async () => {
  for (const id of ["mellat", "irankish", "saderat", "payping", "digipay"] as const) {
    const bank = world({});
    for (const returned of [{}, { ...everything, SaleReferenceId: "1 2", retrievalReferenceNumber: "x", digitalreceipt: "a b c d", paymentRefId: "0", trackingCode: "?" }]) {
      assert.equal((await bank[id].confirm(confirming({ returned }))).status, "failed", id);
    }
    assert.equal(bank.calls.length, 0, id);
  }
});

test("a receipt the bank calls repeated counts only for the order that asked before", async () => {
  const cases: [keyof Gateways, Record<string, Reply[]>, Record<string, unknown>][] = [
    ["mellat", { bpVerifySettleRequest: [new Error("lost"), soap("<return>43</return>")] }, { SaleReferenceId: "77" }],
    ["saderat", { Advice: [new Error("lost"), { Status: "Duplicate", ReturnId: 5_000_000 }] }, { digitalreceipt: "receipt-1" }],
    ["payping", { verify: [new Error("lost"), { metaData: { message: { CardNumber: "6219****8080" } } }] }, { paymentRefId: "77" }],
  ];
  for (const [id, replies, returned] of cases) {
    const second = Object.fromEntries(Object.entries(replies).map(([part, list]) => [part, list[1]!]));
    assert.equal((await world(second)[id].confirm(confirming({ returned }))).status, "failed", id);
    const bank = world(replies)[id];
    assert.equal((await bank.confirm(confirming({ returned }))).status, "unknown", id);
    assert.equal((await bank.confirm(confirming({ returned }))).status, "paid", id);
  }
});

/* ---------- one by one ---------- */

test("Mellat: the order number is ours, whatever the browser says, and texts are escaped", async () => {
  const { mellat, calls } = world({ bpPayRequest: soap("<return>0,AF82</return>"), bpVerifySettleRequest: soap("<return>0</return>") });
  const opened = await mellat.open(opening);
  assert.deepEqual(opened, {
    status: "opened",
    reference: "AF82",
    form: { action: "https://bpm.shaparak.ir/pgwchannel/startpay.mellat", fields: { RefId: "AF82" } },
  });
  assert.ok(calls[0]!.body.includes("<userName>user&#60;&#38;&#62;</userName>"));
  assert.ok(calls[0]!.body.includes("<callBackUrl>https://shop.ir/back?a=1&#38;b=2</callBackUrl>"));
  await mellat.confirm(confirming({ returned: { SaleReferenceId: "77", SaleOrderId: "999" } }));
  assert.ok(calls[1]!.body.includes(`<saleOrderId>${NUMBER}</saleOrderId>`) && !calls[1]!.body.includes("999"));
  assert.equal(mellat.wasCancelled({ ResCode: "17" }), true);
});

test("the order number for banks is a safe whole number", () => {
  assert.ok(Number.isSafeInteger(NUMBER) && NUMBER > 0);
  assert.ok(Number.isSafeInteger(orderNumber("ffffffff-ffff-4fff-8fff-ffffffffffff")));
  assert.equal(orderNumber(ORDER), NUMBER);
});

test("Sadad: signs like its manual, and checks amount and order", async () => {
  const key = codes.key;
  const decipher = createDecipheriv("des-ede3-ecb", Buffer.from(key, "base64"), null);
  assert.equal(decipher.update(sign("1;2;3", key), "base64", "utf8") + decipher.final("utf8"), "1;2;3");
  assert.equal(typeof sign("x", Buffer.alloc(16, 1).toString("base64")), "string");
  const confirm = async (answer: object) => (await world({ Verify: answer }).sadad.confirm(confirming())).status;
  const good = { ResCode: 0, Amount: 5_000_000, OrderId: NUMBER, RetrivalRefNo: "1" };
  assert.equal(await confirm(good), "paid");
  assert.equal(await confirm({ ...good, ResCode: "100" }), "paid");
  assert.equal(await confirm({ ...good, Amount: 1 }), "failed");
  assert.equal(await confirm({ ...good, OrderId: 1 }), "failed");
  assert.equal(await confirm({ ResCode: "-1" }), "failed");
});

test("IranKish: the bank can open the envelope", () => {
  const { data, iv } = envelope(codes, 5_000_000);
  const opened = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(data, "hex"));
  assert.equal(opened.length, 48);
  assert.equal(Buffer.from(iv, "hex").length, 16);
  // Encrypting the expected text with the key inside must give the hash inside.
  const key = opened.subarray(0, 16);
  const text = Buffer.from(`${codes.terminal}${codes.password}00000500000000`, "hex");
  const { createCipheriv } = process.getBuiltinModule("node:crypto");
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.from(iv, "hex"));
  const hidden = Buffer.concat([cipher.update(text), cipher.final()]);
  assert.deepEqual(opened.subarray(16), createHash("sha256").update(hidden).digest());
});

test("Parsian and Eghtesad Novin: paid needs the bank's own number", async () => {
  const parsian = async (fields: string) => (await world({ Confirm: soap(fields) }).parsian.confirm(confirming())).status;
  assert.equal(await parsian("<Status>0</Status><RRN>123</RRN><CardNumberMasked>6219****8080</CardNumberMasked>"), "paid");
  assert.equal(await parsian("<Status>0</Status><RRN>0</RRN>"), "unknown");
  assert.equal(await parsian("<Status>-138</Status><RRN>0</RRN>"), "failed");
  assert.equal(await parsian("<Status>-126</Status><RRN>0</RRN>"), "unknown");
  const pna = async (answer: object) => (await world({ confirm: answer }).eghtesadnovin.confirm(confirming())).status;
  assert.equal(await pna({ status: 0, rrn: 123 }), "paid");
  assert.equal(await pna({ status: 0, rrn: 0 }), "unknown");
  assert.equal(await pna({ status: -138, rrn: 0 }), "failed");
});

test("Pasargad signs in first, and a wrong password is no payment", async () => {
  const { pasargad, calls } = world({ getToken: { token: "T" }, purchase: { resultCode: 0, data: { urlId: "u1" } } });
  assert.deepEqual(await pasargad.open(opening), { status: "opened", reference: "u1", paymentUrl: "https://pep.shaparak.ir/dorsa1/u1" });
  assert.equal(calls[1]!.headers.Authorization, "Bearer T");
  const refused = world({ getToken: { resultCode: 13407 } }).pasargad;
  assert.equal((await refused.open(opening)).status, "failed");
  assert.equal((await refused.confirm(confirming())).status, "unknown");
});

test("NextPay: -1 means opened, 0 means paid, and refunds send the amount", async () => {
  const { nextpay, calls } = world({ "gateway/token": { code: -1, trans_id: "t-1" }, verify: [{ code: 0, Shaparak_Ref_Id: "9" }, { code: -90 }] });
  assert.equal((await nextpay.open(opening)).status, "opened");
  assert.equal(JSON.parse(calls[0]!.body).currency, "IRR");
  assert.equal((await nextpay.confirm(confirming())).status, "paid");
  assert.equal((await nextpay.reverse!({ ...account, reference: "t-1", amount: 5_000_000 })).status, "reversed");
  assert.equal(JSON.parse(calls[2]!.body).amount, 5_000_000);
  assert.equal((await world({ verify: { code: -1 } }).nextpay.confirm(confirming())).status, "unknown");
  assert.equal((await world({ verify: { code: -4 } }).nextpay.confirm(confirming())).status, "failed");
});

/* ---------- instalments ---------- */

const LOGIN = { access_token: "T", expires_in: 3600 };

test("instalments: the goods are paid only after settling", async () => {
  for (const id of ["snapppay", "torobpay"] as const) {
    const ok = { successful: true, response: { transactionId: ORDER } };
    const no = { successful: false, errorData: { errorCode: 1011 } };
    const status = (state: string) => ({ successful: true, response: { status: state } });
    const confirm = (replies: Record<string, Reply>) => world({ oauth: LOGIN, ...replies })[id].confirm(confirming()).then((a) => a.status);
    assert.equal(await confirm({ verify: ok, settle: ok }), "paid");
    assert.equal(await confirm({ verify: ok, settle: no }), "unknown");
    assert.equal(await confirm({ verify: new Error("lost"), status: status("VERIFY"), settle: ok }), "paid");
    assert.equal(await confirm({ verify: no, status: status("SETTLE") }), "paid");
    assert.equal(await confirm({ verify: no, status: status("PENDING") }), "unknown");
    assert.equal(await confirm({ verify: no, status: status("REVERT") }), "failed");
  }
});

test("instalments: the payment page must be the service's own", async () => {
  const token = (url: string) => ({ successful: true, response: { paymentToken: "p1", paymentPageUrl: url } });
  const open = (url: string) => world({ oauth: LOGIN, "v1/token": token(url) }).snapppay.open(opening).then((a) => a.status);
  assert.equal(await open("https://pay.snapppay.ir/x"), "opened");
  for (const url of ["https://evil.ir", "https://snapppay.ir.evil.ir", "http://pay.snapppay.ir", "javascript:alert(1)"]) {
    assert.equal(await open(url), "failed", url);
  }
});

test("instalments: sign-in is kept, and the parts of the amount add up", async () => {
  const { torobpay, calls } = world({ oauth: LOGIN, "v1/token": { successful: true, response: { paymentToken: "p", paymentPageUrl: "https://torobpay.com/p" } } });
  await torobpay.open(opening);
  await torobpay.open(opening);
  assert.equal(calls.filter(({ url }) => url.includes("oauth")).length, 1);
  assert.equal(JSON.parse(calls[1]!.body).mobile, "+989121234567");

  const cart = { items: [{ id: 1, name: "a", category: "b", count: 3, amount: 1_000_000 }], shipping: 500_000, discount: 200_000 };
  for (const amount of [3_300_000, 1_000_000, 3_500_000]) {
    const parts = describeCart({ ...opening, cart, amount })!;
    assert.equal(amount + parts.discountAmount + parts.externalSourceAmount, parts.cartList[0]!.totalAmount);
  }
  assert.equal(describeCart({ ...opening, cart, amount: 3_500_001 }), null);
});

test("the cart is read from a checkout and from an order", () => {
  const id = Buffer.from("ProductVariant:384").toString("base64");
  const gross = (amount: number) => ({ gross: { amount } });
  const checkout = readCart({
    lines: [{ quantity: 3, totalPrice: gross(10_000_000), variant: { id, name: "مشکی", product: { name: "گوشی", category: { name: "موبایل" } } } }],
    shippingPrice: gross(900_000),
    discount: { amount: 5 },
  });
  assert.deepEqual(checkout, { items: [{ id: 384, name: "گوشی مشکی", category: "موبایل", count: 3, amount: 3_333_334 }], shipping: 900_000, discount: 5 });
  const order = readCart({ orderLines: [{ quantity: 1, productName: "گوشی", variantName: "", totalPrice: gross(5), variant: null }], discounts: [{ amount: { amount: 2 } }] });
  assert.deepEqual(order, { items: [{ id: 1, name: "گوشی", category: "کالا", count: 1, amount: 5 }], shipping: 0, discount: 2 });
  assert.deepEqual(readCart(undefined), { items: [], shipping: 0, discount: 0 });
});
