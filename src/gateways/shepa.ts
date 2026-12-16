/** https://shepa.com — calls follow Gateland 2.5.2 and were checked with Shepa's sandbox on 2026-12-17. */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

const hostOf = ({ testMode }: Account) => `https://${testMode ? "sandbox" : "merchant"}.shepa.com`;
const keyOf = ({ testMode, codes }: Account) => (testMode ? "sandbox" : codes.merchant);

export function shepa(fetcher: Fetch): Gateway {
  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await postJson(fetcher, `${hostOf(input)}/api/v1/token`, {
        api: keyOf(input),
        amount: input.amount,
        callback: input.returnUrl,
        description: input.description,
        ...(input.mobile && { mobile: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به شپا برقرار نشد" };
      const { token, url } = (answer.result ?? {}) as Record<string, unknown>;
      const isOwnPage = typeof url === "string" && URL.canParse(url) && new URL(url).origin === hostOf(input);
      if (answer.success !== true || typeof token !== "string" || !/^[\w-]+$/.test(token) || !isOwnPage) {
        return { status: "failed", reason: `شپا درخواست را نپذیرفت (کد ${String(answer.errorCode)})` };
      }
      return { status: "opened", reference: token, paymentUrl: url };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${hostOf(input)}/api/v1/verify`, {
        api: keyOf(input),
        amount: input.amount,
        token: input.reference,
      });
      const result = (answer?.result ?? {}) as Record<string, unknown>;
      if (answer?.success === true) {
        return Number(result.amount) === input.amount
          ? { status: "paid", trackingNumber: String(result.refid ?? ""), card: readCard(result.card_pan) }
          : { status: "failed", reason: "مبلغ پرداخت با مبلغ سفارش یکی نیست" };
      }
      // 12: another amount. 3 is "token already used", which Shepa also says after a confirmation whose
      // answer was lost, so it must not be taken as a failure.
      return answer?.errorCode === 12
        ? { status: "failed", reason: "مبلغ پرداخت با مبلغ سفارش یکی نیست" }
        : { status: "unknown" };
    },

    wasCancelled: ({ status }) => status === "failed",
  };
}
