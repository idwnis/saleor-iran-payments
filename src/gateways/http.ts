export type Fetch = typeof fetch;
/** Saleor waits 18 seconds for this app, and Saman may need two calls. */
const TIMEOUT_MS = 8_000;

/** Sends JSON and returns the JSON answer, or null when there was no usable answer. */
export async function postJson(fetcher: Fetch, url: string, body: unknown): Promise<Record<string, unknown> | null> {
  const answer = await send(fetcher, url, JSON.stringify(body), "application/json");
  return typeof answer === "object" && answer !== null ? (answer as Record<string, unknown>) : null;
}

/** Sends a form and returns the JSON answer, or null when there was no usable answer. */
export const postForm = (fetcher: Fetch, url: string, fields: Record<string, string>): Promise<unknown> =>
  send(fetcher, url, new URLSearchParams(fields).toString(), "application/x-www-form-urlencoded");

async function send(fetcher: Fetch, url: string, body: string, type: string): Promise<unknown> {
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": type, Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (response.status >= 500) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** "502229******5995" → first four and last four digits */
export function readCard(pan: unknown) {
  const text = typeof pan === "string" ? pan : "";
  const firstDigits = /^\d{4}/.exec(text)?.[0];
  const lastDigits = /\d{4}$/.exec(text)?.[0];
  return { ...(firstDigits && { firstDigits }), ...(lastDigits && { lastDigits }) };
}
