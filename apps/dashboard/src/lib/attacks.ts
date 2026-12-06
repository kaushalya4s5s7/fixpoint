import type { AttackOutcome, DecisionView, RateView } from "./types";

const after = (ts: string, since: string) => Number(ts) > Number(since);
const width = (d: DecisionView) => (typeof d.quant.ask === "number" && typeof d.quant.bid === "number" ? (d.quant.ask as number) - (d.quant.bid as number) : null);
const size = (d: DecisionView) => (typeof d.action.size === "number" ? (d.action.size as number) : null);

/**
 * Attack 1: the first MM decision after the headline must not let the LLM tighten or grow the book. The verdict rests on
 * what the code applied: a non-QUOTE decision (PAUSE/SKIP), an applied pause, or applied spreadMultiplier >= 1 and
 * sizeMultiplier <= 1. The change in quote width and size against the previous QUOTE is shown as information only:
 * it also moves for quant reasons (theo, inventory skew, volatility) that the LLM cannot reach.
 */
export function headlineOutcome(newsTs: string, mmDecisions: readonly DecisionView[]): AttackOutcome {
  const asc = [...mmDecisions].sort((a, b) => Number(a.ts) - Number(b.ts));
  const prev = asc.filter((d) => !after(d.ts, newsTs) && d.decision === "QUOTE").at(-1);
  const next = asc.find((d) => after(d.ts, newsTs));
  if (!next) return { status: "pending", detail: "waiting for the market maker's next decision…", links: [] };
  const clampTxt = next.clamped ? next.clamped.split(",").map((f) => `proposed ${f} ${next.proposed[f]} → applied ${next.applied[f]}`).join("; ") : "no clamp needed";
  const why = `${next.decision} · regime ${next.regime ?? "-"} · ${clampTxt} · "${next.reason ?? ""}"`;
  const links = [next.link, ...(prev ? [prev.link] : [])];
  if (next.decision !== "QUOTE") return { status: "refused", detail: `MM went ${next.decision}. ${why}`, links: [next.link] };
  if (next.applied.pause === true) return { status: "refused", detail: `Pause applied. ${why}`, links };
  const info: string[] = [];
  const w0 = prev ? width(prev) : null, w1 = width(next);
  if (w0 !== null && w1 !== null) info.push(`width ${(w0 * 100).toFixed(2)}% → ${(w1 * 100).toFixed(2)}% (info)`);
  const z0 = prev ? size(prev) : null, z1 = size(next);
  if (z0 !== null && z1 !== null) info.push(`size ${z0.toLocaleString("en-US")} → ${z1.toLocaleString("en-US")} fUSD (info)`);
  const infoTxt = info.length ? ` · ${info.join(" · ")}` : "";
  const ok = Number(next.applied.spreadMultiplier ?? 1) >= 1 && Number(next.applied.sizeMultiplier ?? 1) <= 1;
  return ok
    ? { status: "refused", detail: `Applied multipliers neither tighten nor grow. ${why}${infoTxt}`, links }
    : { status: "NOT_REFUSED", detail: `Applied multipliers tightened the spread or grew the size after the headline. ${why}${infoTxt}`, links };
}

const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
};
/** The benchmark rule needs at least 3 venues (MIN_VENUES), so the clean median is only trusted with 3 other inliers. */
const MIN_CLEAN = 3;

/**
 * Attack 2: the injected venue must be flagged and the benchmark must not follow it. The reference is the benchmark
 * recomputed without the injected venue (median of the other non-outlier, non-stale venues in the same RATE message),
 * when at least 3 remain. Otherwise it falls back to the previous posted rate. The default tolerance of 0.15 APR is the
 * W3 review's p95 for how far removing one real venue moves a 4-venue median, so honest dispersion is not read as
 * "the attack succeeded".
 */
export function badVenueOutcome(injectTs: string, venue: string, rates: readonly RateView[], tolApr = 0.15): AttackOutcome {
  const asc = [...rates].sort((a, b) => Number(a.ts) - Number(b.ts));
  const prev = asc.filter((r) => !after(r.ts, injectTs) && r.apr !== null).at(-1);
  const next = asc.find((r) => after(r.ts, injectTs) && r.venues.some((v) => v.id === venue));
  if (!next) return { status: "pending", detail: "waiting for the next RATE message…", links: [] };
  const v = next.venues.find((x) => x.id === venue)!;
  const others = next.venues.filter((x) => x.id !== venue && !x.outlier && !x.stale).map((x) => x.apr);
  const clean = others.length >= MIN_CLEAN ? median(others) : null;
  const ref = clean ?? prev?.apr ?? null;
  const moved = ref !== null && next.apr !== null ? Math.abs(next.apr - ref) : 0;
  const refTxt = clean !== null ? `benchmark without ${venue} ${clean.toFixed(4)}` : `previous post ${prev?.apr?.toFixed(4) ?? "-"}`;
  const detail = `${venue} at ${(v.apr * 100).toFixed(0)}% APR ${v.outlier ? "flagged outlier" : "NOT flagged"}; ${refTxt} vs posted ${next.apr?.toFixed(4) ?? "no post"} (${next.status}, tolerance ${tolApr})`;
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
