import { SETTINGS_KEY } from "./saleor/api.ts";

export const APP_IDENTIFIER = "saleor.iran-payments";
export const APP_VERSION = "0.1.0";

/** Settings travel inside each signed webhook, so no extra call is needed and they are never out of date. */
const RECIPIENT = `recipient { privateMetafield(key: "${SETTINGS_KEY}") }`;
const OWED = `sourceObject {
  __typename
  ... on Checkout { totalBalance { amount } }
  ... on Order { totalBalance { amount } }
}`;

export const queries = {
  gatewayInitialize: `subscription { event { ... on PaymentGatewayInitializeSession {
    ${RECIPIENT}
    sourceObject { __typename ... on Checkout { channel { currencyCode } } ... on Order { channel { currencyCode } } }
  } } }`,
  transactionInitialize: `subscription { event { ... on TransactionInitializeSession {
    ${RECIPIENT} data merchantReference action { amount currency }
  } } }`,
  transactionProcess: `subscription { event { ... on TransactionProcessSession {
    ${RECIPIENT} data merchantReference action { amount currency }
    transaction { pspReference events { pspReference } }
    ${OWED}
  } } }`,
  transactionRefund: `subscription { event { ... on TransactionRefundRequested {
    ${RECIPIENT} action { amount currency }
    transaction { pspReference chargedAmount { amount } events { pspReference } }
  } } }`,
};

export function manifest(appUrl: string) {
  const webhook = (name: string, path: string, query: string, event: string, kind: "syncEvents" | "asyncEvents") => ({
    name,
    identifier: path,
    targetUrl: `${appUrl}/api/webhooks/${path}`,
    query,
    [kind]: [event],
    isActive: true,
  });
  return {
    id: APP_IDENTIFIER,
    name: "درگاه‌های پرداخت ایرانی",
    version: APP_VERSION,
    about: "پرداخت با زرین‌پال و زیبال، با تنظیمات داخل داشبورد. Zarinpal and Zibal payments, set up inside the dashboard.",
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
      webhook("List gateways", "gateway-initialize", queries.gatewayInitialize, "PAYMENT_GATEWAY_INITIALIZE_SESSION", "syncEvents"),
      webhook("Open payment", "transaction-initialize", queries.transactionInitialize, "TRANSACTION_INITIALIZE_SESSION", "syncEvents"),
      webhook("Finish payment", "transaction-process", queries.transactionProcess, "TRANSACTION_PROCESS_SESSION", "syncEvents"),
      webhook("Refund payment", "transaction-refund", queries.transactionRefund, "TRANSACTION_REFUND_REQUESTED", "asyncEvents"),
    ],
  };
}
