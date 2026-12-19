import assert from "node:assert/strict";
import { test } from "node:test";
import type { Gateways } from "../src/gateways/index.ts";
import type { ConfirmResult, ReverseResult } from "../src/gateways/types.ts";
import { cleanMobile, finishPayment, gatewayList, openPayment, orderReference, readHandReturn, readReference, refundPayment } from "../src/payments.ts";
import { applyChanges, defaultSettings } from "../src/settings.ts";

const settings = applyChanges(defaultSettings(), {
  gateways: { zarinpal: { enabled: true, testMode: true }, zibal: { enabled: true, testMode: true } },
  returnOrigins: ["https://shop.ir"],
});
const PAID: ConfirmResult = { status: "paid", trackingNumber: "201", card: { lastDigits: "5995" } };

function fake(confirmed: ConfirmResult = PAID, reversed: ReverseResult = { status: "reversed" }) {
  const calls: [string, any][] = [];
  const note = <T>(name: string, result: T) => async (input: unknown) => {
    calls.push([name, input]);
    return result;
  };
  const gateway = {
    returnsBy: "GET" as const,
    open: note("open", { status: "opened" as const, reference: "S1", paymentUrl: "https://bank/S1" }),
    confirm: note("confirm", confirmed),
    release: note("release", undefined),
    wasCancelled: ({ Status }: Record<string, unknown>) => Status === "NOK",
  };
  const gateways = { zarinpal: { ...gateway, reverse: note("reverse", reversed) }, zibal: gateway } as Gateways;
  return { gateways, calls };
}

const opening = {
  amount: 5_000_000,
  currency: "IRR",
  merchantReference: "T1",
  data: { gateway: "zarinpal", returnUrl: "https://shop.ir/checkout?id=1" } as Record<string, unknown>,
  cart: { items: [], shipping: 0, discount: 0 },
  addressOf: () => "https://pay.shop.ir/enter",
};
const finishing = {
  ...opening,
  data: { Status: "OK" } as Record<string, unknown>,
  references: ["", "zarinpal-test:S1"],
  owed: 5_000_000,
  isUsedElsewhere: async () => false,
};
const codeOf = (answer: { data?: object }) => (answer.data as { code?: string }).code;

test("only enabled gateways are offered, and only for rials", () => {
  const onlyZibal = applyChanges(settings, { gateways: { zarinpal: { enabled: false } } });
  assert.deepEqual(gatewayList(fake().gateways, onlyZibal, "IRR").data.gateways.map(({ id }) => id), ["zibal"]);
  assert.deepEqual(gatewayList(fake().gateways, settings, "USD").data.gateways, []);
  assert.ok(!JSON.stringify(gatewayList(fake().gateways, settings, "IRR")).includes("merchant"));
});

test("opening returns the payment page and remembers gateway and mode", async () => {
  const { gateways, calls } = fake();
  const answer = await openPayment(gateways, settings, opening);
  assert.equal(answer.result, "CHARGE_ACTION_REQUIRED");
  assert.deepEqual(answer.data, { gateway: "zarinpal", paymentUrl: "https://bank/S1" });
  assert.equal((answer as { pspReference?: string }).pspReference, "zarinpal-test:S1");
  assert.equal(calls[0]![1].orderReference, "T1");
});

test("a payment that breaks a rule is refused before the gateway is called", async () => {
  const { gateways, calls } = fake();
  const attempt = (changes: object) => openPayment(gateways, settings, { ...opening, ...changes }).then(codeOf);
  const data = (changes: object) => ({ data: { ...opening.data, ...changes } });
  assert.equal(await attempt({ currency: "USD" }), "currency");
  assert.equal(await attempt({ amount: 10.5 }), "amount");
  assert.equal(await attempt({ amount: 1_000_000_001 }), "limit");
  assert.equal(await attempt(data({ gateway: "paypal" })), "gateway");
  assert.equal(await attempt(data({ gateway: "__proto__" })), "gateway");
  assert.equal(await attempt({ data: null }), "gateway");
  for (const returnUrl of ["https://evil.ir", "https://shop.ir.evil.ir", "https://shop.ir@evil.ir", "//shop.ir", "http://shop.ir", null]) {
    assert.equal(await attempt(data({ returnUrl })), "returnUrl", String(returnUrl));
  }
  assert.equal(calls.length, 0);
});

test("a confirmed payment is a charge of exactly that amount", async () => {
  const { gateways, calls } = fake();
  const answer = await finishPayment(gateways, settings, finishing);
  assert.equal(answer.result, "CHARGE_SUCCESS");
  assert.equal(answer.amount, 5_000_000);
  assert.deepEqual((answer as { actions?: string[] }).actions, ["REFUND"]);
  assert.equal(calls[0]![1].amount, 5_000_000);
});

test("the reference comes from Saleor, whatever the shopper sends", async () => {
  const { gateways, calls } = fake();
  await finishPayment(gateways, settings, { ...finishing, data: { Status: "OK", Authority: "S-other" } });
  assert.equal(calls[0]![1].reference, "S1");
  assert.equal(codeOf(await finishPayment(gateways, settings, { ...finishing, references: ["", "stripe_1"] })), "reference");
});

test("switching test mode does not change a payment that is already open", async () => {
  const { gateways, calls } = fake();
  const code = "1344b5d4-0048-11e8-94db-005056a205be";
  const nowLive = applyChanges(settings, { gateways: { zarinpal: { testMode: false, codes: { merchant: code } } } });
  await finishPayment(gateways, nowLive, finishing);
  assert.equal(calls[0]![1].testMode, true);
});

test("a cancelled payment fails without asking the gateway", async () => {
  const { gateways, calls } = fake();
  const answer = await finishPayment(gateways, settings, { ...finishing, data: { Status: "NOK" } });
  assert.equal(answer.result, "CHARGE_FAILURE");
  assert.deepEqual(calls.map(([name]) => name), ["release"]);
});

test("more than what is owed is never confirmed, so a second payment of the same order goes back", async () => {
  const { gateways, calls } = fake();
  for (const owed of [0, 4_999_999]) {
    const answer = await finishPayment(gateways, settings, { ...finishing, owed });
    assert.equal(answer.result, "CHARGE_FAILURE");
    assert.equal(codeOf(answer), "changed");
  }
  assert.deepEqual(calls.map(([name]) => name), ["release", "release"]);
});

test("a part of a larger order is confirmed", async () => {
  const answer = await finishPayment(fake().gateways, settings, { ...finishing, owed: 50_000_000 });
  assert.equal(answer.result, "CHARGE_SUCCESS");
});

test("an unclear answer keeps the payment open for another try", async () => {
  const answer = await finishPayment(fake({ status: "unknown" }).gateways, settings, finishing);
  assert.equal(answer.result, "CHARGE_ACTION_REQUIRED");
  assert.equal(codeOf(answer), "retry");
});

test("refunds are for the whole payment, and only through Zarinpal", async () => {
  const request = { amount: 5_000_000, charged: 5_000_000, pspReference: "zarinpal-test:S1" };
  const { gateways, calls } = fake();
  assert.equal((await refundPayment(gateways, settings, request)).result, "REFUND_SUCCESS");
  assert.equal((await refundPayment(gateways, settings, { ...request, amount: 1_000_000 })).result, "REFUND_FAILURE");
  assert.equal((await refundPayment(gateways, settings, { ...request, pspReference: "zibal-test:5" })).result, "REFUND_FAILURE");
  assert.equal(calls.length, 1);
  const silent = fake(PAID, { status: "unknown" }).gateways;
  assert.equal((await refundPayment(silent, settings, request)).result, "REFUND_FAILURE");
});

test("references and mobile numbers are read strictly", () => {
  assert.deepEqual(readReference("zibal:123"), { id: "zibal", testMode: false, reference: "123" });
  for (const text of ["", null, "stripe:1", "zibal", "zibal:a?b", "zibal:1 2"]) assert.equal(readReference(text), null);
  for (const mobile of ["۰۹۱۲۱۲۳۴۵۶۷", "+98 912 123 4567", "00989121234567", 9121234567]) {
    assert.equal(cleanMobile(mobile), "09121234567");
  }
  assert.equal(cleanMobile("12345"), undefined);
  assert.equal(cleanMobile(undefined), undefined);
});

test("the gateways get a reference of at most 40 characters, always the same for one payment", () => {
  const uuid = "c3f8d7ac-be9c-446a-bc2e-acaced82ccf7";
  assert.equal(orderReference(Buffer.from(`TransactionItem:${uuid}`).toString("base64")), uuid);
  assert.equal(orderReference("x".repeat(72)).length, 40);
  assert.equal(orderReference("T1"), "T1");
});

test("without a bank number the gateway's own number is the tracking number", async () => {
  const { gateways } = fake({ status: "paid", trackingNumber: "", card: {} });
  const answer = await finishPayment(gateways, settings, finishing);
  assert.equal((answer.data as { trackingNumber?: string }).trackingNumber, "S1");
});

test("money given back by hand is recorded without asking the gateway", async () => {
  const request = { amount: 5_000_000, charged: 5_000_000, pspReference: "zibal-test:5" };
  const { gateways, calls } = fake();
  const answer = await refundPayment(gateways, settings, { ...request, handReturn: "778899" });
  assert.equal(answer.result, "REFUND_SUCCESS");
  assert.match(answer.message, /778899/);
  assert.equal((await refundPayment(gateways, settings, { ...request, handReturn: null })).result, "REFUND_FAILURE");
  assert.equal(calls.length, 0);
});

test("a hand-return mark counts only when it is fresh and for the same amount", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  const mark = (changes = {}) => JSON.stringify({ reference: "778899", amount: 500, at: "2026-12-19T11:59:00Z", ...changes });
  assert.equal(readHandReturn(mark(), 500, now), "778899");
  for (const saved of [null, "", "x", "[]", mark({ at: "2026-12-19T11:40:00Z" }), mark({ at: "2026-12-19T13:00:00Z" }), mark({ at: "?" }), mark({ amount: 400 }), mark({ reference: "" })]) {
    assert.equal(readHandReturn(saved, 500, now), null);
  }
});
