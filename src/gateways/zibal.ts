/**
 * Zibal's own documentation could not be opened, so this follows the working code in
 * Persian WooCommerce 10.0.7 (include/gateways/class-zibal.php). Codes 100, 105, 202 and 203 were
 * checked against Zibal's test merchant on 2026-12-17.
 */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

const HOST = "https://gateway.zibal.ir";
const merchantOf = ({ testMode, codes }: Account) => (testMode ? "zibal" : codes.merchant);

export function zibal(fetcher: Fetch): Gateway {
  const call = (account: Account, action: string, body: object) =>
    postJson(fetcher, `${HOST}/v1/${action}`, { merchant: merchantOf(account), ...body });

  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await call(input, "request", {
        amount: input.amount,
        callbackUrl: input.returnUrl,
        description: input.description,
        orderId: input.orderReference,
        ...(input.mobile && { mobile: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به زیبال برقرار نشد" };
      const reference = String(answer.trackId ?? "");
      if (answer.result !== 100 || !/^\d+$/.test(reference)) {
        return { status: "failed", reason: `زیبال درخواست را نپذیرفت (کد ${String(answer.result)})` };
      }
      return { status: "opened", reference, paymentUrl: `${HOST}/start/${reference}` };
    },

    async confirm(input) {
      const answer = await call(input, "verify", { trackId: input.reference, dataOnDoubleVerify: true });
      if (!answer || typeof answer.result !== "number") return { status: "unknown" };
      // 201: confirmed before.
      if (answer.result === 100 || answer.result === 201) {
        if (Number(answer.amount) !== input.amount || String(answer.orderId) !== input.orderReference) {
          return { status: "failed", reason: "مبلغ یا شماره سفارش پرداخت با سفارش یکی نیست" };
        }
        return { status: "paid", trackingNumber: String(answer.refNumber ?? ""), card: readCard(answer.cardNumber) };
      }
      // 202: not paid, or failed. 203: no such payment.
      return answer.result === 202 || answer.result === 203
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${answer.result})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ success }) => String(success) === "0",
  };
}
