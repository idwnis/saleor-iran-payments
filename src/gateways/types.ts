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
  /** What came back through the shopper's browser. Anyone can write anything in it. */
  returned: Record<string, unknown>;
  /** References Saleor saved for this payment, without the gateway's name. */
  savedReferences: string[];
  /** Whether another payment in Saleor was already charged with this reference. */
  isUsedElsewhere(reference: string): Promise<boolean>;
}
export interface Card {
  firstDigits?: string;
  lastDigits?: string;
}
/**
 * "unknown" means the gateway gave no clear answer: the same payment can be confirmed again later.
 * `reference` replaces the one from opening, for gateways that give the final one only after payment.
 */
export type ConfirmResult =
  | { status: "paid"; trackingNumber: string; card: Card; reference?: string }
  | { status: "failed"; reason: string }
  | { status: "unknown"; reference?: string };

export type ReverseResult = { status: "reversed" } | { status: "failed"; reason: string } | { status: "unknown" };

export interface Gateway {
  /** How the shopper comes back. After "POST" a browser sends no SameSite=Lax cookies. */
  returnsBy: "GET" | "POST";
  open(input: OpenInput): Promise<OpenResult>;
  confirm(input: ConfirmInput): Promise<ConfirmResult>;
  /** Gives the whole payment back. Only gateways with a documented call have it. */
  reverse?(input: Account & { reference: string }): Promise<ReverseResult>;
  /** Reads the parameters the gateway added to the return address. */
  wasCancelled(returned: Record<string, unknown>): boolean;
}
