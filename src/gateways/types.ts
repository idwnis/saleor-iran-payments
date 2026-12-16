export interface Account {
  merchant: string;
  testMode: boolean;
}

export interface OpenInput extends Account {
  /** whole rials */
  amount: number;
  returnUrl: string;
  description: string;
  orderReference: string;
  mobile?: string;
}
export type OpenResult =
  | { status: "opened"; reference: string; paymentUrl: string }
  | { status: "failed"; reason: string };

export interface ConfirmInput extends Account {
  reference: string;
  amount: number;
  orderReference: string;
}
export interface Card {
  firstDigits?: string;
  lastDigits?: string;
}
/** "unknown" means the gateway gave no clear answer: the same payment can be confirmed again later. */
export type ConfirmResult =
  | { status: "paid"; trackingNumber: string; card: Card }
  | { status: "failed"; reason: string }
  | { status: "unknown" };

export type ReverseResult = { status: "reversed" } | { status: "failed"; reason: string } | { status: "unknown" };

export interface Gateway {
  open(input: OpenInput): Promise<OpenResult>;
  confirm(input: ConfirmInput): Promise<ConfirmResult>;
  /** Gives the whole payment back. Only gateways with a documented call have it. */
  reverse?(input: Account & { reference: string }): Promise<ReverseResult>;
  /** Reads the parameters the gateway added to the return address. */
  wasCancelled(returned: Record<string, unknown>): boolean;
}
