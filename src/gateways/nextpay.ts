/**
 * NextPay (نکست‌پی). Follows the NextPay module of mortexafarhadi/django-iranian-payment, written from NextPay's
 * documentation; the address was checked with a made-up key on 2026-12-17. There is no test mode.
 */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

const HOST = "https://nextpay.org/nx/gateway";

export function nextpay(fetcher: Fetch): Gateway {
  const call = async ({ codes }: Account, action: string, body: object) => {
    // NextPay counts in toman unless told otherwise.
    const answer = await postJson(fetcher, `${HOST}/${action}`, { api_key: codes.merchant, currency: "IRR", ...body });
    const code = Number(answer?.code ?? NaN);
    return Number.isInteger(code) ? { ...answer, code } : null;
  };

  return {
    returnsBy: "GET",

    async open(input) {
      const answer: ({ code: number } & Record<string, unknown>) | null = await call(input, "token", {
        order_id: input.orderReference,
        amount: input.amount,
        callback_uri: input.returnUrl,
        ...(input.mobile && { customer_phone: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به نکست‌پی برقرار نشد" };
      const { code, trans_id: reference } = answer;
      // -1 really means "token given" here.
      if (code !== -1 || typeof reference !== "string" || !/^[\w-]+$/.test(reference)) {
        return { status: "failed", reason: `نکست‌پی درخواست را نپذیرفت (کد ${code})` };
      }
      return { status: "opened", reference, paymentUrl: `${HOST}/payment/${reference}` };
    },

    async confirm(input) {
      const answer: ({ code: number } & Record<string, unknown>) | null = await call(input, "verify", {
        trans_id: input.reference,
        amount: input.amount,
      });
      if (!answer) return { status: "unknown" };
      // -49: confirmed before. The number is our own, so it cannot belong to another payment.
      if (answer.code === 0 || answer.code === -49) {
        return {
          status: "paid",
          trackingNumber: String(answer.Shaparak_Ref_Id ?? ""),
          card: readCard(answer.card_holder),
        };
      }
      // -2: refused, -4: given up, -24: another amount, -37: no such payment
      return [-2, -4, -24, -37].includes(answer.code)
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${answer.code})` }
        : { status: "unknown" };
    },

    async reverse(input) {
      const answer = await call(input, "verify", {
        trans_id: input.reference,
        amount: input.amount,
        refund_request: "yes_money_back",
      });
      if (!answer) return { status: "unknown" };
      return answer.code === -90
        ? { status: "reversed" }
        : { status: "failed", reason: `نکست‌پی بازگشت وجه را نپذیرفت (کد ${answer.code})` };
    },

    wasCancelled: ({ np_status }) => np_status === "Unsuccessful",
  };
}
