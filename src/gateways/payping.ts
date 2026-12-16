/** PayPing (پی‌پینگ), v3. Follows Gateland 2.5.2 and shetabit/multipay. There is no test mode. */
import { asObject, type Fetch, postJson, readCard } from "./http.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Gateway } from "./types.ts";

const API = "https://api.payping.ir/v3/pay";

function readReturned(returned: Record<string, unknown>) {
  let data: Record<string, unknown> = {};
  try {
    data = asObject(JSON.parse(String(returned.data)));
  } catch {
    /* other versions send the fields directly */
  }
  const number = data.paymentRefId ?? returned.paymentRefId ?? returned.refid;
  return /^[1-9]\d{0,19}$/.test(String(number)) ? String(number) : null;
}

export function payping(fetcher: Fetch): Gateway {
  const check = receiptGuard();
  return {
    returnsBy: "POST",

    async open(input) {
      // This gateway counts in toman.
      if (input.amount % 10) return { status: "failed", reason: "مبلغ باید به تومان کامل باشد" };
      const answer = await postJson(
        fetcher,
        API,
        {
          amount: input.amount / 10,
          returnUrl: input.returnUrl,
          clientRefId: input.orderReference,
          description: input.description,
          ...(input.mobile && { payerIdentity: input.mobile }),
        },
        { headers: { Authorization: `Bearer ${input.codes.merchant}` } },
      );
      const code = answer?.paymentCode ?? answer?.PaymentCode;
      if (typeof code !== "string" || !/^[\w-]+$/.test(code)) {
        return { status: "failed", reason: answer ? "پی‌پینگ درخواست را نپذیرفت" : "پی‌پینگ پاسخ نداد یا توکن درست نیست" };
      }
      return { status: "opened", reference: code, paymentUrl: `${API}/start/${code}` };
    },

    async confirm(input) {
      const receipt = readReturned(input.returned);
      if (!receipt) return { status: "failed", reason: "پرداخت انجام نشد" };
      const use = await check(receipt, input);
      if (use === "other") return USED;
      const answer = await postJson(
        fetcher,
        `${API}/verify`,
        { PaymentRefId: Number(receipt), PaymentCode: input.reference, Amount: input.amount / 10 },
        { headers: { Authorization: `Bearer ${input.codes.merchant}` } },
      );
      const card = answer?.cardNumber ?? answer?.CardNumber;
      const paid = (pan: unknown) =>
        ({ status: "paid", reference: receipt, trackingNumber: receipt, card: readCard(pan) }) as const;
      if (typeof card === "string" && card) return paid(card);
      // Confirmed before: the card then stands deeper in the answer.
      const before = asObject(asObject(answer?.metaData).message).CardNumber;
      if (typeof before === "string" && before) return use === "again" ? paid(before) : USED;
      return { status: "unknown", reference: receipt };
    },

    wasCancelled: () => false,
  };
}
