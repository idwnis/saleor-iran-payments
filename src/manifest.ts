import { SETTINGS_KEY } from "./saleor/api.ts";

export const APP_IDENTIFIER = "saleor.iran-payments";
export const APP_VERSION = "0.2.0";
/** Where staff tools write that a payment was given back by hand; see readHandReturn in payments.ts. */
export const HAND_RETURN_KEY = "iran-payments-hand-return";

/** Settings travel inside each signed webhook, so no extra call is needed and they are never out of date. */
const RECIPIENT = `recipient { privateMetafield(key: "${SETTINGS_KEY}") }`;
const OWED = `sourceObject {
  __typename
  ... on Checkout { totalBalance { amount } }
  ... on Order { totalBalance { amount } }
}`;

/**
 * Only instalment services are told what is being bought. The lines of an order need a name of their own, because
 * Saleor refuses the same field with two different types.
 */
const CART = `sourceObject {
  __typename
  ... on Checkout {
    shippingPrice { gross { amount } } discount { amount }
    lines { quantity totalPrice { gross { amount } } variant { id name product { name category { name } } } }
  }
  ... on Order {
    shippingPrice { gross { amount } } discounts { amount { amount } }
    orderLines: lines { quantity productName variantName totalPrice { gross { amount } } variant { id product { category { name } } } }
  }
}`;

export const queries = {
  gatewayInitialize: `subscription { event { ... on PaymentGatewayInitializeSession {
    ${RECIPIENT}
    sourceObject { __typename ... on Checkout { channel { currencyCode } } ... on Order { channel { currencyCode } } }
  } } }`,
  transactionInitialize: `subscription { event { ... on TransactionInitializeSession {
    ${RECIPIENT} data merchantReference action { amount currency }
    ${CART}
  } } }`,
  transactionProcess: `subscription { event { ... on TransactionProcessSession {
    ${RECIPIENT} data merchantReference action { amount currency }
    transaction { id pspReference events { pspReference } }
    ${OWED}
  } } }`,
  transactionRefund: `subscription { event { ... on TransactionRefundRequested {
    ${RECIPIENT} action { amount currency }
    transaction { pspReference chargedAmount { amount } events { pspReference } privateMetafield(key: "${HAND_RETURN_KEY}") }
  } } }`,
};

export function manifest(appUrl: string) {
  const webhook = (name: string, path: string, query: string, event: string) => ({
    name,
    identifier: path,
    targetUrl: `${appUrl}/api/webhooks/${path}`,
    query,
    syncEvents: [event],
    isActive: true,
  });
  return {
    id: APP_IDENTIFIER,
    name: "درگاه‌های پرداخت ایرانی",
    version: APP_VERSION,
    about: "پرداخت با زرین‌پال، زیبال، بانک سامان و درگاه‌های دیگر، با تنظیمات داخل داشبورد. Iranian payment gateways, set up inside the dashboard.",
    author: "idwnis",
    permissions: ["HANDLE_PAYMENTS"],
    appUrl: `${appUrl}/dashboard`,
    tokenTargetUrl: `${appUrl}/api/register`,
    requiredSaleorVersion: ">=3.23 <4",
    brand: { logo: { default: `${appUrl}/static/logo.png` } },
    extensions: [
      {
        label: "درگاه‌های پرداخت",
        identifier: "payments-page",
        mount: "NAVIGATION_ORDERS",
        target: "APP_PAGE",
        permissions: ["HANDLE_PAYMENTS"],
        url: "/payments",
      },
      {
        label: "پرداخت ایرانی",
        identifier: "order-payments",
        mount: "ORDER_DETAILS_WIDGETS",
        target: "WIDGET",
        permissions: ["HANDLE_PAYMENTS"],
        url: `${appUrl}/dashboard/order`,
        options: { widgetTarget: { method: "GET" } },
      },
    ],
    webhooks: [
      webhook("List gateways", "gateway-initialize", queries.gatewayInitialize, "PAYMENT_GATEWAY_INITIALIZE_SESSION"),
      webhook("Open payment", "transaction-initialize", queries.transactionInitialize, "TRANSACTION_INITIALIZE_SESSION"),
      webhook("Finish payment", "transaction-process", queries.transactionProcess, "TRANSACTION_PROCESS_SESSION"),
      webhook("Refund payment", "transaction-refund", queries.transactionRefund, "TRANSACTION_REFUND_REQUESTED"),
    ],
  };
}
