# Iranian payments for Saleor

Takes payments through Iranian gateways. Everything is set up and followed inside the Saleor dashboard, in Persian or English.

Twenty gateways are included. They are not all proven to the same degree:

| Gateway | State | Refund from the order page |
| --- | --- | --- |
| Zibal (زیبال), AqayePardakht (آقای پرداخت), Shepa (شپا), BitPay.ir (بیت‌پی), NovinoPay (نوینوپی) | **Proven:** whole payments ran on their test gateways, through Saleor, on 2026-12-17 | No, use the gateway's panel |
| Zarinpal (زرین‌پال) | Opening and cancelling ran on its sandbox. Paying was not finished, because its test page asks for a security code | Within 30 minutes, whole payment |
| Saman (بانک سامان) | Written from Saman's manual 3.6. Never paid with | Within 50 minutes, whole payment |
| SnappPay (اسنپ‌پی) | Written from SnappPay's document 1.7. Never paid with | Whole purchase |
| TorobPay (ترب‌پی) | Written after TorobPay's own WooCommerce plugin. Never paid with | Whole purchase |
| NextPay (نکست‌پی) | Written after open-source code. Never paid with | Within 20 minutes, whole payment |
| Mellat (بانک ملت), Sadad (بانک ملی), Parsian (بانک پارسیان), Pasargad (بانک پاسارگاد), Saderat (بانک صادرات), Eghtesad Novin (بانک اقتصاد نوین), IranKish (ایران‌کیش), PayPing (پی‌پینگ), Vandar (وندار), DigiPay (دیجی‌پی) | Written after open-source code. Never paid with | No, use the gateway's panel |

The gateways that were never paid with have no open test mode. Their live services were asked with made-up accounts, and answered as expected ("unknown merchant"). That shows that the address and the form of the first message are right, not that a payment works. **Make one small real payment with each of them before you sell.** The source of each one is named at the top of its file in [src/gateways](src/gateways).

Left out: IDPay and Pay.ir, whose services do not answer any more, and Bank Sepah, for which no code or manual was found.

## In the dashboard

Open **سفارش‌ها › درگاه‌های پرداخت** (Orders › Payment gateways).

- **Settings:** turn gateways on, enter their codes, set a limit per payment, enter your shop's address, check the connection.
- **Payments:** every attempt with its status, tracking number, card ending and order.
- Each order page also shows its payments.

Only staff with the "Handle payments" permission can open these pages. A saved code is never shown again in full.

## Run it on this computer

Needs Node.js 24 and Saleor 3.23 or later.

```bash
npm install
cp .env.example .env   # fill it in
npm start
```

Then install the app from the dashboard: Extensions › Add extension › `http://localhost:8010/api/manifest`.

With Saleor's demo data, `npm run local-demo` installs the app, adds a rial channel with two products and turns on every test mode. With `TEST_SHOP=true`, a pretend shop opens at <http://localhost:8010/test-shop>.

When Saleor runs in Docker, `localhost:8010` inside its container is not this computer. Saleor must be able to open `APP_URL`.

| Command | What it does |
| --- | --- |
| `npm test` | Tests all payment rules without a network |
| `npm run typecheck` | Checks types |
| `npm run sandbox-test` | Pays, cancels and pays in parts on five real test gateways, through your local Saleor |

## Going live

1. Put the app on a server with HTTPS and a **fixed IP address**. Zarinpal and the banks need that address registered. Ask them whether a server outside Iran is accepted.
2. Set the values in `.env`. Keep a copy of `SECRET_KEY`: without it the saved codes cannot be read. Keep the folder in `DATA_DIR`: it holds the app's Saleor token.
3. Give Saleor a permanent `RSA_PRIVATE_KEY`, otherwise its signatures change at every restart.
4. In Saleor, create a channel with currency `IRR`. Turn on "automatically complete fully paid checkouts", so an order is placed even when the shopper closes the browser right after paying.
5. Install the app, enter the codes, turn test mode off and press «بررسی اتصال».
6. Make one small real payment per gateway, check that it arrives, and try a refund where the table above offers it.

Leave `TEST_SHOP` off.

Two limits to know:

- **Run one copy of the app.** The protection that stops one bank receipt from paying for two orders at the same moment works inside a single process.
- **Do not remove and reinstall the app while the shop is selling.** Saleor shows an app only the payments of its current installation, so a new one cannot see which bank receipts were used before. If you must, turn Saman, Mellat, Saderat, IranKish, PayPing and DigiPay off for an hour first.

## Money given back by hand

Most gateways return money only in their own panel. Tell Saleor too, or the shopper could finish the order with money that is gone. An app or script with the "Handle payments" permission does it in two steps:

1. Write `{"reference": "<the bank's number>", "amount": <rials>, "at": "<ISO time>"}` to the payment's private metadata under `iran-payments-hand-return`.
2. Call `transactionRequestAction(id, actionType: REFUND, amount)`.

This app then records the refund without asking the gateway. The mark works for ten minutes and for that amount only.

## How money is protected

- An order is paid only after the gateway itself confirms the exact amount. Nothing that comes back through the shopper's browser is trusted.
- A payment for more than the order still owes is not confirmed, so the gateway returns it. This covers changed carts and double payments.
- When a gateway gives no clear answer, the payment stays open and can be checked again.
- A bank receipt is checked against earlier payments before the bank is asked, so one receipt cannot pay for two orders.
- Instalment services receive the names, numbers and prices of the goods and the shopper's mobile number. Other gateways receive only the amount, an order number and the mobile number.
- Codes are encrypted before they are stored. They never reach the browser or the logs.

## Connecting a shop

See [docs/connect-your-frontend.md](docs/connect-your-frontend.md).

## Adding a gateway

Write a module like [src/gateways/zibal.ts](src/gateways/zibal.ts), then add it to [src/gateways/index.ts](src/gateways/index.ts), to the list in [src/settings.ts](src/settings.ts) and to [public/texts.js](public/texts.js). When the bank's receipt comes back through the shopper's browser, use [src/gateways/receipts.ts](src/gateways/receipts.ts) as Saman does.

## License

[MIT](LICENSE). The font [Vazirmatn](https://github.com/rastikerdar/vazirmatn) has its own license, the [SIL Open Font License](public/fonts/Vazirmatn-OFL.txt).
