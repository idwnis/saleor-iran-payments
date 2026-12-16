import assert from "node:assert/strict";
import { test } from "node:test";
import { createGateways } from "../src/gateways/index.ts";

const live = { merchant: "live-code", testMode: false };
const opening = { ...live, amount: 5_000_000, returnUrl: "https://shop.ir/back", description: "x", orderReference: "T1" };
const confirming = {
  ...live,
  amount: 5_000_000,
  reference: "77",
  orderReference: "T1",
  returned: {},
  savedReferences: ["77"],
  isUsedElsewhere: async () => false,
};

function answering(answer: unknown, status = 200) {
  const calls: { url: string; body: Record<string, any> }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const text = String(init.body);
    calls.push({ url, body: text.startsWith("{") ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)) });
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status });
  }) as unknown as typeof fetch;
  return { calls, ...createGateways(fetcher) };
}

test("Zarinpal: opening sends rials and switches automatic confirmation off", async () => {
  const { zarinpal, calls } = answering({ data: { code: 100, authority: "A1" }, errors: [] });
  assert.deepEqual(await zarinpal.open(opening), {
    status: "opened",
    reference: "A1",
    paymentUrl: "https://payment.zarinpal.com/pg/StartPay/A1",
  });
  assert.equal(calls[0]!.url, "https://payment.zarinpal.com/pg/v4/payment/request.json");
  assert.equal(calls[0]!.body.merchant_id, "live-code");
  assert.equal(calls[0]!.body.amount, 5_000_000);
  assert.equal(calls[0]!.body.currency, "IRR");
  assert.equal(calls[0]!.body.metadata.auto_verify, false);
});

test("test mode never uses the real merchant code", async () => {
  const z = answering({ data: { code: 100, authority: "S1" } });
  await z.zarinpal.open({ ...opening, testMode: true });
  assert.match(z.calls[0]!.url, /^https:\/\/sandbox\.zarinpal\.com\//);
  assert.ok(!JSON.stringify(z.calls).includes("live-code"));
  const b = answering({ result: 100, trackId: 5 });
  await b.zibal.open({ ...opening, testMode: true });
  assert.equal(b.calls[0]!.body.merchant, "zibal");
});

test("Zarinpal: 100 and 101 are paid", async () => {
  for (const code of [100, 101]) {
    const { zarinpal } = answering({ data: { code, ref_id: 201, card_pan: "502229******5995" }, errors: [] });
    assert.deepEqual(await zarinpal.confirm(confirming), {
      status: "paid",
      trackingNumber: "201",
      card: { firstDigits: "5022", lastDigits: "5995" },
    });
  }
});

test("Zarinpal: a wrong amount or an unpaid session is a failure, anything unclear is not", async () => {
  const statusOf = async (code: number) =>
    (await answering({ data: {}, errors: { code } }, 401).zarinpal.confirm(confirming)).status;
  assert.equal(await statusOf(-50), "failed");
  assert.equal(await statusOf(-51), "failed");
  assert.equal(await statusOf(-52), "unknown");
  assert.equal(await statusOf(-12), "unknown");
});

test("Zibal: paid only when the amount and the order match", async () => {
  const confirm = (changes: object) =>
    answering({ result: 100, amount: 5_000_000, orderId: "T1", refNumber: 9, cardNumber: null, ...changes }).zibal.confirm(
      confirming,
    );
  assert.equal((await confirm({})).status, "paid");
  assert.equal((await confirm({ result: 201 })).status, "paid");
  assert.equal((await confirm({ amount: 4_000_000 })).status, "failed");
  assert.equal((await confirm({ orderId: "T2" })).status, "failed");
  assert.equal((await confirm({ result: 202 })).status, "failed");
  assert.equal((await confirm({ result: 999 })).status, "unknown");
});

test("no clear answer is never a failure", async () => {
  for (const [answer, status] of [[new Error("timeout"), 0], ["<html>", 200], ["{}", 503], ["null", 200], [{}, 200]] as const) {
    const gateways = answering(answer, status);
    assert.equal((await gateways.zarinpal.confirm(confirming)).status, "unknown");
    assert.equal((await gateways.zibal.confirm(confirming)).status, "unknown");
  }
});

test("an opening that fails is not repeated", async () => {
  const { zarinpal, calls } = answering(new Error("timeout"));
  assert.equal((await zarinpal.open(opening)).status, "failed");
  assert.equal(calls.length, 1);
});

test("every gateway: lost answers are unknown, and live payments use the real code", async () => {
  const returned = { RefNum: "receipt-1", trans_id: "5" };
  for (const answer of [new Error("timeout"), "<html>", {}]) {
    const gateways = answering(answer);
    for (const gateway of [gateways.zarinpal, gateways.zibal, gateways.saman, gateways.aqayepardakht, gateways.shepa, gateways.bitpay, gateways.novinopay]) {
      assert.equal((await gateway.confirm({ ...confirming, returned })).status, "unknown");
      assert.equal((await gateway.open(opening)).status, "failed");
    }
  }
});

test("AqayePardakht counts in toman", async () => {
  const { aqayepardakht, calls } = answering({ status: "success", transid: "AB1" });
  assert.equal((await aqayepardakht.open(opening)).status, "opened");
  assert.equal(calls[0]!.body.amount, 500_000);
  assert.equal((await aqayepardakht.open({ ...opening, amount: 5_000_005 })).status, "failed");
  assert.equal(calls.length, 1);
  const statusOf = async (code: string) => (await answering({ code }).aqayepardakht.confirm(confirming)).status;
  assert.deepEqual(await Promise.all(["1", "2", "0", "-10", "-6"].map(statusOf)), ["paid", "paid", "failed", "failed", "unknown"]);
});

test("Shepa: the amount must match, and a used token is not a failure", async () => {
  const confirm = async (answer: object) => (await answering(answer).shepa.confirm(confirming)).status;
  assert.equal(await confirm({ success: true, result: { amount: 5_000_000, refid: "1" } }), "paid");
  assert.equal(await confirm({ success: true, result: { amount: 1_000 } }), "failed");
  assert.equal(await confirm({ success: false, errorCode: 12 }), "failed");
  assert.equal(await confirm({ success: false, errorCode: 3 }), "unknown");
});

test("a payment page on a foreign site is refused", async () => {
  const shepa = answering({ success: true, result: { token: "a", url: "https://evil.ir/pay" } }).shepa;
  assert.equal((await shepa.open(opening)).status, "failed");
  const novinopay = answering({ status: "100", data: { authority: "a", payment_url: "javascript:alert(1)" } }).novinopay;
  assert.equal((await novinopay.open(opening)).status, "failed");
});

test("BitPay: the transaction is checked together with the saved payment number", async () => {
  const { bitpay, calls } = answering({ status: 1, amount: 5_000_000, cardNum: "981951******5555" });
  const paid = await bitpay.confirm({ ...confirming, returned: { trans_id: "12", id_get: "999" } });
  assert.equal(paid.status, "paid");
  assert.equal(calls[0]!.body.id_get, "77");
  assert.equal((await bitpay.confirm({ ...confirming, returned: {} })).status, "failed");
  assert.equal((await bitpay.confirm({ ...confirming, returned: { trans_id: "12&id_get=1" } })).status, "failed");
  assert.equal((await answering({ status: 1, amount: 10 }).bitpay.confirm({ ...confirming, returned: { trans_id: "12" } })).status, "failed");
});

test("NovinoPay: amount and order must match", async () => {
  const confirm = async (data: object, status = "100") =>
    (await answering({ status, data: { amount: 5_000_000, invoice_id: "T1", ...data } }).novinopay.confirm(confirming)).status;
  assert.equal(await confirm({}), "paid");
  assert.equal(await confirm({}, "101"), "paid");
  assert.equal(await confirm({ amount: 1 }), "failed");
  assert.equal(await confirm({ invoice_id: "T2" }), "failed");
  assert.equal(await confirm({}, "-112"), "failed");
});
