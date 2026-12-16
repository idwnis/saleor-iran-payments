/** https://aqayepardakht.ir — calls follow Gateland 2.5.2 and were checked with the "sandbox" pin on 2026-12-17. */
import { type Fetch, postJson } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

const HOST = "https://panel.aqayepardakht.ir";
const pinOf = ({ testMode, codes }: Account) => (testMode ? "sandbox" : codes.merchant);

export function aqayepardakht(fetcher: Fetch): Gateway {
  return {
    returnsBy: "POST",

    async open(input) {
      // This gateway counts in toman.
      if (input.amount % 10) return { status: "failed", reason: "مبلغ باید به تومان کامل باشد" };
      const answer = await postJson(fetcher, `${HOST}/api/v2/create`, {
        pin: pinOf(input),
        amount: input.amount / 10,
        callback: input.returnUrl,
        invoice_id: input.orderReference,
        description: input.description,
        ...(input.mobile && { mobile: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به آقای پرداخت برقرار نشد" };
      const { transid } = answer;
      if (answer.status !== "success" || typeof transid !== "string" || !/^[\w-]+$/.test(transid)) {
        return { status: "failed", reason: `آقای پرداخت درخواست را نپذیرفت (کد ${String(answer.code)})` };
      }
      return {
        status: "opened",
        reference: transid,
        paymentUrl: `${HOST}/startpay/${input.testMode ? "sandbox/" : ""}${transid}`,
      };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${HOST}/api/v2/verify`, {
        pin: pinOf(input),
        amount: input.amount / 10,
        transid: input.reference,
      });
      const code = String(answer?.code);
      // 2: confirmed before. The amount was compared by the gateway. Bank number and card only come through the browser.
      if (code === "1" || code === "2") return { status: "paid", trackingNumber: "", card: {} };
      // 0: not paid, -8: no such payment, -10: another amount
      return ["0", "-8", "-10"].includes(code)
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${code})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ status }) => status !== undefined && String(status) !== "1",
  };
}
