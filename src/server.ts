import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { createGateways } from "./gateways/index.ts";
import { saleorApi } from "./saleor/api.ts";
import { fileStore } from "./saleor/installation.ts";
import { saleorKeys } from "./saleor/keys.ts";

const config = readConfig(process.env);
const app = createApp({
  config,
  keys: saleorKeys(config.saleorApiUrl),
  api: saleorApi(fetch, config.saleorApiUrl),
  store: fileStore(config.dataDir),
  gateways: createGateways(fetch),
});
if (config.isTestShopOn) {
  const { addTestShop } = await import("./test-shop.ts");
  addTestShop(app, config);
}
const server = serve({ fetch: app.fetch, port: config.port }, () => console.log(`Listening on port ${config.port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
