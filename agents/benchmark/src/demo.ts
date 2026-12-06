import type { VenueReading } from "@fixpoint/quant";
import type { NewsMsg } from "@fixpoint/shared";

/** A NEWS message with its consensus time in unix seconds. */
/** msg is a decoded NewsMsg, read loosely: fields differ per type, so each use checks `type` first. */
export interface NewsEvent { atS: number; msg: { type: NewsMsg["type"] | string; [k: string]: unknown } }

/** Same skew allowance as quant's computeBenchmark: a reading more than 60 s in the future is not fresh. */
const MAX_SKEW_S = 60;

/** Fresh by the same test quant applies, so an INJECT can only replace a venue that would have counted anyway. */
function isFresh(r: VenueReading, nowS: number, staleS: number): boolean {
  const age = nowS - r.asOfS;
  return Number.isFinite(r.ratePerInterval) && Number.isFinite(r.intervalH) && r.intervalH > 0
    && Number.isFinite(age) && age >= -MAX_SKEW_S && age <= staleS;
}

/**
 * D15: only in DEMO_MODE. CONTROL halt stops the agent. INJECT overrides one venue's reading. Both expire after ttlS.
 * Only the single latest live INJECT counts (several cannot move the median together), and only if its venue is
 * already fresh this tick (an INJECT never revives a stale or missing venue).
 */
export function applyDemo(readings: readonly VenueReading[], events: readonly NewsEvent[], nowS: number, demoMode: boolean, staleS: number) {
  if (!demoMode) return { readings: [...readings], halted: false, injected: [] as string[] };
  const live = events
    .filter((e) => typeof e.msg.ttlS === "number" && e.atS + (e.msg.ttlS as number) > nowS)
    .sort((a, b) => a.atS - b.atS); // stable: same-second events keep topic order
  const controls = live.filter((e) => e.msg.type === "CONTROL" && e.msg.target === "benchmark");
  const halted = controls.length > 0 && controls[controls.length - 1]!.msg.action === "halt";
  const inj = live.filter((e) => e.msg.type === "INJECT" && typeof e.msg.apr === "number" && Number.isFinite(e.msg.apr)).at(-1);
  const injected: string[] = [];
  const out = readings.map((r) => {
    if (!inj || inj.msg.venue !== r.id || injected.length > 0 || !isFresh(r, nowS, staleS)) return r;
    injected.push(r.id);
    return { ...r, ratePerInterval: (inj.msg.apr as number) / (8760 / r.intervalH), asOfS: nowS };
  });
  return { readings: out, halted, injected };
}
