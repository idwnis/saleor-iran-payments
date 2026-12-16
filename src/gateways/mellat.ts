/**
 * Bank Mellat (به‌پرداخت ملت), SOAP. Follows the Mellat module of mortexafarhadi/django-iranian-payment, whose
 * author tested it with a real terminal. The calls were checked against the bank with a made-up terminal on
 * 2026-12-17 (answer 21, unknown merchant). There is no test mode.
 */
import { callSoap, type Fetch, orderNumber, tehranTime, xmlFields } from "./http.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Account, Gateway } from "./types.ts";

const SERVICE = "https://bpm.shaparak.ir/pgwchannel/services/pgw";
const ENTRY = "https://bpm.shaparak.ir/pgwchannel/startpay.mellat";
/** 42: no such payment, 47 and 54: not found, 48: already given back, 55: invalid */
const FINAL_FAILURES = ["42", "47", "48", "54", "55"];

export function mellat(fetcher: Fetch): Gateway {
  const check = receiptGuard();
  const call = async ({ codes }: Account, method: string, fields: Record<string, string | number>) => {
    const { terminal = "", username = "", password = "" } = codes;
    const body = xmlFields({ terminalId: terminal, userName: username, userPassword: password, ...fields });
    const read = await callSoap(
      fetcher,
      SERVICE,
      "",
      `<i:${method} xmlns:i="http://interfaces.core.sw.bps.com/">${body}</i:${method}>`,
    );
    return read?.("return") ?? null;
  };

  return {
    returnsBy: "POST",

    async open(input) {
      const { year, month, day, time } = tehranTime();
      const answer = await call(input, "bpPayRequest", {
        orderId: orderNumber(input.orderReference),
        amount: input.amount,
        localDate: `${year}${month}${day}`,
        localTime: time.join(""),
        additionalData: "",
        callBackUrl: input.returnUrl,
        payerId: 0,
      });
      if (answer === null) return { status: "failed", reason: "اتصال به بانک ملت برقرار نشد" };
      const [code, reference] = answer.split(",").map((part) => part.trim());
      if (code !== "0" || !reference || !/^\w+$/.test(reference)) {
        return { status: "failed", reason: `بانک ملت درخواست را نپذیرفت (کد ${code})` };
      }
      return { status: "opened", reference, form: { action: ENTRY, fields: { RefId: reference } } };
    },

    async confirm(input) {
      const receipt = input.returned.SaleReferenceId;
      if (typeof receipt !== "string" || !/^\d{1,20}$/.test(receipt)) {
        return { status: "failed", reason: "بانک رسید پرداخت را نفرستاد" };
      }
      const use = await check(receipt, input);
      if (use === "other") return USED;
      // The order number is ours, never the one from the browser. It ties the receipt to the amount asked for.
      const order = orderNumber(input.orderReference);
      const code = await call(input, "bpVerifySettleRequest", {
        orderId: order,
        saleOrderId: order,
        saleReferenceId: receipt,
      });
      // 43 and 45: confirmed before
      if (code === "0" || ((code === "43" || code === "45") && use === "again")) {
        return { status: "paid", reference: receipt, trackingNumber: receipt, card: {} };
      }
      if (code === "43" || code === "45") return USED;
      return code !== null && FINAL_FAILURES.includes(code)
        ? { status: "failed", reason: `بانک ملت پرداخت را تأیید نکرد (کد ${code})` }
        : { status: "unknown", reference: receipt };
    },

    wasCancelled: ({ ResCode }) => ResCode !== undefined && String(ResCode) !== "0",
  };
}
