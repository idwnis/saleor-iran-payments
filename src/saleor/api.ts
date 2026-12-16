import type { Fetch } from "../gateways/http.ts";

export class SaleorError extends Error {}

export type SaleorApi = <T>(token: string, query: string, variables?: object) => Promise<T>;

export const saleorApi =
  (fetcher: Fetch, url: string): SaleorApi =>
  async (token, query, variables = {}) => {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = (await response.json()) as { data?: unknown; errors?: { message: string }[] };
    if (answer.errors?.length || !answer.data) throw new SaleorError(answer.errors?.[0]?.message ?? "No answer");
    return answer.data as never;
  };

export const SETTINGS_KEY = "iran-payments-settings";

export async function readOwnApp(api: SaleorApi, token: string) {
  const { app } = await api<{ app: { id: string; identifier: string; privateMetafield: string | null } | null }>(
    token,
    `query($key: String!) { app { id identifier privateMetafield(key: $key) } }`,
    { key: SETTINGS_KEY },
  );
  return app;
}

export async function saveOwnSettings(api: SaleorApi, token: string, appId: string, value: string) {
  const { updatePrivateMetadata: result } = await api<{ updatePrivateMetadata: { errors: { message: string }[] } }>(
    token,
    `mutation($id: ID!, $input: [MetadataInput!]!) {
      updatePrivateMetadata(id: $id, input: $input) { errors { message } }
    }`,
    { id: appId, input: [{ key: SETTINGS_KEY, value }] },
  );
  if (result.errors[0]) throw new SaleorError(result.errors[0].message);
}

/** The payments that carry this reference, whether charged or not. Saleor shows this installation's payments only. */
export async function paymentsWith(api: SaleorApi, token: string, pspReference: string) {
  const { transactions } = await api<{ transactions: { edges: { node: { id: string } }[] } }>(
    token,
    `query($reference: String!) {
      transactions(first: 5, where: { pspReference: { eq: $reference } }) { edges { node { id } } }
    }`,
    { reference: pspReference },
  );
  return transactions.edges.map(({ node }) => node.id);
}

export interface ListedPayment {
  id: string;
  createdAt: string;
  pspReference: string;
  charged: number;
  refunded: number;
  amount: number;
  events: { type: string; message: string; createdAt: string; pspReference: string }[];
  card: { name: string; lastDigits: string | null } | null;
  order: { id: string; number: string } | null;
}

interface TransactionNode {
  id: string;
  createdAt: string;
  pspReference: string;
  chargedAmount: { amount: number };
  refundedAmount: { amount: number };
  events: { type: string; message: string; createdAt: string; pspReference: string; amount: { amount: number } }[];
  paymentMethodDetails: { name: string; lastDigits?: string | null } | null;
  order: { id: string; number: string } | null;
}

const FIELDS = `
  id createdAt pspReference
  chargedAmount { amount } refundedAmount { amount }
  events { type message createdAt pspReference amount { amount } }
  paymentMethodDetails { name ... on CardPaymentMethodDetails { lastDigits } }
  order { id number }`;

function toPayment(node: TransactionNode): ListedPayment {
  return {
    id: node.id,
    createdAt: node.createdAt,
    pspReference: node.pspReference || (node.events.find((event) => event.pspReference)?.pspReference ?? ""),
    charged: node.chargedAmount.amount,
    refunded: node.refundedAmount.amount,
    amount: Math.max(0, ...node.events.map((event) => event.amount.amount)),
    events: node.events.map(({ type, message, createdAt, pspReference }) => ({ type, message, createdAt, pspReference })),
    card: node.paymentMethodDetails && {
      name: node.paymentMethodDetails.name,
      lastDigits: node.paymentMethodDetails.lastDigits ?? null,
    },
    order: node.order,
  };
}

/** Newest first. Uses the staff member's own token, so they see only what Saleor lets them see. */
export async function listPayments(api: SaleorApi, staffToken: string, appIdentifier: string, after: string | null) {
  const { transactions } = await api<{
    transactions: { edges: { node: TransactionNode }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  }>(
    staffToken,
    `query($app: String!, $after: String) {
      transactions(first: 25, after: $after, where: { appIdentifier: { eq: $app } },
        sortBy: { field: CREATED_AT, direction: DESC }) {
        edges { node { ${FIELDS} } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { app: appIdentifier, after },
  );
  return {
    payments: transactions.edges.map(({ node }) => toPayment(node)),
    next: transactions.pageInfo.hasNextPage ? transactions.pageInfo.endCursor : null,
  };
}

export async function orderPayments(api: SaleorApi, staffToken: string, orderId: string) {
  const { order } = await api<{ order: { transactions: TransactionNode[] } | null }>(
    staffToken,
    `query($id: ID!) { order(id: $id) { transactions { ${FIELDS} } } }`,
    { id: orderId },
  );
  return (order?.transactions ?? []).map(toPayment);
}
