import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

const BASE = "https://api.bybit.com";
/** Read at call time, so a symbol from .env.local (loaded in main) applies. */
const symbol = () => process.env.BYBIT_SYMBOL ?? "HBARUSDT";

export function parseBybit(tickers: any, instrument: any, nowS: number): VenueReading {
  const SYMBOL = symbol();
  const t = tickers?.result?.list?.[0];
  const rate = Number(t?.fundingRate);
  if (tickers?.retCode !== 0 || t?.symbol !== SYMBOL || !Number.isFinite(rate)) throw new Error(`bybit: bad payload retCode=${tickers?.retCode}`);
  const inst = instrument?.result?.list?.[0];
  const minutes = Number(inst?.fundingInterval);
  if (instrument?.retCode !== 0 || inst?.symbol !== SYMBOL || !(Number.isFinite(minutes) && minutes > 0)) {
    throw new Error(`bybit: bad instruments-info retCode=${instrument?.retCode}`);
  }
  const asOfS = Number(tickers.time) > 0 ? Math.floor(Number(tickers.time) / 1000) : nowS; // ms → s
  return { id: "bybit", ratePerInterval: rate, intervalH: minutes / 60, asOfS };
}

export async function fetchBybit(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  const [tickers, instrument] = await Promise.all([
    getJson(f, `${BASE}/v5/market/tickers?category=linear&symbol=${symbol()}`),
    getJson(f, `${BASE}/v5/market/instruments-info?category=linear&symbol=${symbol()}`),
  ]);
  return parseBybit(tickers, instrument, nowS);
}
