/** https://novinopay.com — calls were checked with the "test" merchant on 2026-12-17. */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

const API = "https://api.novinopay.com/payment/ipg/v2";
const PAGES = "https://ipg.novinopay.com";
const merchantOf = ({ testMode, codes }: Account) => (testMode ? "test" : codes.merchant);

export function novinopay(fetcher: Fetch): Gateway {
  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await postJson(fetcher, `${API}/request`, {
        merchant_id: merchantOf(input),
        amount: input.amount,
        callback_url: input.returnUrl,
        callback_method: "GET",
        invoice_id: input.orderReference,
        description: input.description,
        ...(input.mobile && { mobile: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به نوینوپی برقرار نشد" };
      const { authority, payment_url: url } = (answer.data ?? {}) as Record<string, unknown>;
      const isOwnPage = typeof url === "string" && URL.canParse(url) && new URL(url).origin === PAGES;
      if (String(answer.status) !== "100" || typeof authority !== "string" || !/^\w+$/.test(authority) || !isOwnPage) {
        return { status: "failed", reason: `نوینوپی درخواست را نپذیرفت (کد ${String(answer.status)})` };
      }
      return { status: "opened", reference: authority, paymentUrl: url };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${API}/verification`, {
        merchant_id: merchantOf(input),
        amount: input.amount,
        authority: input.reference,
      });
      const code = String(answer?.status);
      const data = (answer?.data ?? {}) as Record<string, unknown>;
      // 101: confirmed before
      if (code === "100" || code === "101") {
        return Number(data.amount) === input.amount && String(data.invoice_id) === input.orderReference
          ? { status: "paid", trackingNumber: String(data.ref_id ?? ""), card: readCard(data.card_pan) }
          : { status: "failed", reason: "مبلغ یا شماره سفارش پرداخت با سفارش یکی نیست" };
      }
      // -110: another amount, -111: not paid yet, -112: failed
      return ["-110", "-111", "-112"].includes(code)
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${code})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ PaymentStatus }) => PaymentStatus !== undefined && PaymentStatus !== "OK",
  };
}
