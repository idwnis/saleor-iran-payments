/**
 * Sadad, the gateway of Bank Melli. Follows the Sadad module of mortexafarhadi/django-iranian-payment, written
 * from Sadad's manual 1.10. There is no test mode.
 */
import { createCipheriv } from "node:crypto";
import { type Fetch, orderNumber, postJson, tehranTime } from "./http.ts";
import type { Gateway } from "./types.ts";

const HOST = "https://sadad.shaparak.ir";

/** Sadad asks for this old cipher (3DES, ECB). It only signs; the connection itself is TLS. */
export function sign(text: string, base64Key = "") {
  const key = Buffer.from(base64Key, "base64");
  const full = key.length === 16 ? Buffer.concat([key, key.subarray(0, 8)]) : key;
  const cipher = createCipheriv("des-ede3-ecb", full, null);
  return Buffer.concat([cipher.update(text, "utf8"), cipher.final()]).toString("base64");
}

export function sadad(fetcher: Fetch): Gateway {
  return {
    returnsBy: "POST",

    async open(input) {
      const { merchant, terminal, key } = input.codes;
      const { year, month, day, time } = tehranTime();
      const order = orderNumber(input.orderReference);
      const answer = await postJson(fetcher, `${HOST}/api/v0/Request/PaymentRequest`, {
        MerchantId: merchant,
        TerminalId: terminal,
        Amount: input.amount,
        OrderId: order,
        LocalDateTime: `${month}/${day}/${year} ${time.join(":")}`,
        ReturnUrl: input.returnUrl,
        SignData: sign(`${terminal};${order};${input.amount}`, key),
      });
      if (!answer) return { status: "failed", reason: "اتصال به سداد برقرار نشد" };
      const { Token: token } = answer;
      if (Number(answer.ResCode) !== 0 || typeof token !== "string" || !/^[\w+/=.-]+$/.test(token)) {
        return { status: "failed", reason: `سداد درخواست را نپذیرفت (کد ${String(answer.ResCode)})` };
      }
      return { status: "opened", reference: token, paymentUrl: `${HOST}/Purchase?Token=${encodeURIComponent(token)}` };
    },

    async confirm(input) {
      const answer = await postJson(fetcher, `${HOST}/api/v0/Advice/Verify`, {
        Token: input.reference,
        SignData: sign(input.reference, input.codes.key),
      });
      const code = answer?.ResCode === undefined || answer.ResCode === null ? NaN : Number(answer.ResCode);
      // 100: confirmed before. The token is our own, so it cannot belong to another payment.
      if (code === 0 || code === 100) {
        return Number(answer?.Amount) === input.amount && Number(answer?.OrderId) === orderNumber(input.orderReference)
          ? { status: "paid", trackingNumber: String(answer?.RetrivalRefNo ?? answer?.SystemTraceNo ?? ""), card: {} }
          : { status: "failed", reason: "مبلغ یا شماره سفارش پرداخت با سفارش یکی نیست" };
      }
      // -1: not paid or not found, 101: too late to confirm
      return code === -1 || code === 101
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${code})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ ResCode }) => ResCode !== undefined && String(ResCode) !== "0",
  };
}
