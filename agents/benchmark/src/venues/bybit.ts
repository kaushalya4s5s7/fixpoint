import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

const BASE = "https://api.bybit.com";
const SYMBOL = process.env.BYBIT_SYMBOL ?? "HBARUSDT";

export function parseBybit(tickers: any, instrument: any, nowS: number): VenueReading {
  const t = tickers?.result?.list?.[0];
  const rate = Number(t?.fundingRate);
  if (tickers?.retCode !== 0 || t?.symbol !== SYMBOL || !Number.isFinite(rate)) throw new Error(`bybit: bad payload retCode=${tickers?.retCode}`);
  const minutes = Number(instrument?.result?.list?.[0]?.fundingInterval ?? 480);
  const asOfS = Number(tickers.time) > 0 ? Math.floor(Number(tickers.time) / 1000) : nowS; // ms → s
  return { id: "bybit", ratePerInterval: rate, intervalH: minutes / 60, asOfS };
}

export async function fetchBybit(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  const [tickers, instrument] = await Promise.all([
    getJson(f, `${BASE}/v5/market/tickers?category=linear&symbol=${SYMBOL}`),
    getJson(f, `${BASE}/v5/market/instruments-info?category=linear&symbol=${SYMBOL}`),
  ]);
  return parseBybit(tickers, instrument, nowS);
}
