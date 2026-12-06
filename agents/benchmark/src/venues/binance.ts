import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

const BASE = "https://fapi.binance.com";
/** Read at call time, so a symbol from .env.local (loaded in main) applies. */
const symbol = () => process.env.BINANCE_SYMBOL ?? "HBARUSDT";

export function parseBinance(latest: any, fundingInfo: any, nowS: number): VenueReading {
  const SYMBOL = symbol();
  const rate = Number(latest?.lastFundingRate);
  if (latest?.symbol !== SYMBOL || !Number.isFinite(rate)) throw new Error(`binance: bad payload ${JSON.stringify(latest).slice(0, 120)}`);
  // fundingInfo lists only symbols with a non-default interval: a valid list without the symbol means 8h.
  // A non-array (an error object such as a rate limit) is an invalid payload: drop the venue.
  if (!Array.isArray(fundingInfo)) throw new Error(`binance: bad fundingInfo ${JSON.stringify(fundingInfo).slice(0, 120)}`);
  const info = fundingInfo.find((x: any) => x?.symbol === SYMBOL);
  const intervalH = info === undefined ? 8 : Number(info.fundingIntervalHours);
  if (!(Number.isFinite(intervalH) && intervalH > 0)) throw new Error(`binance: bad fundingIntervalHours ${info?.fundingIntervalHours}`);
  const asOfS = Number(latest.time) > 0 ? Math.floor(Number(latest.time) / 1000) : nowS; // ms → s
  return { id: "binance", ratePerInterval: rate, intervalH, asOfS };
}

export async function fetchBinance(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  const [latest, info] = await Promise.all([
    getJson(f, `${BASE}/fapi/v1/premiumIndex?symbol=${symbol()}`),
    getJson(f, `${BASE}/fapi/v1/fundingInfo`),
  ]);
  return parseBinance(latest, info, nowS);
}
