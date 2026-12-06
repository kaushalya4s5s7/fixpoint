import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

/** Read at call time, so an instrument from .env.local (loaded in main) applies. */
const inst = () => process.env.OKX_INST ?? "HBAR-USDT-SWAP";

export function parseOkx(body: any, nowS: number): VenueReading {
  const d = body?.data?.[0];
  const rate = Number(d?.fundingRate);
  if (body?.code !== "0" || d?.instId !== inst() || !Number.isFinite(rate)) throw new Error(`okx: bad payload code=${body?.code}`);
  const intervalH = Math.round((Number(d.nextFundingTime) - Number(d.fundingTime)) / 3_600_000) || 8;
  const asOfS = Number(d.ts) > 0 ? Math.floor(Number(d.ts) / 1000) : nowS; // ms → s
  return { id: "okx", ratePerInterval: rate, intervalH, asOfS };
}

export async function fetchOkx(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  return parseOkx(await getJson(f, `https://www.okx.com/api/v5/public/funding-rate?instId=${inst()}`), nowS);
}
