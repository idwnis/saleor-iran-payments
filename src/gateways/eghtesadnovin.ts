/**
 * Bank Eghtesad Novin (پرداخت نوین آرین). Follows shetabit/multipay; the address was checked with a made-up
 * account on 2026-12-17 (answer -126, unknown merchant). There is no test mode.
 */
import { type Fetch, orderNumber, postJson, readCard } from "./http.ts";
import { PEC_FAILURES } from "./parsian.ts";
import type { Gateway } from "./types.ts";

const HOST = "https://pna.shaparak.ir";

export function eghtesadnovin(fetcher: Fetch): Gateway {
  return {
    returnsBy: "POST",

    async open(input) {
      const answer = await postJson(fetcher, `${HOST}/mhipg/api/Payment/NormalSale`, {
        CorporationPin: input.codes.merchant,
        Amount: input.amount,
        OrderId: orderNumber(input.orderReference),
        CallBackUrl: input.returnUrl,
        AdditionalData: "",
        ...(input.mobile && { Originator: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به بانک اقتصاد نوین برقرار نشد" };
      const { token } = answer;
      if (String(answer.status) !== "0" || typeof token !== "string" || !/^[\w+/=.-]+$/.test(token)) {
        return { status: "failed", reason: `بانک اقتصاد نوین درخواست را نپذیرفت (کد ${String(answer.status)})` };
      }
      return { status: "opened", reference: token, paymentUrl: `${HOST}/mhui/home/index/${encodeURIComponent(token)}` };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${HOST}/mhipg/api/Payment/confirm`, {
        CorporationPin: input.codes.merchant,
        Token: input.reference,
      });
      const code = Number(answer?.status ?? NaN);
      const number = String(answer?.rrn ?? "");
      // 2: confirmed before. The token is our own, so it cannot belong to another payment.
      if ((code === 0 || code === 2) && /^[1-9]\d*$/.test(number)) {
        return { status: "paid", trackingNumber: number, card: readCard(answer?.cardNumberMasked) };
      }
      return PEC_FAILURES.includes(code)
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${code})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ status }) => status !== undefined && String(status) !== "0",
  };
}
