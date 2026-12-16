/**
 * Vandar (وندار), v3. Follows Gateland 2.5.2 and shetabit/multipay; the address was checked with a made-up key on
 * 2026-12-17. There is no test mode.
 */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Gateway } from "./types.ts";

const HOST = "https://ipg.vandar.io";

export function vandar(fetcher: Fetch): Gateway {
  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await postJson(fetcher, `${HOST}/api/v3/send`, {
        api_key: input.codes.merchant,
        amount: input.amount,
        callback_url: input.returnUrl,
        factorNumber: input.orderReference,
        description: input.description,
        ...(input.mobile && { mobile_number: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به وندار برقرار نشد" };
      const { token } = answer;
      if (Number(answer.status) !== 1 || typeof token !== "string" || !/^[\w-]+$/.test(token)) {
        const [error] = Array.isArray(answer.errors) ? answer.errors : [];
        return { status: "failed", reason: `وندار درخواست را نپذیرفت${typeof error === "string" ? `: ${error.slice(0, 120)}` : ""}` };
      }
      return { status: "opened", reference: token, paymentUrl: `${HOST}/v3/${token}` };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${HOST}/api/v3/verify`, {
        api_key: input.codes.merchant,
        token: input.reference,
      });
      const status = Number(answer?.status ?? NaN);
      // 2: confirmed before. The token is our own, and the amount was fixed when it was made.
      return status === 1 || status === 2
        ? { status: "paid", trackingNumber: String(answer?.transId ?? ""), card: readCard(answer?.cardNumber) }
        : { status: "unknown" };
    },

    wasCancelled: ({ payment_status }) => payment_status === "FAILED",
  };
}
