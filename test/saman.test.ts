import assert from "node:assert/strict";
import { test } from "node:test";
import { saman } from "../src/gateways/saman.ts";

const TERMINAL = "2015";
/** A bank that behaves like the manual: it confirms a receipt as often as it is asked. */
function bank(receipts: Record<string, number>, { repeatCode = 0, lose = 0 } = {}) {
  const asked = new Set<string>();
  const reversed: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const { RefNum, TerminalNumber } = JSON.parse(String(init.body));
    if (url.endsWith("ReverseTransaction")) {
      reversed.push(RefNum);
      return Response.json({ ResultCode: 0, Success: true });
    }
    const amount = receipts[RefNum];
    if (amount === undefined) return Response.json({ TransactionDetail: null, ResultCode: -2, Success: false });
    const isRepeated = asked.has(RefNum);
    asked.add(RefNum);
    if (lose-- > 0) throw new Error("timeout");
    const TransactionDetail = { RRN: "14226761817", RefNum, MaskedPan: "621986****8080", TerminalNumber, OrginalAmount: amount };
    return Response.json({ TransactionDetail, ResultCode: isRepeated ? repeatCode : 0, Success: true });
  }) as unknown as typeof fetch;
  return { gateway: saman(fetcher), reversed };
}

const payment = (order: string, receipt: string | undefined, changes: object = {}) => ({
  codes: { merchant: TERMINAL },
  testMode: false,
  amount: 1_000_000,
  reference: "token",
  orderReference: order,
  returned: { Status: "2", State: "OK", RefNum: receipt, ResNum: order },
  savedReferences: ["token"],
  isUsedElsewhere: async () => false,
  ...changes,
});

test("a paid receipt pays for its order and becomes its reference", async () => {
  const answer = await bank({ "jJnBmy/Ioj+tb=": 1_000_000 }).gateway.confirm(payment("A", "jJnBmy/Ioj+tb="));
  assert.deepEqual(answer, {
    status: "paid",
    reference: "jJnBmy/Ioj+tb=",
    trackingNumber: "14226761817",
    card: { firstDigits: "6219", lastDigits: "8080" },
  });
});

test("one receipt cannot pay for two orders, even though the bank confirms it twice", async () => {
  for (const repeatCode of [0, 2]) {
    const { gateway, reversed } = bank({ receipt: 1_000_000 }, { repeatCode });
    const answers = await Promise.all([gateway.confirm(payment("A", "receipt")), gateway.confirm(payment("B", "receipt"))]);
    assert.deepEqual(answers.map(({ status }) => status), ["paid", "failed"]);
    assert.deepEqual(reversed, []);
  }
});

test("after a restart, Saleor's records still protect a used receipt", async () => {
  for (const repeatCode of [0, 2]) {
    const { gateway, reversed } = bank({ receipt: 9_000_000 }, { repeatCode });
    const answer = await gateway.confirm(payment("B", "receipt", { isUsedElsewhere: async () => true }));
    assert.equal(answer.status, "failed");
    // Reversing here would give back the money of an order that may already be delivered.
    assert.deepEqual(reversed, []);
  }
});

test("a receipt confirmed earlier by an unknown payment is refused", async () => {
  const { gateway } = bank({ receipt: 1_000_000 }, { repeatCode: 2 });
  await gateway.confirm(payment("A", "receipt"));
  const restarted = saman((async () =>
    Response.json({ TransactionDetail: { OrginalAmount: 1_000_000 }, ResultCode: 2, Success: true })) as unknown as typeof fetch);
  assert.equal((await restarted.confirm(payment("B", "receipt"))).status, "failed");
});

test("a lost answer can be asked again by the same order only", async () => {
  const { gateway } = bank({ receipt: 1_000_000 }, { repeatCode: 2, lose: 1 });
  assert.deepEqual(await gateway.confirm(payment("A", "receipt")), { status: "unknown", reference: "receipt" });
  assert.equal((await gateway.confirm(payment("B", "receipt"))).status, "failed");
  assert.equal((await gateway.confirm(payment("A", "receipt", { savedReferences: ["token", "receipt"] }))).status, "paid");
});

test("another amount is refused and given back", async () => {
  const { gateway, reversed } = bank({ receipt: 1_000 });
  assert.equal((await gateway.confirm(payment("A", "receipt"))).status, "failed");
  assert.deepEqual(reversed, ["receipt"]);
});

test("no receipt or an invented one pays nothing", async () => {
  const { gateway } = bank({});
  for (const receipt of [undefined, "", "invented", "a b", "x".repeat(200)]) {
    assert.equal((await gateway.confirm(payment("A", receipt))).status, "failed");
  }
});

test("the bank's own words decide whether the shopper cancelled", () => {
  const { wasCancelled } = bank({}).gateway;
  assert.equal(wasCancelled({ Status: "1", State: "CanceledByUser" }), true);
  assert.equal(wasCancelled({ Status: "2", State: "OK" }), false);
  assert.equal(wasCancelled({}), false);
});
