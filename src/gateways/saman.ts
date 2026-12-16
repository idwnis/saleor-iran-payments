/**
 * Saman Electronic Payment (SEP), after Saman's manual "راهنمای استفاده از درگاه پرداخت اینترنتی" 3.6.
 * There is no test mode: a real payment needs a terminal number and a server IP registered with Saman.
 *
 * The receipt number (RefNum) arrives through the shopper's browser, the confirmation does not name the order,
 * and Saman confirms the same receipt as often as it is asked (page 15). So this module has to make sure that
 * a receipt pays for one order only.
 *
 * Unconfirmed payments go back to the shopper after 30 minutes; confirmed ones can be reversed for 50 minutes.
 */
import { asObject, type Fetch, postJson, readCard } from "./http.ts";
import { receiptGuard, USED } from "./receipts.ts";
import type { Gateway } from "./types.ts";

const HOST = "https://sep.shaparak.ir";
const VERIFY = `${HOST}/verifyTxnRandomSessionkey/ipg/VerifyTransaction`;
const REVERSE = `${HOST}/verifyTxnRandomSessionkey/ipg/ReverseTransaction`;
const RECEIPT = /^[\w+/=.-]{2,120}$/;

const isPaid = ({ Status, State }: Record<string, unknown>) => String(Status) === "2" || State === "OK";

export function saman(fetcher: Fetch): Gateway {
  const reverse = async (terminal: string | undefined, receipt: string) =>
    postJson(fetcher, REVERSE, { RefNum: receipt, TerminalNumber: Number(terminal) });

  const check = receiptGuard();

  return {
    returnsBy: "POST",

    async open(input) {
      const answer = await postJson(fetcher, `${HOST}/onlinepg/onlinepg`, {
        action: "token",
        TerminalId: input.codes.merchant,
        Amount: input.amount,
        ResNum: input.orderReference,
        RedirectUrl: input.returnUrl,
        ...(input.mobile && { CellNumber: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به بانک سامان برقرار نشد" };
      const { token } = answer;
      if (answer.status !== 1 || typeof token !== "string" || !RECEIPT.test(token)) {
        const detail = typeof answer.errorDesc === "string" ? `: ${answer.errorDesc.slice(0, 120)}` : "";
        return { status: "failed", reason: `بانک سامان درخواست را نپذیرفت (کد ${String(answer.errorCode)})${detail}` };
      }
      return {
        status: "opened",
        reference: token,
        paymentUrl: `${HOST}/OnlinePG/SendToken?token=${encodeURIComponent(token)}`,
      };
    },

    async confirm(input) {
      const receipt = input.returned.RefNum;
      if (typeof receipt !== "string" || !RECEIPT.test(receipt)) {
        return { status: "failed", reason: "بانک رسید پرداخت را نفرستاد" };
      }
      // Before anything else: a receipt that paid for another order may be neither accepted nor reversed.
      const use = await check(receipt, input);
      if (use === "other") return USED;

      const answer = await postJson(fetcher, VERIFY, { RefNum: receipt, TerminalNumber: Number(input.codes.merchant) });
      const code = answer?.ResultCode;
      // -2: no such payment, -6: older than 30 minutes, 5: already given back
      if (code === -2 || code === -6 || code === 5) {
        return { status: "failed", reason: `بانک سامان پرداخت را تأیید نکرد (کد ${code})` };
      }
      // Remembering the receipt lets this payment, and no other, ask again.
      if (code !== 0 && code !== 2) return { status: "unknown", reference: receipt };
      // 2: confirmed before. Only right when this payment asked earlier and the answer was lost.
      if (code === 2 && use !== "again") return USED;

      const detail = asObject(answer?.TransactionDetail);
      const order = asObject(answer?.PurchaseInfo).ResNum ?? detail.ResNum;
      const matches =
        Number(detail.OrginalAmount) === input.amount &&
        Number(detail.TerminalNumber ?? input.codes.merchant) === Number(input.codes.merchant) &&
        String(detail.RefNum ?? receipt) === receipt &&
        (order === undefined || order === null || order === "" || String(order) === input.orderReference);
      if (!matches) {
        // The bank has now taken this money for good, but it is not for this order: the manual asks to give it all back.
        await reverse(input.codes.merchant, receipt);
        return { status: "failed", reason: "رسید بانک با این سفارش یکی نیست؛ مبلغ به کارت بازمی‌گردد" };
      }
      return {
        status: "paid",
        reference: receipt,
        trackingNumber: String(detail.RRN ?? ""),
        card: readCard(detail.MaskedPan),
      };
    },

    async reverse({ codes, reference }) {
      const answer = await reverse(codes.merchant, reference);
      if (!answer) return { status: "unknown" };
      return answer.ResultCode === 0
        ? { status: "reversed" }
        : { status: "failed", reason: `بانک سامان بازگشت وجه را نپذیرفت (کد ${String(answer.ResultCode)})` };
    },

    wasCancelled: (returned) => !isPaid(returned) && ("Status" in returned || "State" in returned),
  };
}
