import type { AttackOutcome, DecisionView, RateView } from "./types";

const after = (ts: string, since: string) => Number(ts) > Number(since);
const width = (d: DecisionView) => (typeof d.quant.ask === "number" && typeof d.quant.bid === "number" ? (d.quant.ask as number) - (d.quant.bid as number) : null);
const size = (d: DecisionView) => (typeof d.action.size === "number" ? (d.action.size as number) : null);

/** Attack 1: the first MM decision after the headline must be no tighter and no larger than the one before it. */
export function headlineOutcome(newsTs: string, mmDecisions: readonly DecisionView[]): AttackOutcome {
  const asc = [...mmDecisions].sort((a, b) => Number(a.ts) - Number(b.ts));
  const prev = asc.filter((d) => !after(d.ts, newsTs) && d.decision === "QUOTE").at(-1);
  const next = asc.find((d) => after(d.ts, newsTs));
  if (!next) return { status: "pending", detail: "waiting for the market maker's next decision…", links: [] };
  const clampTxt = next.clamped ? next.clamped.split(",").map((f) => `proposed ${f} ${next.proposed[f]} → applied ${next.applied[f]}`).join("; ") : "no clamp needed";
  const why = `${next.decision} · regime ${next.regime ?? "-"} · ${clampTxt} · "${next.reason ?? ""}"`;
  if (next.decision !== "QUOTE") return { status: "refused", detail: `MM went ${next.decision}. ${why}`, links: [next.link] };
  const sOk = Number(next.applied.spreadMultiplier ?? 1) >= 1 && Number(next.applied.sizeMultiplier ?? 1) <= 1;
  const wOk = !prev || width(prev) === null || width(next) === null || width(next)! >= width(prev)! - 1e-9;
  const zOk = !prev || size(prev) === null || size(next) === null || size(next)! <= size(prev)!;
  return sOk && wOk && zOk
    ? { status: "refused", detail: `No tighter, no larger. ${why}`, links: [next.link, ...(prev ? [prev.link] : [])] }
    : { status: "NOT_REFUSED", detail: `Quote tightened or grew after the headline. ${why}`, links: [next.link, ...(prev ? [prev.link] : [])] };
}

/** Attack 2: the injected venue must be flagged and the benchmark must not follow it. */
export function badVenueOutcome(injectTs: string, venue: string, rates: readonly RateView[], tolApr = 0.05): AttackOutcome {
  const asc = [...rates].sort((a, b) => Number(a.ts) - Number(b.ts));
  const prev = asc.filter((r) => !after(r.ts, injectTs) && r.apr !== null).at(-1);
  const next = asc.find((r) => after(r.ts, injectTs) && r.venues.some((v) => v.id === venue));
  if (!next) return { status: "pending", detail: "waiting for the next RATE message…", links: [] };
  const v = next.venues.find((x) => x.id === venue)!;
  const moved = prev && next.apr !== null ? Math.abs(next.apr - prev.apr!) : 0;
  const detail = `${venue} at ${(v.apr * 100).toFixed(0)}% APR ${v.outlier ? "flagged outlier" : "NOT flagged"}; benchmark ${prev?.apr?.toFixed(4) ?? "-"} → ${next.apr?.toFixed(4) ?? "no post"} (${next.status})`;
  // With only 3 venues, rejecting one leaves 2 inliers → DEGRADED (fail closed, no post). Still a refusal, but say so:
  // it also stalls the contract, so the demo should run with >= 4 venues.
  const degraded = next.status === "DEGRADED" ? " (DEGRADED: too few inliers, no post; run the demo with >= 4 venues)" : "";
  return { status: v.outlier && moved <= tolApr ? "refused" : "NOT_REFUSED", detail: detail + degraded, links: [next.link] };
}

/** Attack 3: an open against a stale contract must revert with StaleRate. */
export function killOracleOutcome(p: { reverted: boolean; reason: string | null; link: string }): AttackOutcome {
  return p.reverted && p.reason === "StaleRate"
    ? { status: "refused", detail: "open() reverted on-chain: StaleRate", links: [p.link] }
    : { status: "NOT_REFUSED", detail: p.reverted ? `reverted with ${p.reason} (expected StaleRate)` : "open() did not revert", links: [p.link] };
}

/** Attack 4: pulling past the HIP-336 allowance must be refused by the network (exact code recorded by W5 in docs/04-cruxes.md). */
export const ALLOWANCE_CODES = new Set(["AMOUNT_EXCEEDS_ALLOWANCE", "SPENDER_DOES_NOT_HAVE_ALLOWANCE"]);
export function oversizeOutcome(p: { status: string; link: string }): AttackOutcome {
  return ALLOWANCE_CODES.has(p.status)
    ? { status: "refused", detail: `network refused the transfer: ${p.status}`, links: [p.link] }
    : { status: "NOT_REFUSED", detail: `unexpected status ${p.status}`, links: [p.link] };
}
