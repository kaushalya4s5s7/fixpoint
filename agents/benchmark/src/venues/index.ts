import type { VenueReading } from "@fixpoint/quant";
import { fetchBinance } from "./binance";
import { fetchBybit } from "./bybit";
import { DEFAULT_TIMEOUT_MS, timedFetch, withDeadline, type Fetch } from "./http";
import { fetchHyperliquid } from "./hyperliquid";
import { fetchOkx } from "./okx";

const REGISTRY: Record<string, (nowS: number, f: Fetch) => Promise<VenueReading>> = {
  binance: fetchBinance, bybit: fetchBybit, okx: fetchOkx, hyperliquid: fetchHyperliquid,
};

/**
 * Fetch every configured venue. Each request aborts after timeoutMs, and each venue call has a hard deadline just
 * above it. A failed venue is dropped and reported, never guessed.
 */
export async function fetchAll(
  ids: readonly string[], nowS: number, timeoutMs = DEFAULT_TIMEOUT_MS, baseFetch: Fetch = fetch,
): Promise<{ readings: VenueReading[]; errors: Record<string, string> }> {
  const errors: Record<string, string> = {};
  const f = timedFetch(timeoutMs, baseFetch);
  const settled = await Promise.allSettled(ids.map(async (id) => {
    const fn = REGISTRY[id];
    if (!fn) throw new Error(`unknown venue ${id}`);
    return withDeadline(fn(nowS, f), timeoutMs + 500, id);
  }));
  const readings: VenueReading[] = [];
  settled.forEach((s, i) => { if (s.status === "fulfilled") readings.push(s.value); else errors[ids[i]!] = String(s.reason).slice(0, 120); });
  return { readings, errors };
}
