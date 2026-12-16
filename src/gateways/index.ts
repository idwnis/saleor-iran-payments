import type { GatewayId } from "../settings.ts";
import { aqayepardakht } from "./aqayepardakht.ts";
import { bitpay } from "./bitpay.ts";
import type { Fetch } from "./http.ts";
import { novinopay } from "./novinopay.ts";
import { saman } from "./saman.ts";
import { shepa } from "./shepa.ts";
import type { Gateway } from "./types.ts";
import { zarinpal } from "./zarinpal.ts";
import { zibal } from "./zibal.ts";

export type Gateways = Record<GatewayId, Gateway>;
/** To add a gateway: write its module, then add it here and to the catalog in settings.ts. */
export const createGateways = (fetcher: Fetch): Gateways => ({
  zarinpal: zarinpal(fetcher),
  zibal: zibal(fetcher),
  saman: saman(fetcher),
  aqayepardakht: aqayepardakht(fetcher),
  shepa: shepa(fetcher),
  bitpay: bitpay(fetcher),
  novinopay: novinopay(fetcher),
});
