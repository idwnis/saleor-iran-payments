/**
 * Bank Pasargad (پرداخت الکترونیک پاسارگاد). Follows Gateland 2.5.2; the sign-in address was checked with a
 * made-up account on 2026-12-17 (answer 13407, wrong account). There is no test mode.
 */
import { asObject, type Fetch, postJson, readCard, tehranTime } from "./http.ts";
import type { Account, Gateway } from "./types.ts";

export function pasargad(fetcher: Fetch): Gateway {
  const baseOf = ({ codes }: Account) => `https://pep.shaparak.ir/${codes.server === "dorsa2" ? "dorsa2" : "dorsa1"}`;
  const call = async (account: Account, path: string, body: object) => {
    const { username, password } = account.codes;
    const login = await postJson(fetcher, `${baseOf(account)}/token/getToken`, { username, password });
    if (typeof login?.token !== "string") return login && { resultCode: login.resultCode ?? "ورود" };
    const headers = { Authorization: `Bearer ${login.token}` };
    return postJson(fetcher, `${baseOf(account)}/api/payment/${path}`, body, { headers });
  };

  return {
    returnsBy: "GET",

    async open(input) {
      const { year, month, day } = tehranTime();
      const answer = await call(input, "purchase", {
        invoice: input.orderReference,
        invoiceDate: `${year}-${month}-${day}`,
        amount: input.amount,
        callbackApi: input.returnUrl,
        serviceCode: 8,
        serviceType: "PURCHASE",
        terminalNumber: input.codes.terminal,
        description: input.description,
        ...(input.mobile && { mobileNumber: input.mobile }),
      });
      if (!answer) return { status: "failed", reason: "اتصال به بانک پاسارگاد برقرار نشد" };
      const { urlId } = asObject("data" in answer ? answer.data : null);
      if (answer.resultCode !== 0 || typeof urlId !== "string" || !/^[\w-]+$/.test(urlId)) {
        return { status: "failed", reason: `بانک پاسارگاد درخواست را نپذیرفت (کد ${String(answer.resultCode)})` };
      }
      return { status: "opened", reference: urlId, paymentUrl: `${baseOf(input)}/${urlId}` };
    },

    async confirm(input) {
      const answer = await call(input, "confirm-transactions", {
        invoice: input.orderReference,
        urlId: input.reference,
      });
      const code = answer?.resultCode;
      const data = asObject(answer && "data" in answer ? answer.data : null);
      // 13029 and 13046: confirmed before. Both numbers sent are our own, so it cannot be another payment.
      if (code === 0 || code === 13029 || code === 13046) {
        return data.amount === undefined || data.amount === null || Number(data.amount) === input.amount
          ? { status: "paid", trackingNumber: String(data.referenceNumber ?? ""), card: readCard(data.maskedCardNumber) }
          : { status: "failed", reason: "مبلغ پرداخت با مبلغ سفارش یکی نیست" };
      }
      return { status: "unknown" };
    },

    wasCancelled: ({ status }) => typeof status === "string" && ["cancel", "failed", "unknown"].includes(status.toLowerCase()),
  };
}

