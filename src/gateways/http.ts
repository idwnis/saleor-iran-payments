export type Fetch = typeof fetch;
/** Saleor waits 18 seconds for this app, so a gateway gets less than that. */
const TIMEOUT_MS = 10_000;

/** Sends JSON and returns the JSON answer, or null when there was no usable answer. */
export async function postJson(fetcher: Fetch, url: string, body: unknown): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (response.status >= 500) return null;
    const answer: unknown = await response.json();
    return typeof answer === "object" && answer !== null ? (answer as Record<string, unknown>) : null;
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
