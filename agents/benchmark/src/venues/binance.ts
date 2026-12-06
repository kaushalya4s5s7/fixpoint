import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

const BASE = "https://fapi.binance.com";
const SYMBOL = process.env.BINANCE_SYMBOL ?? "HBARUSDT";

export function parseBinance(latest: any, fundingInfo: any, nowS: number): VenueReading {
  const rate = Number(latest?.lastFundingRate);
  if (latest?.symbol !== SYMBOL || !Number.isFinite(rate)) throw new Error(`binance: bad payload ${JSON.stringify(latest).slice(0, 120)}`);
  const info = Array.isArray(fundingInfo) ? fundingInfo.find((x: any) => x?.symbol === SYMBOL) : undefined;
  const intervalH = Number(info?.fundingIntervalHours ?? 8); // absent from fundingInfo = the 8h default
  const asOfS = Number(latest.time) > 0 ? Math.floor(Number(latest.time) / 1000) : nowS; // ms → s
  return { id: "binance", ratePerInterval: rate, intervalH, asOfS };
}

export async function fetchBinance(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  const [latest, info] = await Promise.all([
    getJson(f, `${BASE}/fapi/v1/premiumIndex?symbol=${SYMBOL}`),
    getJson(f, `${BASE}/fapi/v1/fundingInfo`),
  ]);
  return parseBinance(latest, info, nowS);
}
