import assert from "node:assert/strict";
import { test } from "node:test";
import { createGateways } from "../src/gateways/index.ts";

const live = { merchant: "live-code", testMode: false };
const opening = { ...live, amount: 5_000_000, returnUrl: "https://shop.ir/back", description: "x", orderReference: "T1" };
const confirming = { ...live, amount: 5_000_000, reference: "77", orderReference: "T1" };

function answering(answer: unknown, status = 200) {
  const calls: { url: string; body: Record<string, any> }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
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
