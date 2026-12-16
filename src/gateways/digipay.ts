/**
 * DigiPay (دیجی‌پی). Follows the DigiPay module of mortexafarhadi/django-iranian-payment, written from DigiPay's
 * own document. Its test server did not answer on 2026-12-17, so there is no test mode here.
 */
import { asObject, type Fetch, isPageOf, postJson } from "./http.ts";
import { tokenStore } from "./oauth.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Account, Gateway } from "./types.ts";

const API = "https://api.mydigipay.com/digipay/api";
/** 11: every way of paying that DigiPay has switched on for the shop */
const TYPE = 11;

export function digipay(fetcher: Fetch): Gateway {
  const tokens = tokenStore(fetcher);
  const check = receiptGuard();
  const call = async ({ codes }: Account, path: string, body: object) => {
    const token = await tokens.get(`${API}/oauth/token`, codes);
    if (!token) return null;
    const answer = await postJson(fetcher, `${API}/${path}?type=${TYPE}`, body, {
      headers: { Authorization: `Bearer ${token}`, Agent: "WEB", "Digipay-Version": "2022-02-02" },
    });
    const { status, message } = asObject(answer?.result);
    return answer && { answer, code: Number(status ?? NaN), message };
  };

  return {
    returnsBy: "POST",

    async open(input) {
      const result = await call(input, "tickets/business", {
        amount: input.amount,
        providerId: input.orderReference,
        callbackUrl: input.returnUrl,
        ...(input.mobile && { cellNumber: input.mobile }),
      });
      if (!result) return { status: "failed", reason: "اتصال یا ورود به دیجی‌پی انجام نشد" };
      const { ticket, redirectUrl: url } = result.answer;
      if (result.code !== 0 || typeof ticket !== "string" || !/^[\w+/=.-]+$/.test(ticket) || !isPageOf(url, "mydigipay.com")) {
        const detail = typeof result.message === "string" ? `: ${result.message.slice(0, 120)}` : "";
        return { status: "failed", reason: `دیجی‌پی درخواست را نپذیرفت (کد ${result.code})${detail}` };
      }
      return { status: "opened", reference: ticket, paymentUrl: url };
    },

    async confirm(input) {
      const receipt = input.returned.trackingCode;
      if (typeof receipt !== "string" || !/^[\w-]{4,64}$/.test(receipt)) {
        return { status: "failed", reason: "پرداخت انجام نشد" };
      }
      if ((await check(receipt, input)) === "other") return USED;
      // Our own order number goes along, which ties the receipt to this payment.
      const result = await call(input, "purchases/verify", { trackingCode: receipt, providerId: input.orderReference });
      if (result?.code !== 0) return { status: "unknown", reference: receipt };
      const { amount, providerId, rrn } = result.answer;
      const matches =
        (amount === undefined || amount === null || Number(amount) === input.amount) &&
        (providerId === undefined || providerId === null || String(providerId) === input.orderReference);
      return matches
        ? { status: "paid", reference: receipt, trackingNumber: String(rrn ?? receipt), card: {} }
        : { status: "failed", reason: "رسید دیجی‌پی با این سفارش یکی نیست. با فروشگاه تماس بگیرید" };
    },

    wasCancelled: ({ result }) => result !== undefined && !["SUCCESS", "0"].includes(String(result).toUpperCase()),
  };
}
