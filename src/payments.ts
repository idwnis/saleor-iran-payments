/** The payment rules. Knows nothing about HTTP or GraphQL: each function returns the answer Saleor expects. */
import { latinDigits } from "./digits.ts";
import type { Gateways } from "./gateways/index.ts";
import type { Cart, EntryForm } from "./gateways/types.ts";
import { type GatewayId, gatewayIds, isGatewayId, kindOf, type Settings } from "./settings.ts";

export interface PaymentRequest {
  amount: number;
  currency: string;
  /** Saleor's own reference of this payment, sent to the gateway as the order number. */
  merchantReference: string;
  /** What the frontend sent along. Never trusted. */
  data: unknown;
}

/* ---------- references ---------- */

/** "zarinpal:A00…" or "zarinpal-test:S00…": the mode is part of it, so switching test mode cannot break an open payment. */
export const writeReference = (id: GatewayId, testMode: boolean, reference: string) =>
  `${id}${testMode ? "-test" : ""}:${reference}`;

export function readReference(text: string | null | undefined) {
  const [, id, test, reference] = /^([a-z]+)(-test)?:([\w+/=.-]+)$/.exec(text ?? "") ?? [];
  return isGatewayId(id) && reference ? { id, testMode: test !== undefined, reference } : null;
}

/**
 * Saleor's reference is base64 of "TransactionItem:<uuid>", 72 characters long. Zarinpal accepts at most 40,
 * so the gateways get the uuid.
 */
export function orderReference(merchantReference: string) {
  const uuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.exec(Buffer.from(merchantReference, "base64").toString());
  return uuid?.[0] ?? merchantReference.slice(0, 40);
}

/* ---------- helpers ---------- */

const CURRENCY = "IRR";
const asObject = (value: unknown) =>
  (typeof value === "object" && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

/** 09121234567 in any common spelling, otherwise undefined: a wrong number must not stop a payment. */
export function cleanMobile(value: unknown) {
  const digits = latinDigits(String(value ?? "")).replace(/\D/g, "");
  const local = /^(?:0098|98|0)?(9\d{9})$/.exec(digits)?.[1];
  return local && `0${local}`;
}

function isAllowedReturnUrl(value: unknown, origins: string[]): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && origins.includes(url.origin);
  } catch {
    return false;
  }
}

export const toman = (rials: number) => `${Math.floor(rials / 10).toLocaleString("fa-IR")} تومان`;

/* ---------- which gateways are there ---------- */

export function gatewayList(gateways: Gateways, settings: Settings, currency: string) {
  const list =
    currency === CURRENCY
      ? gatewayIds
          .filter((id) => settings.gateways[id].enabled)
          .map((id) => {
            const { name, maxAmount, testMode } = settings.gateways[id];
            return { id, name, kind: kindOf(id), maxAmount, testMode, returnsBy: gateways[id].returnsBy };
          })
      : [];
  return { data: { currency: CURRENCY, gateways: list } };
}

/* ---------- opening a payment ---------- */

const refuse = (amount: number, code: string, message: string) => ({
  result: "CHARGE_FAILURE",
  amount,
  message,
  data: { code, message },
});

export interface OpenRequest extends PaymentRequest {
  cart: Cart;
  /** Makes an address that opens the bank's page through a form. */
  addressOf(form: EntryForm): string;
}

export async function openPayment(gateways: Gateways, settings: Settings, request: OpenRequest) {
  const { amount, currency, merchantReference } = request;
  const data = asObject(request.data);
  if (currency !== CURRENCY) return refuse(amount, "currency", "این درگاه فقط با ریال کار می‌کند");
  if (!Number.isSafeInteger(amount) || amount <= 0) return refuse(amount, "amount", "مبلغ پرداخت معتبر نیست");

  const id = data.gateway;
  if (!isGatewayId(id) || !settings.gateways[id].enabled) {
    return refuse(amount, "gateway", "این درگاه پرداخت فعال نیست");
  }
  const account = settings.gateways[id];
  if (account.maxAmount !== null && amount > account.maxAmount) {
    return refuse(amount, "limit", `سقف هر پرداخت ${account.name} ${toman(account.maxAmount)} است`);
  }
  if (!isAllowedReturnUrl(data.returnUrl, settings.returnOrigins)) {
    return refuse(amount, "returnUrl", "نشانی بازگشت به فروشگاه مجاز نیست");
  }

  const mobile = cleanMobile(data.mobile);
  const opened = await gateways[id].open({
    codes: account.codes,
    testMode: account.testMode,
    cart: request.cart,
    amount,
    returnUrl: data.returnUrl,
    description: "پرداخت سفارش فروشگاه",
    orderReference: orderReference(merchantReference),
    ...(mobile && { mobile }),
  });
  if (opened.status === "failed") return refuse(amount, "gateway_refused", opened.reason);
  return {
    result: "CHARGE_ACTION_REQUIRED",
    amount,
    pspReference: writeReference(id, account.testMode, opened.reference),
    message: `در انتظار پرداخت در ${account.name}`,
    data: { gateway: id, paymentUrl: "form" in opened ? request.addressOf(opened.form) : opened.paymentUrl },
  };
}

/* ---------- finishing a payment ---------- */

export interface FinishRequest extends PaymentRequest {
  /** The references Saleor saved for this payment, the one from opening first. */
  references: string[];
  /** What the checkout or order still owes. */
  owed: number;
  /** Whether another payment in Saleor already carries this reference. */
  isUsedElsewhere(pspReference: string): Promise<boolean>;
}

export const TRACKING_PREFIX = "کد رهگیری";

export async function finishPayment(gateways: Gateways, settings: Settings, request: FinishRequest) {
  const { amount, references, owed, merchantReference } = request;
  const saved = references.map(readReference).filter((reference) => reference !== null);
  const [payment] = saved;
  if (!payment) return refuse(amount, "reference", "این پرداخت پیدا نشد");
  const write = (reference: string) => writeReference(payment.id, payment.testMode, reference);

  const account = settings.gateways[payment.id];
  const gateway = gateways[payment.id];
  const fail = (code: string, message: string) => ({
    ...refuse(amount, code, message),
    pspReference: write(payment.reference),
  });
  const returned = asObject(request.data);
  const accountInUse = { codes: account.codes, testMode: payment.testMode };
  // Not confirming is what sends the money back to the shopper. Instalment services also want to be told.
  const release = () => gateway.release?.({ ...accountInUse, reference: payment.reference });

  if (gateway.wasCancelled(returned)) {
    await release();
    return fail("cancelled", "پرداخت لغو شد یا ناموفق بود");
  }
  if (amount > owed) {
    await release();
    return fail("changed", "سبد خرید تغییر کرده یا پرداخت دیگری ثبت شده است؛ این پرداخت تأیید نشد و مبلغ آن بازمی‌گردد");
  }

  const confirmed = await gateway.confirm({
    ...accountInUse,
    reference: payment.reference,
    amount,
    orderReference: orderReference(merchantReference),
    returned,
    savedReferences: saved.map(({ reference }) => reference),
    isUsedElsewhere: (reference) => request.isUsedElsewhere(write(reference)),
  });
  if (confirmed.status === "failed") return fail("not_paid", confirmed.reason);
  const pspReference = write(confirmed.reference ?? payment.reference);
  if (confirmed.status === "unknown") {
    const message = `${account.name} هنوز پاسخ نداده است. کمی بعد دوباره بررسی کنید`;
    return { result: "CHARGE_ACTION_REQUIRED", amount, pspReference, message, data: { code: "retry", message } };
  }
  // The bank's number is missing in some test modes; the gateway's own number always exists.
  const trackingNumber = confirmed.trackingNumber || payment.reference;
  return {
    result: "CHARGE_SUCCESS",
    amount,
    pspReference,
    message: `${TRACKING_PREFIX} ${trackingNumber}`,
    actions: gateway.reverse ? ["REFUND"] : [],
    paymentMethodDetails: { type: "CARD", name: account.name, ...confirmed.card },
    data: { gateway: payment.id, trackingNumber },
  };
}

/* ---------- giving the money back ---------- */

export interface RefundRequest {
  amount: number;
  charged: number;
  pspReference: string | null;
  /** The bank's number, when staff already gave the money back in the gateway's own panel. */
  handReturn?: string | null;
}

const HAND_RETURN_MINUTES = 10;

/**
 * Most gateways give money back only in their own panel. Saleor has to hear of it, or the shopper could still finish
 * the order with money that is gone. A staff tool writes {"reference","amount","at"} on the payment and then asks
 * Saleor for a refund. It counts for a few minutes and for this amount only, so that an old mark can never turn a
 * later, real refund into a mere note.
 */
export function readHandReturn(saved: string | null | undefined, amount: number, now: number): string | null {
  let mark: Record<string, unknown>;
  try {
    mark = asObject(JSON.parse(saved ?? ""));
  } catch {
    return null;
  }
  const age = now - Date.parse(String(mark.at));
  const isFresh = age > -60_000 && age < HAND_RETURN_MINUTES * 60_000;
  return isFresh && mark.amount === amount && typeof mark.reference === "string" && mark.reference ? mark.reference : null;
}

export async function refundPayment(gateways: Gateways, settings: Settings, request: RefundRequest) {
  const { amount, charged, pspReference, handReturn } = request;
  const refundReference = `${pspReference ?? ""}:refund`;
  const fail = (message: string) => ({ result: "REFUND_FAILURE", pspReference: refundReference, amount, message });

  const payment = readReference(pspReference);
  if (!payment) return fail("این پرداخت پیدا نشد");
  const gateway = gateways[payment.id];
  const account = settings.gateways[payment.id];
  if (handReturn) {
    const message = `برگشت دستی از پنل ${account.name}، کد ${handReturn}`;
    // Money may go back by hand in parts, and Saleor counts each reference once.
    return { result: "REFUND_SUCCESS", pspReference: `${refundReference}:${handReturn}`, amount, message };
  }
  if (!gateway.reverse) return fail(`وجه را از پنل ${account.name} برگردانید`);
  if (amount !== charged) return fail(`${account.name} فقط بازگشت کل مبلغ را می‌پذیرد`);

  const answer = await gateway.reverse({
    codes: account.codes,
    testMode: payment.testMode,
    reference: payment.reference,
    amount,
  });
  if (answer.status === "failed") return fail(answer.reason);
  if (answer.status === "unknown") {
    return fail(`${account.name} پاسخ نداد. پیش از تلاش دوباره، وضعیت را در پنل ${account.name} ببینید`);
  }
  return { result: "REFUND_SUCCESS", pspReference: refundReference, amount, message: "کل مبلغ بازگشت داده شد" };
}
