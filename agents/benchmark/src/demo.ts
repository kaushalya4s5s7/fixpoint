import type { VenueReading } from "@fixpoint/quant";
import type { NewsMsg } from "@fixpoint/shared";

/** A NEWS message with its consensus time in unix seconds. */
/** msg is a decoded NewsMsg, read loosely: fields differ per type, so each use checks `type` first. */
export interface NewsEvent { atS: number; msg: { type: NewsMsg["type"] | string; [k: string]: unknown } }

/** D15: only in DEMO_MODE. INJECT overrides one venue's reading, CONTROL halt stops the agent. Both expire after ttlS. */
export function applyDemo(readings: readonly VenueReading[], events: readonly NewsEvent[], nowS: number, demoMode: boolean) {
  if (!demoMode) return { readings: [...readings], halted: false, injected: [] as string[] };
  const live = events
    .filter((e) => typeof e.msg.ttlS === "number" && e.atS + (e.msg.ttlS as number) > nowS)
    .sort((a, b) => a.atS - b.atS); // stable: same-second events keep topic order
  const controls = live.filter((e) => e.msg.type === "CONTROL" && e.msg.target === "benchmark");
  const halted = controls.length > 0 && controls[controls.length - 1]!.msg.action === "halt";
  const injected: string[] = [];
  const out = readings.map((r) => {
    const inj = [...live].reverse().find((e) => e.msg.type === "INJECT" && e.msg.venue === r.id && typeof e.msg.apr === "number");
    if (!inj) return r;
    injected.push(r.id);
    return { ...r, ratePerInterval: (inj.msg.apr as number) / (8760 / r.intervalH), asOfS: nowS };
  });
  return { readings: out, halted, injected };
}
