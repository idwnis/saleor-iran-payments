import { latinDigits } from "./digits.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ANY_CODE = /^[\w-]{3,100}$/;
/** 100 million toman: the largest single payment Zarinpal (error -41) and AqayePardakht (error -5) accept. */
const HUNDRED_MILLION_TOMAN = 1_000_000_000;

/** Everything the settings need to know about a gateway. The order is the order on the settings page. */
const catalog = {
  zarinpal: { name: "زرین‌پال", format: UUID, hasTestMode: true, maxAmount: HUNDRED_MILLION_TOMAN },
  zibal: { name: "زیبال", format: ANY_CODE, hasTestMode: true, maxAmount: null },
  saman: { name: "بانک سامان", format: /^\d{4,15}$/, hasTestMode: false, maxAmount: null },
  aqayepardakht: { name: "آقای پرداخت", format: ANY_CODE, hasTestMode: true, maxAmount: HUNDRED_MILLION_TOMAN },
  shepa: { name: "شپا", format: ANY_CODE, hasTestMode: true, maxAmount: null },
  bitpay: { name: "بیت‌پی", format: ANY_CODE, hasTestMode: true, maxAmount: null },
  novinopay: { name: "نوینوپی", format: ANY_CODE, hasTestMode: true, maxAmount: null },
} satisfies Record<string, { name: string; format: RegExp; hasTestMode: boolean; maxAmount: number | null }>;

export type GatewayId = keyof typeof catalog;
export const gatewayIds = Object.keys(catalog) as GatewayId[];
/** Builds a record with one entry per gateway. */
export const forEachGateway = <T>(make: (id: GatewayId) => T) =>
  Object.fromEntries(gatewayIds.map((id) => [id, make(id)])) as Record<GatewayId, T>;
export const isGatewayId = (id: unknown): id is GatewayId => gatewayIds.includes(id as GatewayId);

export interface GatewaySettings {
  enabled: boolean;
  /** Shown to shoppers. */
  name: string;
  merchant: string;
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

export const defaultSettings = (): Settings => ({
  gateways: forEachGateway((id) => {
    const { name, hasTestMode, maxAmount } = catalog[id];
    return { enabled: false, name, merchant: "", testMode: hasTestMode, maxAmount };
  }),
  returnOrigins: [],
});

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

function cleanGateway(id: GatewayId, saved: GatewaySettings, input: unknown): GatewaySettings {
  if (!isObject(input)) return saved;
  const next = { ...saved };
  if (typeof input.enabled === "boolean") next.enabled = input.enabled;
  if (typeof input.testMode === "boolean") next.testMode = input.testMode && catalog[id].hasTestMode;
  if (typeof input.name === "string") {
    next.name = input.name.trim().slice(0, 60);
    if (!next.name) throw new SettingsError(`${id}.name`, "required");
  }
  // An empty code means "keep the saved one", because the page never receives the full code.
  if (typeof input.merchant === "string" && input.merchant.trim()) {
    next.merchant = latinDigits(input.merchant).replace(/\s/g, "");
    if (!catalog[id].format.test(next.merchant)) throw new SettingsError(`${id}.merchant`, "invalid_code");
  }
  if (input.maxAmount === null) next.maxAmount = null;
  else if (input.maxAmount !== undefined) {
    const amount = Number(input.maxAmount);
    if (!Number.isSafeInteger(amount) || amount < 10_000) throw new SettingsError(`${id}.maxAmount`, "invalid_amount");
    next.maxAmount = amount;
  }
  if (next.enabled && !next.testMode && !next.merchant) throw new SettingsError(`${id}.merchant`, "required");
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

/** What the settings page may see: only the end of each merchant code. */
export function publicSettings({ gateways, returnOrigins }: Settings) {
  return {
    gateways: forEachGateway((id) => {
      const { merchant, ...rest } = gateways[id];
      return {
        ...rest,
        merchantEnding: merchant.length >= 8 ? merchant.slice(-4) : "",
        hasMerchant: merchant !== "",
        hasTestMode: catalog[id].hasTestMode,
      };
    }),
    returnOrigins,
  };
}
