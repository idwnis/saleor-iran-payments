export interface Account {
  /** What the gateway gave the shop: codes, user names, passwords. The names are those in settings.ts. */
  codes: Record<string, string>;
  testMode: boolean;
}

/** Instalment services want to know what is being bought. Amounts in rials. */
export interface Cart {
  items: { id: number; name: string; category: string; count: number; amount: number }[];
  shipping: number;
  discount: number;
}

export interface OpenInput extends Account {
  /** whole rials */
  amount: number;
  returnUrl: string;
  description: string;
  orderReference: string;
  mobile?: string;
  cart: Cart;
}
/** Some banks can only be entered with a form; payments.ts turns that into an ordinary address. */
export interface EntryForm {
  action: string;
  fields: Record<string, string>;
}
export type OpenResult =
  | { status: "opened"; reference: string; paymentUrl: string }
  | { status: "opened"; reference: string; form: EntryForm }
  | { status: "failed"; reason: string };

export interface ConfirmInput extends Account {
  reference: string;
  amount: number;
  orderReference: string;
  /** What came back through the shopper's browser. Anyone can write anything in it. */
  returned: Record<string, unknown>;
  /** References Saleor saved for this payment, without the gateway's name. */
  savedReferences: string[];
  /** Whether another payment in Saleor already carries this reference. */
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
  /** Gives the whole payment back. Only gateways with a known call have it. */
  reverse?(input: Account & { reference: string; amount: number }): Promise<ReverseResult>;
  /** Tells the gateway that a payment will not be confirmed, where waiting is not enough. */
  release?(input: Account & { reference: string }): Promise<void>;
  /** Reads the parameters the gateway added to the return address. */
  wasCancelled(returned: Record<string, unknown>): boolean;
}
