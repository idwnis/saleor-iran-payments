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
  const saved = applyChanges(defaultSettings(), { gateways: { zarinpal: { codes: { merchant: persian } } } });
  assert.equal(saved.gateways.zarinpal.codes.merchant, CODE);
});

test("a Zarinpal code must have the right form", () => {
  assert.throws(
    () => applyChanges(defaultSettings(), { gateways: { zarinpal: { codes: { merchant: "1234" } } } }),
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
  const first = applyChanges(defaultSettings(), { gateways: { zarinpal: { codes: { merchant: CODE } } } });
  assert.equal(applyChanges(first, { gateways: { zarinpal: { codes: { merchant: "" } } } }).gateways.zarinpal.codes.merchant, CODE);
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

test("the settings page never receives a whole code, and nothing of a password", () => {
  const saved = applyChanges(defaultSettings(), {
    gateways: {
      zarinpal: { codes: { merchant: CODE } },
      zibal: { codes: { merchant: "abc12" } },
      mellat: { codes: { terminal: "1234567", username: "shop-user", password: " pass word۱۲ " } },
    },
  });
  assert.equal(saved.gateways.mellat.codes.password, "pass word۱۲");
  const shown = publicSettings(saved);
  for (const hidden of [CODE, "pass word", "shop-user"]) assert.ok(!JSON.stringify(shown).includes(hidden));
  const codeOf = (id: "zarinpal" | "zibal" | "mellat", key: string) => shown.gateways[id].codes.find((one) => one.key === key);
  assert.equal(codeOf("zarinpal", "merchant")?.ending, "05be");
  // a short code would be mostly revealed by four characters
  assert.equal(codeOf("zibal", "merchant")?.ending, "");
  assert.deepEqual(codeOf("mellat", "password"), { key: "password", isLong: false, isSaved: true, ending: "" });
});

test("every code of a gateway is needed before it can be switched on", () => {
  const mellat = (codes: object) => ({ gateways: { mellat: { enabled: true, codes } }, returnOrigins: ["https://shop.ir"] });
  assert.throws(
    () => applyChanges(defaultSettings(), mellat({ terminal: "1234567", username: "u" })),
    refusal("mellat.password", "required"),
  );
  const codes = { terminal: "1234567", username: "u", password: "p" };
  assert.equal(applyChanges(defaultSettings(), mellat(codes)).gateways.mellat.enabled, true);
});

test("a gateway without a test mode never pretends to have one", () => {
  const saved = applyChanges(defaultSettings(), { gateways: { saman: { testMode: true } } });
  assert.equal(saved.gateways.saman.testMode, false);
});

test("settings saved by an older version get the missing defaults", () => {
  assert.equal(parseSettings("{}").gateways.zarinpal.maxAmount, 1_000_000_000);
});
