/** https://www.zarinpal.com/docs/paymentGateway/ */
import { type Fetch, postJson, readCard } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

/** The sandbox accepts any UUID as merchant code. */
const TEST_MERCHANT = "00000000-0000-4000-8000-000000000000";
const hostOf = ({ testMode }: Account) => `https://${testMode ? "sandbox" : "payment"}.zarinpal.com/pg`;
const merchantOf = ({ testMode, codes }: Account) => (testMode ? TEST_MERCHANT : codes.merchant);

/** Codes after which asking again cannot change the answer. A wrong merchant code (-53) can still be corrected. */
const FINAL_FAILURES = [-50, -51, -54, -55];

const reasons: Record<number, string> = {
  [-9]: "اطلاعات پرداخت را زرین‌پال نپذیرفت",
  [-10]: "مرچنت کد یا آی‌پی سرور در زرین‌پال معتبر نیست",
  [-11]: "درگاه زرین‌پال فعال نیست",
  [-12]: "تعداد تلاش‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید",
  [-14]: "دامنه فروشگاه با دامنه ثبت‌شده در زرین‌پال یکی نیست",
  [-15]: "درگاه زرین‌پال تعلیق شده است",
  [-41]: "مبلغ از سقف هر پرداخت زرین‌پال بیشتر است",
  [-50]: "مبلغ پرداخت با مبلغ سفارش یکی نیست",
  [-51]: "پرداخت انجام نشد",
  [-60]: "بانک بازگشت این پرداخت را نپذیرفت",
  [-61]: "این پرداخت موفق نبوده یا قبلاً بازگشت داده شده است",
  [-62]: "برای بازگشت وجه، آی‌پی سرور باید در پنل زرین‌پال ثبت شود",
  [-63]: "مهلت ۳۰ دقیقه‌ای بازگشت وجه گذشته است. وجه را از پنل زرین‌پال برگردانید",
};
const reasonFor = (code: number) => `${reasons[code] ?? "زرین‌پال درخواست را نپذیرفت"} (کد ${code})`;

interface Answer {
  code: number;
  data: Record<string, unknown>;
}

/** Success arrives in `data`, failure in `errors`; the unused one is an empty list. */
function read(answer: Record<string, unknown> | null): Answer | null {
  const data = (answer?.data ?? {}) as Record<string, unknown>;
  const errors = (answer?.errors ?? {}) as Record<string, unknown>;
  const code = Number(data.code ?? errors.code);
  return Number.isInteger(code) ? { code, data } : null;
}

export function zarinpal(fetcher: Fetch): Gateway {
  const call = async (account: Account, action: string, body: object) =>
    read(
      await postJson(fetcher, `${hostOf(account)}/v4/payment/${action}.json`, {
        merchant_id: merchantOf(account),
        ...body,
      }),
    );

  return {
    returnsBy: "GET",

    async open(input) {
      const answer = await call(input, "request", {
        amount: input.amount,
        currency: "IRR",
        callback_url: input.returnUrl,
        description: input.description,
        metadata: {
          order_id: input.orderReference,
          // Money must never be kept unless this app confirmed the payment itself.
          auto_verify: false,
          ...(input.mobile && { mobile: input.mobile }),
        },
      });
      if (!answer) return { status: "failed", reason: "اتصال به زرین‌پال برقرار نشد" };
      const { authority } = answer.data;
      if (answer.code !== 100 || typeof authority !== "string") {
        return { status: "failed", reason: reasonFor(answer.code) };
      }
      return { status: "opened", reference: authority, paymentUrl: `${hostOf(input)}/StartPay/${authority}` };
    },

    async confirm(input) {
      const answer = await call(input, "verify", { amount: input.amount, authority: input.reference });
      if (!answer) return { status: "unknown" };
      // 101: confirmed before. Zarinpal has already compared the amount.
      if (answer.code === 100 || answer.code === 101) {
        return {
          status: "paid",
          trackingNumber: String(answer.data.ref_id ?? ""),
          card: readCard(answer.data.card_pan),
        };
      }
      return FINAL_FAILURES.includes(answer.code)
        ? { status: "failed", reason: reasonFor(answer.code) }
        : { status: "unknown" };
    },

    async reverse(input) {
      const answer = await call(input, "reverse", { authority: input.reference });
      if (!answer) return { status: "unknown" };
      return answer.code === 100 ? { status: "reversed" } : { status: "failed", reason: reasonFor(answer.code) };
    },

    wasCancelled: ({ Status }) => Status === "NOK",
  };
}
