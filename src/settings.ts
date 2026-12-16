import { createPublicKey } from "node:crypto";
import { latinDigits } from "./digits.ts";

/** One thing the gateway gave the shop. Plain strings, so that the settings page can be told about them. */
interface Code {
  test: (value: string) => boolean;
  /** Passwords and keys are never shown, not even their last characters. */
  isSecret?: boolean;
  /** Long text, such as a key file. */
  isLong?: boolean;
  /** The only possible values; the first is the default. */
  options?: string[];
}
const matches = (pattern: RegExp, more: Omit<Code, "test"> = {}): Code => ({ test: (value) => pattern.test(value), ...more });
const code = matches(/^[\w-]{3,100}$/);
const token = matches(/^[\w.~+/=-]{8,4000}$/, { isSecret: true, isLong: true });
const number = matches(/^\d{3,20}$/);
const secret = matches(/^.{1,200}$/, { isSecret: true });
const user = matches(/^\S{1,100}$/);
const isPublicKey = (value: string) => {
  try {
    return createPublicKey(value).asymmetricKeyType === "rsa";
  } catch {
    return false;
  }
};

interface Entry {
  name: string;
  codes: Record<string, Code>;
  /** "credit": the shopper pays in instalments. */
  kind?: "credit";
  hasTestMode?: boolean;
  maxAmount?: number;
}
/** 100 million toman: the largest single payment Zarinpal (error -41) and AqayePardakht (error -5) accept. */
const HUNDRED_MILLION_TOMAN = 1_000_000_000;
const login = { username: user, password: secret, clientId: user, clientSecret: secret };

/** Everything the settings need to know about a gateway. The order is the order on the settings page. */
const catalog = {
  zarinpal: {
    name: "زرین‌پال",
    codes: { merchant: matches(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i) },
    hasTestMode: true,
    maxAmount: HUNDRED_MILLION_TOMAN,
  },
  zibal: { name: "زیبال", codes: { merchant: code }, hasTestMode: true },
  aqayepardakht: { name: "آقای پرداخت", codes: { merchant: code }, hasTestMode: true, maxAmount: HUNDRED_MILLION_TOMAN },
  shepa: { name: "شپا", codes: { merchant: code }, hasTestMode: true },
  bitpay: { name: "بیت‌پی", codes: { merchant: code }, hasTestMode: true },
  novinopay: { name: "نوینوپی", codes: { merchant: code }, hasTestMode: true },
  nextpay: { name: "نکست‌پی", codes: { merchant: code } },
  payping: { name: "پی‌پینگ", codes: { merchant: token } },
  vandar: { name: "وندار", codes: { merchant: code } },
  saman: { name: "بانک سامان", codes: { merchant: matches(/^\d{4,15}$/) } },
  mellat: { name: "بانک ملت", codes: { terminal: number, username: user, password: secret } },
  sadad: {
    name: "بانک ملی (سداد)",
    codes: {
      merchant: number,
      terminal: number,
      key: { test: (value) => [16, 24].includes(Buffer.from(value, "base64").length), isSecret: true },
    },
  },
  parsian: { name: "بانک پارسیان", codes: { merchant: code } },
  pasargad: {
    name: "بانک پاسارگاد",
    codes: {
      terminal: number,
      username: user,
      password: secret,
      server: matches(/^dorsa[12]$/, { options: ["dorsa1", "dorsa2"] }),
    },
  },
  saderat: { name: "بانک صادرات", codes: { merchant: number } },
  eghtesadnovin: { name: "بانک اقتصاد نوین", codes: { merchant: code } },
  irankish: {
    name: "ایران‌کیش",
    codes: {
      terminal: matches(/^\d{8}$/),
      acceptor: number,
      password: matches(/^([0-9a-f]{2}){4,32}$/i, { isSecret: true }),
      publicKey: { test: isPublicKey, isSecret: true, isLong: true },
    },
  },
  snapppay: { name: "اسنپ‌پی (اقساطی)", codes: login, kind: "credit" },
  torobpay: { name: "ترب‌پی (اقساطی)", codes: login, kind: "credit" },
  digipay: { name: "دیجی‌پی", codes: login, kind: "credit" },
} satisfies Record<string, Entry>;

export type GatewayId = keyof typeof catalog;
const entry = (id: GatewayId): Entry => catalog[id];
export const gatewayIds = Object.keys(catalog) as GatewayId[];
export const isGatewayId = (id: unknown): id is GatewayId => gatewayIds.includes(id as GatewayId);
export const kindOf = (id: GatewayId) => entry(id).kind ?? "card";
/** Builds a record with one entry per gateway. */
export const forEachGateway = <T>(make: (id: GatewayId) => T) =>
  Object.fromEntries(gatewayIds.map((id) => [id, make(id)])) as Record<GatewayId, T>;

export interface GatewaySettings {
  enabled: boolean;
  /** Shown to shoppers. */
  name: string;
  codes: Record<string, string>;
  testMode: boolean;
  /** Largest single payment in rials; null means the shop sets no limit. */
  maxAmount: number | null;
}

export interface Settings {
  gateways: Record<GatewayId, GatewaySettings>;
  /** Web addresses a shopper may be sent back to, for example https://shop.ir */
  returnOrigins: string[];
}

/** `field` and `code` let the settings page show the message next to the right input. */
export class SettingsError extends Error {
  field: string;
  code: string;
  constructor(field: string, code: string) {
    super(`${field}: ${code}`);
    this.field = field;
    this.code = code;
  }
}

const defaultCodes = (id: GatewayId) =>
  Object.fromEntries(
    Object.entries(entry(id).codes).flatMap(([key, { options }]) => (options?.[0] ? [[key, options[0]]] : [])),
  );
export const defaultSettings = (): Settings => ({
  gateways: forEachGateway((id) => {
    const { name, hasTestMode = false, maxAmount = null } = entry(id);
    return { enabled: false, name, codes: defaultCodes(id), testMode: hasTestMode, maxAmount };
  }),
  returnOrigins: [],
});

export const missingCodes = (id: GatewayId, { codes }: GatewaySettings) =>
  Object.keys(entry(id).codes).filter((key) => !codes[key]);

const isLocal = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1";
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function cleanOrigin(value: unknown): string {
  let url: URL;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new SettingsError("returnOrigins", "invalid_address");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url.hostname))) {
    throw new SettingsError("returnOrigins", "needs_https");
  }
  return url.origin;
}

function cleanCodes(id: GatewayId, saved: Record<string, string>, input: unknown) {
  const next = { ...saved };
  if (!isObject(input)) return next;
  for (const [key, { test, isSecret, isLong }] of Object.entries(entry(id).codes)) {
    const value = input[key];
    // An empty code means "keep the saved one", because the page never receives the full code.
    if (typeof value !== "string" || !value.trim()) continue;
    // A password may hold any character, so only its ends are cleaned.
    const clean = isSecret || isLong ? value.trim() : latinDigits(value).replace(/\s/g, "");
    if (!test(clean)) throw new SettingsError(`${id}.${key}`, "invalid_code");
    next[key] = clean;
  }
  return next;
}

function cleanGateway(id: GatewayId, saved: GatewaySettings, input: unknown): GatewaySettings {
  if (!isObject(input)) return saved;
  const next = { ...saved, codes: cleanCodes(id, saved.codes, input.codes) };
  if (typeof input.enabled === "boolean") next.enabled = input.enabled;
  if (typeof input.testMode === "boolean") next.testMode = input.testMode && entry(id).hasTestMode === true;
  if (typeof input.name === "string") {
    next.name = input.name.trim().slice(0, 60);
    if (!next.name) throw new SettingsError(`${id}.name`, "required");
  }
  if (input.maxAmount === null) next.maxAmount = null;
  else if (input.maxAmount !== undefined) {
    const amount = Number(input.maxAmount);
    if (!Number.isSafeInteger(amount) || amount < 10_000) throw new SettingsError(`${id}.maxAmount`, "invalid_amount");
    next.maxAmount = amount;
  }
  const [missing] = missingCodes(id, next);
  if (next.enabled && !next.testMode && missing) throw new SettingsError(`${id}.${missing}`, "required");
  return next;
}

/** Checks what the settings page sent and merges it into the saved settings. */
export function applyChanges(current: Settings, input: unknown): Settings {
  if (!isObject(input)) throw new SettingsError("settings", "invalid");
  const gateways = isObject(input.gateways) ? input.gateways : {};
  const next: Settings = {
    gateways: forEachGateway((id) => cleanGateway(id, current.gateways[id], gateways[id])),
    returnOrigins: Array.isArray(input.returnOrigins)
      ? [...new Set(input.returnOrigins.filter((origin) => String(origin).trim()).map(cleanOrigin))]
      : current.returnOrigins,
  };
  const isAnyEnabled = gatewayIds.some((id) => next.gateways[id].enabled);
  if (isAnyEnabled && !next.returnOrigins.length) throw new SettingsError("returnOrigins", "required");
  return next;
}

/** Reads saved settings; anything missing falls back to the defaults. */
export function parseSettings(text: string): Settings {
  const saved = JSON.parse(text) as Partial<Settings>;
  const defaults = defaultSettings();
  return {
    gateways: forEachGateway((id) => ({ ...defaults.gateways[id], ...saved.gateways?.[id] })),
    returnOrigins: saved.returnOrigins ?? [],
  };
}

/** What the settings page may see: of each code only whether it is saved and, for harmless ones, its end. */
export function publicSettings({ gateways, returnOrigins }: Settings) {
  return {
    gateways: forEachGateway((id) => {
      const { codes, ...rest } = gateways[id];
      return {
        ...rest,
        hasTestMode: entry(id).hasTestMode ?? false,
        codes: Object.entries(entry(id).codes).map(([key, { isSecret = false, isLong = false, options }]) => {
          const value = codes[key] ?? "";
          return {
            key,
            isLong,
            isSaved: value !== "",
            ending: !isSecret && value.length >= 8 ? value.slice(-4) : "",
            ...(options && { options, value }),
          };
        }),
      };
    }),
    returnOrigins,
  };
}
