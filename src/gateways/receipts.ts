/**
 * Some banks name the payment only in what the shopper's browser brings back, and confirm the same receipt for
 * whoever asks. This makes sure that a receipt pays for one order only.
 */
import type { ConfirmInput } from "./types.ts";

const HOUR = 60 * 60 * 1000;
export const USED = { status: "failed", reason: "این رسید پیش‌تر برای سفارش دیگری استفاده شده است" } as const;

export function receiptGuard() {
  /**
   * Which order each receipt was used for in the last hour. Saleor knows this for good, but only after it has
   * saved our answer; this closes the gap when one receipt arrives for two orders at the same moment.
   * It works because the app runs as a single process.
   */
  const recent = new Map<string, { order: string; at: number }>();

  /**
   * Call it before asking the bank anything.
   * @returns "other" when the receipt belongs to another order, "again" when this order asked for it before
   */
  return async (receipt: string, input: ConfirmInput): Promise<"new" | "again" | "other"> => {
    const key = `${JSON.stringify(input.codes)}:${receipt}`;
    for (const [old, { at }] of recent) if (Date.now() - at > HOUR) recent.delete(old);
    const before = recent.get(key);
    if (before && before.order !== input.orderReference) return "other";
    if (!before) recent.set(key, { order: input.orderReference, at: Date.now() });
    if (await input.isUsedElsewhere(receipt)) return "other";
    return before || input.savedReferences.includes(receipt) ? "again" : "new";
  };
}
