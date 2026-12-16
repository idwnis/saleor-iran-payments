/**
 * IranKish (ایران‌کیش), v3. The signed envelope is the same in shetabit/multipay and in
 * mortexafarhadi/django-iranian-payment; for the confirmation, where they differ, this follows multipay.
 * There is no test mode.
 */
import { constants, createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes } from "node:crypto";
import { asObject, type Fetch, orderNumber, postJson, readCard } from "./http.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Gateway } from "./types.ts";

const API = "https://ikc.shaparak.ir/api/v3";
const ENTRY = "https://ikc.shaparak.ir/iuiv3/IPG/Index/";

/** Terminal, password and amount, encrypted with a fresh key; the key travels encrypted for the bank. */
export function envelope(codes: Record<string, string>, amount: number) {
  const text = `${codes.terminal}${codes.password}${String(amount).padStart(12, "0")}00`;
  const key = randomBytes(16);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  const hidden = Buffer.concat([cipher.update(Buffer.from(text, "hex")), cipher.final()]);
  const proof = createHash("sha256").update(hidden).digest();
  const data = publicEncrypt(
    { key: createPublicKey(codes.publicKey ?? ""), padding: constants.RSA_PKCS1_PADDING },
    Buffer.concat([key, proof]),
  );
  return { data: data.toString("hex"), iv: iv.toString("hex") };
}

export function irankish(fetcher: Fetch): Gateway {
  const check = receiptGuard();
  return {
    returnsBy: "POST",

    async open(input) {
      const answer = await postJson(fetcher, `${API}/tokenization/make`, {
        authenticationEnvelope: envelope(input.codes, input.amount),
        request: {
          transactionType: "Purchase",
          terminalId: input.codes.terminal,
          acceptorId: input.codes.acceptor,
          amount: input.amount,
          revertUri: input.returnUrl,
          requestId: String(orderNumber(input.orderReference)),
          requestTimestamp: Math.floor(Date.now() / 1000),
          billInfo: null,
          paymentId: null,
        },
      });
      if (!answer) return { status: "failed", reason: "اتصال به ایران‌کیش برقرار نشد" };
      const { token } = asObject(answer.result);
      if (answer.responseCode !== "00" || typeof token !== "string" || !/^[\w+/=.-]+$/.test(token)) {
        return { status: "failed", reason: `ایران‌کیش درخواست را نپذیرفت (کد ${String(answer.responseCode)})` };
      }
      return { status: "opened", reference: token, form: { action: ENTRY, fields: { tokenIdentity: token } } };
    },

    async confirm(input) {
      const { retrievalReferenceNumber: receipt, systemTraceAuditNumber: trace } = input.returned;
      const isNumber = (value: unknown): value is string => typeof value === "string" && /^\d{1,20}$/.test(value);
      if (!isNumber(receipt) || !isNumber(trace)) return { status: "failed", reason: "بانک رسید پرداخت را نفرستاد" };
      const use = await check(receipt, input);
      if (use === "other") return USED;
      // Opening gave a token of its own; Saleor still has it as the first reference.
      const answer = await postJson(fetcher, `${API}/confirmation/purchase`, {
        terminalId: input.codes.terminal,
        retrievalReferenceNumber: receipt,
        systemTraceAuditNumber: trace,
        tokenIdentity: input.reference,
      });
      const code = String(answer?.responseCode);
      if (answer?.status === true && code === "00") {
        const result = asObject(answer.result);
        return result.amount === undefined || result.amount === null || Number(result.amount) === input.amount
          ? { status: "paid", reference: receipt, trackingNumber: receipt, card: readCard(result.maskedPan) }
          : { status: "failed", reason: "مبلغ پرداخت با مبلغ سفارش یکی نیست" };
      }
      // 2: already given back, 5 and 17: given up, 25: no such payment
      return ["2", "02", "5", "05", "17", "25"].includes(code)
        ? { status: "failed", reason: `ایران‌کیش پرداخت را تأیید نکرد (کد ${code})` }
        : { status: "unknown", reference: receipt };
    },

    wasCancelled: ({ responseCode }) => responseCode !== undefined && responseCode !== "00",
  };
}
