import type { GatewayId } from "../settings.ts";
import { aqayepardakht } from "./aqayepardakht.ts";
import { bitpay } from "./bitpay.ts";
import { snapppay, torobpay } from "./credit.ts";
import { digipay } from "./digipay.ts";
import { eghtesadnovin } from "./eghtesadnovin.ts";
import type { Fetch } from "./http.ts";
import { irankish } from "./irankish.ts";
import { mellat } from "./mellat.ts";
import { nextpay } from "./nextpay.ts";
import { novinopay } from "./novinopay.ts";
import { parsian } from "./parsian.ts";
import { pasargad } from "./pasargad.ts";
import { payping } from "./payping.ts";
import { sadad } from "./sadad.ts";
import { saderat } from "./saderat.ts";
import { saman } from "./saman.ts";
import { shepa } from "./shepa.ts";
import type { Gateway } from "./types.ts";
import { vandar } from "./vandar.ts";
import { zarinpal } from "./zarinpal.ts";
import { zibal } from "./zibal.ts";

/** To add a gateway: write its module, then add it here, to the catalog in settings.ts and to public/texts.js. */
const makers: Record<GatewayId, (fetcher: Fetch) => Gateway> = {
  zarinpal,
  zibal,
  aqayepardakht,
  shepa,
  bitpay,
  novinopay,
  nextpay,
  payping,
  vandar,
  saman,
  mellat,
  sadad,
  parsian,
  pasargad,
  saderat,
  eghtesadnovin,
  irankish,
  snapppay,
  torobpay,
  digipay,
};

export type Gateways = Record<GatewayId, Gateway>;
export const createGateways = (fetcher: Fetch): Gateways =>
  Object.fromEntries(Object.entries(makers).map(([id, make]) => [id, make(fetcher)])) as Gateways;
