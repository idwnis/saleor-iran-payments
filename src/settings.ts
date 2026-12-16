import { latinDigits } from "./digits.ts";

export const gatewayIds = ["zarinpal", "zibal"] as const;
export type GatewayId = (typeof gatewayIds)[number];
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
  gateways: {
    // Zarinpal refuses payments above 100 million toman (its error -41).
    zarinpal: { enabled: false, name: "زرین‌پال", merchant: "", testMode: true, maxAmount: 1_000_000_000 },
    zibal: { enabled: false, name: "زیبال", merchant: "", testMode: true, maxAmount: null },
  },
  returnOrigins: [],
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const merchantFormat: Record<GatewayId, RegExp> = { zarinpal: UUID, zibal: /^[\w-]{3,64}$/ };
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
  if (typeof input.testMode === "boolean") next.testMode = input.testMode;
  if (typeof input.name === "string") {
    next.name = input.name.trim().slice(0, 60);
    if (!next.name) throw new SettingsError(`${id}.name`, "required");
  }
  // An empty code means "keep the saved one", because the page never receives the full code.
  if (typeof input.merchant === "string" && input.merchant.trim()) {
    next.merchant = latinDigits(input.merchant).replace(/\s/g, "");
    if (!merchantFormat[id].test(next.merchant)) throw new SettingsError(`${id}.merchant`, "invalid_code");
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
    gateways: {
      zarinpal: cleanGateway("zarinpal", current.gateways.zarinpal, gateways.zarinpal),
      zibal: cleanGateway("zibal", current.gateways.zibal, gateways.zibal),
    },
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
    gateways: {
      zarinpal: { ...defaults.gateways.zarinpal, ...saved.gateways?.zarinpal },
      zibal: { ...defaults.gateways.zibal, ...saved.gateways?.zibal },
    },
    returnOrigins: saved.returnOrigins ?? [],
  };
}

/** What the settings page may see: only the end of each merchant code. */
export function publicSettings({ gateways, returnOrigins }: Settings) {
  const hide = ({ merchant, ...rest }: GatewaySettings) => ({
    ...rest,
    merchantEnding: merchant.length >= 8 ? merchant.slice(-4) : "",
    hasMerchant: merchant !== "",
  });
  return { gateways: { zarinpal: hide(gateways.zarinpal), zibal: hide(gateways.zibal) }, returnOrigins };
}
