/** https://bitpay.ir — calls follow Gateland 2.5.2 and were checked with BitPay's public test key on 2026-12-17. */
import { type Fetch, postForm, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

/** Published by BitPay for its test gateway. */
const TEST_KEY = "adxcv-zzadq-polkjsad-opp13opoz-1sdf455aadzmck1244567";
const baseOf = ({ testMode }: Account) => `https://bitpay.ir/payment${testMode ? "-test" : ""}`;
const keyOf = ({ testMode, codes }: Account) => (testMode ? TEST_KEY : (codes.merchant ?? ""));

export function bitpay(fetcher: Fetch): Gateway {
  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await postForm(fetcher, `${baseOf(input)}/gateway-send`, {
        api: keyOf(input),
        amount: String(input.amount),
        redirect: input.returnUrl,
        factorId: input.orderReference,
        description: input.description,
      });
      const number = Number(answer ?? NaN);
      if (!Number.isSafeInteger(number)) return { status: "failed", reason: "اتصال به بیت‌پی برقرار نشد" };
      if (number <= 0) return { status: "failed", reason: `بیت‌پی درخواست را نپذیرفت (کد ${number})` };
      return { status: "opened", reference: String(number), paymentUrl: `${baseOf(input)}/gateway-${number}-get` };
    },

    async confirm(input) {
      const { trans_id: transaction } = input.returned;
      if (typeof transaction !== "string" || !/^\d{1,20}$/.test(transaction)) {
        return { status: "failed", reason: "پرداخت انجام نشد" };
      }
      // BitPay accepts a transaction only together with its own payment number, which comes from Saleor.
      const answer = (await postForm(fetcher, `${baseOf(input)}/gateway-result-second`, {
        api: keyOf(input),
        id_get: input.reference,
        trans_id: transaction,
        json: "1",
      })) as Record<string, unknown> | null;
      const status = Number(answer?.status);
      // 11: confirmed before
      if (status === 1 || status === 11) {
        return Number(answer?.amount) === input.amount
          ? { status: "paid", trackingNumber: transaction, card: readCard(answer?.cardNum) }
          : { status: "failed", reason: "مبلغ پرداخت با مبلغ سفارش یکی نیست" };
      }
      // -4: no such payment, or not paid
      return status === -4 ? { status: "failed", reason: "پرداخت انجام نشد (کد -4)" } : { status: "unknown" };
    },

    wasCancelled: () => false,
  };
}
