/**
 * Prepares a LOCAL Saleor for trying payments: installs this app and adds a rial channel with two products.
 * Uses the demo administrator of Saleor's own sample data. Safe to run again.
 */
const API = process.env.SALEOR_API_URL ?? "";
const APP_URL = process.env.APP_URL ?? "";
if (new URL(API).hostname !== "localhost") throw new Error("This script only works with a Saleor on localhost.");

let token = "";
async function saleor(query: string, variables: object = {}): Promise<any> {
  const response = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ query, variables }),
  });
  const { data, errors } = (await response.json()) as any;
  if (errors) throw new Error(errors[0].message);
  for (const [name, answer] of Object.entries<any>(data)) {
    if (answer?.errors?.length) throw new Error(`${name}: ${JSON.stringify(answer.errors)}`);
  }
  return data;
}

const email = process.env.DEMO_EMAIL ?? "admin@example.com";
const password = process.env.DEMO_PASSWORD ?? "admin";
token = (await saleor(`mutation($email: String!, $password: String!) { tokenCreate(email: $email, password: $password) { token errors { message } } }`, { email, password })).tokenCreate.token;

/* ---------- the rial channel ---------- */

const { channels } = await saleor(`{ channels { id slug } }`);
let channel = channels.find(({ slug }: any) => slug === "iran")?.id;
const { shippingZones, warehouses } = await saleor(`{
  shippingZones(first: 50) { edges { node { id name countries { code } shippingMethods { id name type } } } }
  warehouses(first: 50) { edges { node { id name shippingZones(first: 20) { edges { node { id } } } } } }
}`);
const zone = shippingZones.edges.map(({ node }: any) => node).find((z: any) => z.countries.some(({ code }: any) => code === "IR"));
const warehouse = warehouses.edges.map(({ node }: any) => node).find((w: any) => w.shippingZones.edges.some(({ node }: any) => node.id === zone.id));
if (!channel) {
  channel = (
    await saleor(
      `mutation($input: ChannelCreateInput!) { channelCreate(input: $input) { channel { id } errors { field message } } }`,
      {
        input: {
          name: "فروشگاه ایران",
          slug: "iran",
          currencyCode: "IRR",
          defaultCountry: "IR",
          isActive: true,
          addShippingZones: [zone.id],
          addWarehouses: [warehouse.id],
          checkoutSettings: { automaticallyCompleteFullyPaidCheckouts: true },
        },
      },
    )
  ).channelCreate.channel.id;
}
await saleor(
  `mutation($id: ID!, $input: ShippingMethodChannelListingInput!) { shippingMethodChannelListingUpdate(id: $id, input: $input) { errors { field message } } }`,
  {
    id: zone.shippingMethods.find(({ type }: any) => type === "PRICE").id,
    input: { addChannels: [{ channelId: channel, price: 900000, minimumOrderPrice: 0 }] },
  },
);

/* ---------- two products: one cheap, one above Zarinpal's limit for a single payment ---------- */

const { products } = await saleor(`{ products(first: 30, channel: "default-channel") { edges { node { id name variants { id name } } } } }`);
const chosen = products.edges.map(({ node }: any) => node).filter((p: any) => p.variants.length).slice(0, 2);
for (const [index, product] of chosen.entries()) {
  await saleor(
    `mutation($id: ID!, $input: ProductChannelListingUpdateInput!) { productChannelListingUpdate(id: $id, input: $input) { errors { field message } } }`,
    { id: product.id, input: { updateChannels: [{ channelId: channel, isPublished: true, visibleInListings: true, isAvailableForPurchase: true }] } },
  );
  await saleor(
    `mutation($id: ID!, $input: [ProductVariantChannelListingAddInput!]!) { productVariantChannelListingUpdate(id: $id, input: $input) { errors { field message } } }`,
    { id: product.variants[0].id, input: [{ channelId: channel, price: index === 0 ? 8_500_000 : 1_250_000_000 }] },
  );
  await saleor(
    `mutation($stocks: [StockBulkUpdateInput!]!) { stockBulkUpdate(stocks: $stocks) { errors { message } } }`,
    { stocks: [{ variantId: product.variants[0].id, warehouseId: warehouse.id, quantity: 100 }] },
  ).catch((error) => console.log(`Stock of ${product.name} was left as it is: ${error.message}`));
}
console.log("Channel ready with:", chosen.map(({ name }: any) => name).join(", "));

/* ---------- installing the app ---------- */

const { apps } = await saleor(`{ apps(first: 50) { edges { node { id identifier } } } }`);
if (apps.edges.some(({ node }: any) => node.identifier === "saleor.iran-payments")) console.log("The app is already installed.");
else {
  const { appsInstallations: old } = await saleor(`{ appsInstallations { id status } }`);
  for (const { id, status } of old.filter((one: any) => one.status === "FAILED")) {
    await saleor(`mutation($id: ID!) { appDeleteFailedInstallation(id: $id) { errors { message } } }`, { id });
    console.log("Removed a failed installation:", status);
  }
  await saleor(
    `mutation($input: AppInstallInput!) { appInstall(input: $input) { appInstallation { id status } errors { field message code } } }`,
    { input: { appName: "درگاه‌های پرداخت ایرانی", manifestUrl: `${APP_URL}/api/manifest`, permissions: ["HANDLE_PAYMENTS"] } },
  );
  const { appsInstallations, apps: now } = await saleor(`{ appsInstallations { status message } apps(first: 50) { edges { node { identifier isActive } } } }`);
  console.log("Installing:", JSON.stringify({ appsInstallations, apps: now.edges.map(({ node }: any) => node) }));
}

/* ---------- every gateway that has a test mode, switched on in test mode ---------- */

const installed = (await saleor(`{ apps(first: 50) { edges { node { id identifier } } } }`)).apps.edges
  .map(({ node }: any) => node)
  .find(({ identifier }: any) => identifier === "saleor.iran-payments");
const { app } = await saleor(`query($id: ID!) { app(id: $id) { accessToken } }`, { id: installed.id });
const asStaff = { Authorization: `Bearer ${app.accessToken}`, "Content-Type": "application/json" };
const settings = (await (await fetch(`${APP_URL}/api/settings`, { headers: asStaff })).json()) as any;
const testable = Object.entries<any>(settings.gateways).filter(([, gateway]) => gateway.hasTestMode);
const saved = await fetch(`${APP_URL}/api/settings`, {
  method: "PUT",
  headers: asStaff,
  body: JSON.stringify({
    gateways: Object.fromEntries(testable.map(([id]) => [id, { enabled: true, testMode: true }])),
    returnOrigins: [...settings.returnOrigins, APP_URL],
  }),
});
if (!saved.ok) throw new Error(`The settings were not saved: ${await saved.text()}`);
console.log("In test mode:", testable.map(([id]) => id).join(", "));
