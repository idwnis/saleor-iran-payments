# Iranian payments for Saleor

Takes payments through Iranian gateways. Everything is set up and followed inside the Saleor dashboard, in Persian or English.

| Gateway | Try it without an account | Refund from the order page |
| --- | --- | --- |
| Zarinpal (زرین‌پال) | Yes | Within 30 minutes, whole payment |
| Zibal (زیبال) | Yes | No, use Zibal's panel |
| Saman Bank (بانک سامان، سپ) | No test mode exists | Within 50 minutes, whole payment |
| AqayePardakht (آقای پرداخت) | Yes | No, use its panel |
| Shepa (شپا) | Yes | No, use its panel |
| BitPay.ir (بیت‌پی) | Yes | No, use its panel |
| NovinoPay (نوینوپی) | Yes | No, use its panel |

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
| `npm run sandbox-test` | Pays, cancels and pays in parts on the real test gateways, through your local Saleor |

## Going live

1. Put the app on a server with HTTPS and a **fixed IP address**. Zarinpal and Saman need that address registered. Ask them whether a server outside Iran is accepted.
2. Set the values in `.env`. Keep a copy of `SECRET_KEY`: without it the saved codes cannot be read. Keep the folder in `DATA_DIR`: it holds the app's Saleor token.
3. Give Saleor a permanent `RSA_PRIVATE_KEY`, otherwise its signatures change at every restart.
4. In Saleor, create a channel with currency `IRR`. Turn on "automatically complete fully paid checkouts", so an order is placed even when the shopper closes the browser right after paying.
5. Install the app, enter the codes, turn test mode off and press «بررسی اتصال».
6. Make one small real payment per gateway and check that it arrives. For Saman this is the only possible test.

Leave `TEST_SHOP` off.

Two limits to know:

- **Run one copy of the app.** The protection that stops one Saman receipt from paying for two orders at the same moment works inside a single process.
- **Do not remove and reinstall the app while the shop is selling.** Saleor shows an app only the payments of its current installation, so a new one cannot see which Saman receipts were used before. If you must, turn Saman off for an hour first.

## How money is protected

- An order is paid only after the gateway itself confirms the exact amount. Nothing that comes back through the shopper's browser is trusted.
- A payment for more than the order still owes is not confirmed, so the gateway returns it. This covers changed carts and double payments.
- When a gateway gives no clear answer, the payment stays open and can be checked again.
- Codes are encrypted before they are stored. They never reach the browser or the logs.

## Connecting a shop

See [docs/connect-your-frontend.md](docs/connect-your-frontend.md).

## Adding a gateway

Write a module like [src/gateways/zibal.ts](src/gateways/zibal.ts), then add it to [src/gateways/index.ts](src/gateways/index.ts), to the list in [src/settings.ts](src/settings.ts) and to [public/texts.js](public/texts.js).

Font: [Vazirmatn](https://github.com/rastikerdar/vazirmatn), under the [SIL Open Font License](public/fonts/Vazirmatn-OFL.txt).
