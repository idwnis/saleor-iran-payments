import type { GatewayId } from "../settings.ts";
import type { Fetch } from "./http.ts";
import type { Gateway } from "./types.ts";
import { zarinpal } from "./zarinpal.ts";
import { zibal } from "./zibal.ts";

export type Gateways = Record<GatewayId, Gateway>;
export const createGateways = (fetcher: Fetch): Gateways => ({ zarinpal: zarinpal(fetcher), zibal: zibal(fetcher) });
