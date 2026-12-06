import { sortedAsc } from "./stats";
import type { BenchmarkInput, BenchmarkResult, VenueView } from "./types";

const HOURS_PER_YEAR = 8760;
/** A reading timestamped more than this far in the future is stale (e.g. milliseconds passed as seconds). */
const MAX_SKEW_S = 60;

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new Error("median of empty array");
  const s = sortedAsc(xs);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * The deterministic oracle rule (spec §5.4, D7): normalise → drop stale → median → MAD outlier reject → re-median →
 * jump guard (two consecutive consistent readings). Fewer than minVenues at any step → DEGRADED, no post (fail closed).
 */
export function computeBenchmark(input: BenchmarkInput): BenchmarkResult {
  const { readings, nowS, lastPosted, pendingJump, params: p } = input;
  const venues: VenueView[] = readings.map((r) => {
    // Fail closed: any non-finite input makes the venue stale (a NaN age would otherwise compare as "fresh").
    // Reported fields stay finite so the RATE message passes the shared schema.
    const rawAge = nowS - r.asOfS;
    const intervalOk = Number.isFinite(r.intervalH) && r.intervalH > 0;
    const aprRaw = intervalOk ? r.ratePerInterval * (HOURS_PER_YEAR / r.intervalH) : Number.NaN;
    const valid = Number.isFinite(r.ratePerInterval) && intervalOk && Number.isFinite(aprRaw) && Number.isFinite(rawAge) && rawAge >= -MAX_SKEW_S;
    const ageS = Number.isFinite(rawAge) ? Math.max(0, rawAge) : 0;
    return { id: r.id, apr: valid ? aprRaw : 0, intervalH: intervalOk ? r.intervalH : 1, ageS, outlier: false, stale: !valid || ageS > p.venueStaleSeconds };
  });
  const degraded = (): BenchmarkResult => ({ status: "DEGRADED", aprBenchmark: null, venues, post: false, pendingJump: null });

  const fresh = venues.filter((x) => !x.stale);
  if (fresh.length < p.minVenues) return degraded();
  const med = median(fresh.map((x) => x.apr));
  const mad = median(fresh.map((x) => Math.abs(x.apr - med)));
  const threshold = p.outlierMad * Math.max(mad, p.madFloorApr);
  for (const x of fresh) x.outlier = Math.abs(x.apr - med) > threshold;
  const inliers = fresh.filter((x) => !x.outlier);
  if (inliers.length < p.minVenues) return degraded();
  const bench = median(inliers.map((x) => x.apr));

  if (lastPosted !== null && Math.abs(bench - lastPosted) > p.maxJumpApr) {
    if (pendingJump !== null && Math.abs(bench - pendingJump) <= p.jumpConfirmTolApr) {
      return { status: "JUMP_CONFIRMED", aprBenchmark: bench, venues, post: true, pendingJump: null };
    }
    return { status: "JUMP_PENDING", aprBenchmark: bench, venues, post: false, pendingJump: bench };
  }
  return { status: "OK", aprBenchmark: bench, venues, post: true, pendingJump: null };
}
