/**
 * Bank Saderat (پرداخت الکترونیک سپهر). Follows shetabit/multipay; the address was checked with a made-up
 * terminal on 2026-12-17 (answer -2, address of the server not registered). There is no test mode.
 * Saderat uses the ports 8080 and 8081, which the server's firewall must let out.
 */
import { asObject, type Fetch, postForm } from "./http.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Gateway } from "./types.ts";

const API = "https://sepehr.shaparak.ir:8081/V1/PeymentApi";
const ENTRY = "https://sepehr.shaparak.ir:8080/Pay";

export function saderat(fetcher: Fetch): Gateway {
  const check = receiptGuard();
  return {
    returnsBy: "POST",

    async open(input) {
      const terminal = input.codes.merchant ?? "";
      const answer = await postForm(fetcher, `${API}/GetToken`, {
        Amount: String(input.amount),
        callbackURL: input.returnUrl,
        InvoiceID: input.orderReference,
        TerminalID: terminal,
        Payload: "",
        ...(input.mobile && { CellNumber: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به بانک صادرات برقرار نشد" };
      const { Status: code, Accesstoken: token } = asObject(answer);
      if (Number(code) !== 0 || typeof token !== "string" || !/^[\w+/=.-]+$/.test(token)) {
        return { status: "failed", reason: `بانک صادرات درخواست را نپذیرفت (کد ${String(code)})` };
      }
      return { status: "opened", reference: token, form: { action: ENTRY, fields: { token, terminalID: terminal } } };
    },

    async confirm(input) {
      const receipt = input.returned.digitalreceipt;
      if (typeof receipt !== "string" || !/^[\w+/=.-]{4,200}$/.test(receipt)) {
        return { status: "failed", reason: "بانک رسید پرداخت را نفرستاد" };
      }
      const use = await check(receipt, input);
      if (use === "other") return USED;
      const { Status: status, ReturnId: amount } = asObject(
        await postForm(fetcher, `${API}/Advice`, { digitalreceipt: receipt, Tid: input.codes.merchant ?? "" }),
      );
      const word = String(status).toLowerCase();
      if (word === "ok" || word === "duplicate") {
        if (word === "duplicate" && use !== "again") return USED;
        // After success, ReturnId is the amount that was paid.
        return Number(amount) === input.amount
          ? { status: "paid", reference: receipt, trackingNumber: String(input.returned.rrn ?? "").replace(/\D/g, ""), card: {} }
          : { status: "failed", reason: "رسید بانک با این سفارش یکی نیست. با فروشگاه تماس بگیرید" };
      }
      // -1: no such payment
      return Number(amount) === -1
        ? { status: "failed", reason: "پرداخت انجام نشد (کد -1)" }
        : { status: "unknown", reference: receipt };
    },

    wasCancelled: ({ respcode }) => respcode !== undefined && String(respcode) !== "0",
  };
}
