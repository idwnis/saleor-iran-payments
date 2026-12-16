# Connecting your shop

Your shop talks only to Saleor's GraphQL API, never to this app. It needs a Saleor checkout in a channel with currency `IRR`, with products, address and shipping method already set. [src/test-shop.ts](../src/test-shop.ts) is a small working example.

All amounts are **rials**. Divide by ten to show toman.

## 1. Ask which gateways are on

```graphql
mutation ($checkout: ID!) {
  paymentGatewayInitialize(id: $checkout, paymentGateways: [{ id: "saleor.iran-payments" }]) {
    gatewayConfigs { data errors { message } }
    errors { message }
  }
}
```

`data.gateways` is a list like this, in the order to show:

```json
{ "id": "zarinpal", "name": "زرین‌پال", "kind": "card", "maxAmount": 1000000000, "testMode": false, "returnsBy": "GET" }
```

`kind` is `"credit"` for SnappPay, TorobPay and DigiPay, where the shopper pays in instalments. Show those separately.

## 2. Start a payment

```graphql
mutation ($checkout: ID!, $amount: PositiveDecimal, $data: JSON) {
  transactionInitialize(id: $checkout, amount: $amount, paymentGateway: { id: "saleor.iran-payments", data: $data }) {
    transaction { id }
    data
    errors { message }
  }
}
```

```json
{ "gateway": "zarinpal", "returnUrl": "https://shop.ir/checkout/return", "mobile": "09121234567" }
```

- `amount` is what the checkout still owes (`checkout.totalBalance`, as a positive number), but at most the gateway's `maxAmount`.
- `returnUrl` must be on an address saved in the settings. `mobile` is optional for card payments, where it brings up saved cards. Always send it for `"credit"` gateways.
- Do not send `action`. Saleor allows it only for staff and apps.

If `data.paymentUrl` is there, save `transaction.id` (a cookie is fine) and send the shopper to that address. If not, show `data.message`.

Send the shopper from a page of your own shop, and do not set `Referrer-Policy: no-referrer` there. Saman opens only when the browser says which shop the shopper comes from.

## 3. Finish the payment

On your return page, pass on every parameter you received, without reading or judging them:

```graphql
mutation ($payment: ID!, $data: JSON) {
  transactionProcess(id: $payment, data: $data) {
    transactionEvent { type message }
    data
    errors { message }
  }
}
```

| `transactionEvent.type` | What to do |
| --- | --- |
| `CHARGE_SUCCESS` | If the checkout still owes something, start the next part at step 2. Otherwise call `checkoutComplete`. |
| `CHARGE_FAILURE` | Show `message` and let the shopper try again |
| `CHARGE_ACTION_REQUIRED` | The gateway has not answered. Call `transactionProcess` again after a few seconds, with the same parameters |

Calling it twice is safe.

**Gateways with `returnsBy: "POST"`** (most banks, AqayePardakht, PayPing and the instalment services) send the shopper back with a form. Browsers then leave out `SameSite=Lax` cookies, so the shopper looks logged out. Accept both ways for every gateway, and turn the form into an ordinary visit first. In Next.js:

```ts
// app/checkout/return/route.ts — then read the parameters on /checkout/finish
async function toPage(request: Request, fields: URLSearchParams) {
  return Response.redirect(new URL(`/checkout/finish?${fields}`, request.url), 303);
}
export const GET = (request: Request) => toPage(request, new URL(request.url).searchParams);
export const POST = async (request: Request) =>
  toPage(request, new URLSearchParams((await request.formData()) as unknown as Record<string, string>));
```

## When an order is paid in parts

Tell the shopper before they start how many payments there will be. If they stop after the first one, that money has been taken: the payments page shows it without an order, and you have to refund it.
