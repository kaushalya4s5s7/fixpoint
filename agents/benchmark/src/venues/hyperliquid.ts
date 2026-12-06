import type { VenueReading } from "@fixpoint/quant";
import { getJson, timedFetch, type Fetch } from "./http";

const COIN = process.env.HYPERLIQUID_COIN ?? "HBAR";

export function parseHyperliquid(body: any, nowS: number): VenueReading {
  const [meta, ctxs] = Array.isArray(body) ? body : [];
  const i = meta?.universe?.findIndex((u: any) => u.name === COIN) ?? -1;
  const rate = Number(ctxs?.[i]?.funding);
  if (i < 0 || !Number.isFinite(rate)) throw new Error(`hyperliquid: ${COIN} not found`);
  return { id: "hyperliquid", ratePerInterval: rate, intervalH: 1, asOfS: nowS }; // no venue timestamp: fetch time
}

export async function fetchHyperliquid(nowS: number, f: Fetch = timedFetch()): Promise<VenueReading> {
  const body = await getJson(f, "https://api.hyperliquid.xyz/info", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }),
  });
  return parseHyperliquid(body, nowS);
}
