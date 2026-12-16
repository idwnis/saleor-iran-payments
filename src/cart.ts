import type { Cart } from "./gateways/types.ts";

interface Amount {
  amount: number;
}
interface Line {
  quantity: number;
  totalPrice: { gross: Amount };
  productName?: string;
  variantName?: string;
  variant: { id: string; name?: string; product: { name?: string; category: { name: string } | null } } | null;
}
/** The parts of a checkout or an order that instalment services ask for. */
export interface SoldThing {
  lines?: Line[];
  orderLines?: Line[];
  shippingPrice?: { gross: Amount };
  discount?: Amount | null;
  discounts?: { amount: Amount }[];
}

/** "ProductVariant:384" in base64 → 384. The services want numbers. */
const numberOf = (id: string | undefined) => Number(/:(\d+)$/.exec(Buffer.from(id ?? "", "base64").toString())?.[1] ?? 0);

export function readCart(sold: SoldThing | undefined): Cart {
  const { orderLines = [], lines = orderLines, shippingPrice, discount, discounts = [] } = sold ?? {};
  return {
    items: lines.map(({ quantity, totalPrice, productName, variantName, variant }, index) => ({
      id: numberOf(variant?.id) || index + 1,
      name: [productName ?? variant?.product.name, variantName ?? variant?.name].filter(Boolean).join(" ").slice(0, 200),
      category: variant?.product.category?.name ?? "کالا",
      count: quantity,
      // Rounded up, so that the goods never add up to less than the payment.
      amount: Math.ceil(totalPrice.gross.amount / quantity),
    })),
    shipping: Math.ceil(shippingPrice?.gross.amount ?? 0),
    discount: discount?.amount ?? discounts.reduce((sum, { amount }) => sum + amount.amount, 0),
  };
}
