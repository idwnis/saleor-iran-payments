export type Fetch = typeof fetch;
/** Saleor waits 18 seconds for this app. One or two calls fit; gateways that need more pass a shorter limit. */
const TIMEOUT_MS = 8_000;

export interface CallOptions {
  headers?: Record<string, string>;
  timeout?: number;
}
export type Answer = Record<string, unknown> | null;

async function send(fetcher: Fetch, url: string, init: RequestInit, { headers, timeout = TIMEOUT_MS }: CallOptions) {
  try {
    const response = await fetcher(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...headers },
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
    });
    return response.status >= 500 ? null : await response.text();
  } catch {
    return null;
  }
}

function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}
export const asObject = (value: unknown) =>
  (typeof value === "object" && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const orNull = (value: unknown): Answer => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null);

/** Sends JSON and returns the JSON answer, or null when there was no usable answer. */
export const postJson = async (fetcher: Fetch, url: string, body: unknown, options: CallOptions = {}): Promise<Answer> =>
  orNull(
    parse(
      await send(
        fetcher,
        url,
        { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) },
        options,
      ),
    ),
  );

/** Sends a form and returns the JSON answer, which some gateways reduce to a single number. */
export const postForm = async (
  fetcher: Fetch,
  url: string,
  fields: Record<string, string>,
  options: CallOptions = {},
): Promise<unknown> =>
  parse(
    await send(
      fetcher,
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(fields).toString(),
      },
      options,
    ),
  );

export const getJson = async (fetcher: Fetch, url: string, options: CallOptions = {}): Promise<Answer> =>
  orNull(parse(await send(fetcher, url, { method: "GET", headers: { Accept: "application/json" } }, options)));

/* ---------- SOAP, for the banks that still use it ---------- */

const escapeXml = (text: string) =>
  text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, "");
export const xmlFields = (fields: Record<string, string | number>) =>
  Object.entries(fields)
    .map(([name, value]) => `<${name}>${escapeXml(String(value))}</${name}>`)
    .join("");

/** Returns a reader for the simple values in the answer, or null when there was no usable answer. */
export async function callSoap(fetcher: Fetch, url: string, action: string, body: string) {
  const text = await send(
    fetcher,
    url,
    {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${action}"` },
      body: `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${body}</soap:Body></soap:Envelope>`,
    },
    {},
  );
  if (!text?.includes("Envelope")) return null;
  return (name: string) => new RegExp(`<(?:\\w+:)?${name}>([^<]*)<`).exec(text)?.[1]?.trim();
}

/* ---------- small helpers ---------- */

/** "502229******5995" → first four and last four digits */
export function readCard(pan: unknown) {
  const text = typeof pan === "string" ? pan : "";
  const firstDigits = /^\d{4}/.exec(text)?.[0];
  const lastDigits = /\d{4}$/.exec(text)?.[0];
  return { ...(firstDigits && { firstDigits }), ...(lastDigits && { lastDigits }) };
}

/** True when the address belongs to the gateway, so that nobody is sent to a foreign payment page. */
export function isPageOf(url: unknown, domain: string): url is string {
  if (typeof url !== "string" || !URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && (hostname === domain || hostname.endsWith(`.${domain}`));
}

/** Banks that want a number as order number get the first 52 bits of the payment's uuid: at most 16 digits. */
export const orderNumber = (orderReference: string) =>
  parseInt(orderReference.replace(/[^0-9a-f]/gi, "").slice(0, 13) || "0", 16);

/** Date and time parts in Iran, as the banks expect them. */
export function tehranTime(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), time: [get("hour"), get("minute"), get("second")] };
}
