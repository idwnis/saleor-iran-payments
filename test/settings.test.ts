import assert from "node:assert/strict";
import { test } from "node:test";
import { decrypt, encrypt } from "../src/crypto.ts";
import { applyChanges, defaultSettings, parseSettings, publicSettings, SettingsError } from "../src/settings.ts";

const CODE = "1344b5d4-0048-11e8-94db-005056a205be";
const refusal = (field: string, code: string) => (error: unknown) =>
  error instanceof SettingsError && error.field === field && error.code === code;

test("encrypted text can be read back, but not after a change or with another secret", () => {
  const hidden = encrypt("سلام", "secret");
  assert.equal(decrypt(hidden, "secret"), "سلام");
  assert.ok(!Buffer.from(hidden, "base64").includes("سلام"));
  const changed = Buffer.from(hidden, "base64");
  changed[30]! ^= 1;
  assert.throws(() => decrypt(changed.toString("base64"), "secret"));
  assert.throws(() => decrypt(hidden, "other"));
});

test("a pasted merchant code loses its spaces and Persian digits", () => {
  const persian = ` ${CODE.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]!)} `;
  const saved = applyChanges(defaultSettings(), { gateways: { zarinpal: { merchant: persian } } });
  assert.equal(saved.gateways.zarinpal.merchant, CODE);
});

test("a Zarinpal code must have the right form", () => {
  assert.throws(
    () => applyChanges(defaultSettings(), { gateways: { zarinpal: { merchant: "1234" } } }),
    refusal("zarinpal.merchant", "invalid_code"),
  );
});

test("a gateway without a code can only be on in test mode", () => {
  const input = (testMode: boolean) => ({
    gateways: { zibal: { enabled: true, testMode } },
    returnOrigins: ["https://shop.ir"],
  });
  assert.throws(() => applyChanges(defaultSettings(), input(false)), refusal("zibal.merchant", "required"));
  assert.equal(applyChanges(defaultSettings(), input(true)).gateways.zibal.enabled, true);
});

test("an empty code keeps the saved one", () => {
  const first = applyChanges(defaultSettings(), { gateways: { zarinpal: { merchant: CODE } } });
  assert.equal(applyChanges(first, { gateways: { zarinpal: { merchant: "" } } }).gateways.zarinpal.merchant, CODE);
});

test("return addresses become origins and need https, except on this computer", () => {
  const origins = (...returnOrigins: string[]) => applyChanges(defaultSettings(), { returnOrigins }).returnOrigins;
  assert.deepEqual(origins("https://shop.ir/checkout?a=1", "https://shop.ir", ""), ["https://shop.ir"]);
  assert.deepEqual(origins("http://localhost:3000/x"), ["http://localhost:3000"]);
  assert.throws(() => origins("http://shop.ir"), refusal("returnOrigins", "needs_https"));
  assert.throws(() => origins("javascript:alert(1)"), refusal("returnOrigins", "needs_https"));
  assert.throws(() => origins("shop"), refusal("returnOrigins", "invalid_address"));
});

test("a gateway cannot be on without a return address", () => {
  assert.throws(
    () => applyChanges(defaultSettings(), { gateways: { zibal: { enabled: true } } }),
    refusal("returnOrigins", "required"),
  );
});

test("the settings page never receives a whole merchant code", () => {
  const saved = applyChanges(defaultSettings(), { gateways: { zarinpal: { merchant: CODE }, zibal: { merchant: "abc12" } } });
  const shown = publicSettings(saved);
  assert.ok(!JSON.stringify(shown).includes(CODE));
  assert.equal(shown.gateways.zarinpal.merchantEnding, "05be");
  // a short code would be mostly revealed by four characters
  assert.equal(shown.gateways.zibal.merchantEnding, "");
  assert.equal(shown.gateways.zibal.hasMerchant, true);
});

test("settings saved by an older version get the missing defaults", () => {
  assert.equal(parseSettings("{}").gateways.zarinpal.maxAmount, 1_000_000_000);
});
