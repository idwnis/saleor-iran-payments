export interface Config {
  port: number;
  /** Where browsers and Saleor reach this app, without a slash at the end. */
  appUrl: string;
  saleorApiUrl: string;
  dashboardOrigin: string;
  secretKey: string;
  dataDir: string;
  isTestShopOn: boolean;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is missing. See .env.example.`);
    return value;
  };
  const secretKey = required("SECRET_KEY");
  if (secretKey.length < 32) throw new Error("SECRET_KEY must have at least 32 characters. See .env.example.");
  return {
    port: Number(env.PORT) || 8010,
    appUrl: new URL(required("APP_URL")).href.replace(/\/$/, ""),
    saleorApiUrl: new URL(required("SALEOR_API_URL")).href,
    dashboardOrigin: new URL(required("DASHBOARD_URL")).origin,
    secretKey,
    dataDir: env.DATA_DIR?.trim() || ".data",
    isTestShopOn: env.TEST_SHOP === "true",
  };
}
