/**
 * SnappPay (اسنپ‌پی) and TorobPay (ترب‌پی): the shopper pays in instalments, the shop gets the whole amount.
 * Both speak the same language. Follows SnappPay's document "Online Merchant Purchase" 1.7 and TorobPay's own
 * WooCommerce plugin 4.9.3. A payment is confirmed in two steps, verify and settle; only then is it final.
 * There is no open test mode.
 */
import { asObject, type Fetch, getJson, isPageOf, orderNumber, postJson } from "./http.ts";
import { tokenStore } from "./oauth.ts";
import type { Account, Gateway, OpenInput } from "./types.ts";

interface Service {
  name: string;
  api: string;
  /** The payment page must be on this domain. */
  domain: string;
}
/** Up to four calls have to fit into Saleor's 18 seconds. */
const STEP = { timeout: 4_000 };

/** The services want the parts of the amount to add up. Whatever another payment covers is named as such. */
export function describeCart({ cart, amount, orderReference }: OpenInput) {
  const goods = cart.items.reduce((sum, item) => sum + item.amount * item.count, 0);
  const total = goods + cart.shipping;
  const rest = total - amount;
  if (!cart.items.length || rest < 0) return null;
  const discountAmount = Math.min(rest, cart.discount);
  return {
    discountAmount,
    externalSourceAmount: rest - discountAmount,
    cartList: [
      {
        cartId: orderNumber(orderReference),
        totalAmount: total,
        shippingAmount: cart.shipping,
        taxAmount: 0,
        isShipmentIncluded: true,
        isTaxIncluded: true,
        cartItems: cart.items,
      },
    ],
  };
}

function credit({ name, api, domain }: Service, fetcher: Fetch): Gateway {
  const tokens = tokenStore(fetcher);
  const headersFor = async ({ codes }: Account) => {
    const token = await tokens.get(`${api}/api/online/v1/oauth/token`, codes, { scope: "online-merchant" });
    return token && { Authorization: `Bearer ${token}` };
  };
  const step = async (headers: Record<string, string>, action: string, paymentToken: string) =>
    (await postJson(fetcher, `${api}/api/online/payment/v1/${action}`, { paymentToken }, { ...STEP, headers }))
      ?.successful === true;

  return {
    returnsBy: "POST",

    async open(input) {
      const cart = describeCart(input);
      if (!cart) return { status: "failed", reason: "مبلغ پرداخت با سبد خرید نمی‌خواند" };
      const headers = await headersFor(input);
      if (!headers) return { status: "failed", reason: `ورود به ${name} انجام نشد` };
      const answer = await postJson(
        fetcher,
        `${api}/api/online/payment/v1/token`,
        {
          amount: input.amount,
          ...cart,
          paymentMethodTypeDto: "INSTALLMENT",
          returnURL: input.returnUrl,
          transactionId: input.orderReference,
          ...(input.mobile && { mobile: input.mobile.replace(/^0/, "+98") }),
        },
        { headers },
      );
      const { paymentToken: token, paymentPageUrl: url } = asObject(answer?.response);
      if (answer?.successful !== true || typeof token !== "string" || !/^[\w+/=.-]+$/.test(token) || !isPageOf(url, domain)) {
        const { errorCode, message } = asObject(answer?.errorData);
        if (Number(errorCode) === 1003) tokens.forget();
        const detail = typeof message === "string" ? `: ${message.slice(0, 120)}` : "";
        return { status: "failed", reason: answer ? `${name} درخواست را نپذیرفت${detail}` : `اتصال به ${name} برقرار نشد` };
      }
      return { status: "opened", reference: token, paymentUrl: url };
    },

    async confirm(input) {
      const headers = await headersFor(input);
      if (!headers) return { status: "unknown" };
      const token = input.reference;
      if (!(await step(headers, "verify", token))) {
        // Verify may be asked only once, so after a lost answer the status has to tell how far it got.
        const address = `${api}/api/online/payment/v1/status?paymentToken=${encodeURIComponent(token)}`;
        const answer = await getJson(fetcher, address, { ...STEP, headers });
        const state = String(asObject(answer?.response).status).toUpperCase();
        if (state === "SETTLE") return { status: "paid", trackingNumber: input.orderReference, card: {} };
        if (["FAILED", "REVERT", "CANCEL"].includes(state)) return { status: "failed", reason: "خرید اقساطی انجام نشد" };
        if (state !== "VERIFY") return { status: "unknown" };
      }
      // The goods may leave only after settling, because until then the service can still take the money back.
      return (await step(headers, "settle", token))
        ? { status: "paid", trackingNumber: input.orderReference, card: {} }
        : { status: "unknown" };
    },

    async reverse(input) {
      const headers = await headersFor(input);
      if (!headers) return { status: "unknown" };
      return (await step(headers, "cancel", input.reference))
        ? { status: "reversed" }
        : { status: "failed", reason: `${name} لغو خرید را نپذیرفت. آن را در پنل ${name} بررسی کنید` };
    },

    async release(input) {
      const headers = await headersFor(input);
      if (headers) await step(headers, "revert", input.reference);
    },

    wasCancelled: ({ state }) => typeof state === "string" && state.toUpperCase() !== "OK",
  };
}

export const snapppay = (fetcher: Fetch) =>
  credit({ name: "اسنپ‌پی", api: "https://api.snapppay.ir", domain: "snapppay.ir" }, fetcher);
export const torobpay = (fetcher: Fetch) =>
  credit({ name: "ترب‌پی", api: "https://cpg.torobpay.com", domain: "torobpay.com" }, fetcher);
