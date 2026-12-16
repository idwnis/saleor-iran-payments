/**
 * Bank Parsian (تجارت الکترونیک پارسیان), SOAP. Follows shetabit/multipay; the messages were checked against the
 * bank's own description and with a made-up account on 2026-12-17 (answer -126, unknown merchant).
 * There is no test mode.
 */
import { callSoap, type Fetch, orderNumber, readCard, xmlFields } from "./http.ts";
import type { Gateway } from "./types.ts";

const HOST = "https://pec.shaparak.ir";
const NAMESPACE = "https://pec.Shaparak.ir/NewIPGServices";
/** Given up, not found, expired or wrong token. Eghtesad Novin runs the same system with the same codes. */
export const PEC_FAILURES = [-138, -1531, -1528, -1527, -131, -130];

export function parsian(fetcher: Fetch): Gateway {
  const call = (service: string, method: string, fields: Record<string, string | number>) =>
    callSoap(
      fetcher,
      `${HOST}/NewIPGServices/${service}/${service}Service.asmx`,
      `${NAMESPACE}/${service}/${service}Service/${method}`,
      `<${method} xmlns="${NAMESPACE}/${service}/${service}Service"><requestData>${xmlFields(fields)}</requestData></${method}>`,
    );

  return {
    returnsBy: "POST",

    async open(input) {
      const read = await call("Sale", "SalePaymentRequest", {
        LoginAccount: input.codes.merchant ?? "",
        Amount: input.amount,
        OrderId: orderNumber(input.orderReference),
        CallBackUrl: input.returnUrl,
        ...(input.mobile && { Originator: input.mobile }),
      });
      if (!read) return { status: "failed", reason: "اتصال به بانک پارسیان برقرار نشد" };
      const token = read("Token") ?? "";
      if (read("Status") !== "0" || !/^[1-9]\d*$/.test(token)) {
        return { status: "failed", reason: `بانک پارسیان درخواست را نپذیرفت (کد ${read("Status")})` };
      }
      return { status: "opened", reference: token, paymentUrl: `${HOST}/NewIPG/?Token=${token}` };
    },

    async confirm(input) {
      const read = await call("Confirm", "ConfirmPayment", {
        LoginAccount: input.codes.merchant ?? "",
        Token: input.reference,
      });
      const code = Number(read?.("Status") ?? NaN);
      const number = read?.("RRN") ?? "";
      // 2 and -1533: confirmed before. The token is our own, so it cannot belong to another payment.
      if ((code === 0 && /^[1-9]\d*$/.test(number)) || code === 2 || code === -1533) {
        return {
          status: "paid",
          trackingNumber: /^[1-9]/.test(number) ? number : "",
          card: readCard(read?.("CardNumberMasked")),
        };
      }
      return PEC_FAILURES.includes(code)
        ? { status: "failed", reason: `پرداخت انجام نشد (کد ${code})` }
        : { status: "unknown" };
    },

    wasCancelled: ({ status }) => status !== undefined && String(status) !== "0",
  };
}
