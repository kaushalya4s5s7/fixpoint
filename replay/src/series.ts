import { computeBenchmark, type BenchmarkParams, type VenueReading } from "@fixpoint/quant";
import type { GridPoint, VenueSeries } from "./types";

const r9 = (x: number) => Math.round(x * 1e9) / 1e9; // same rounding as the live benchmark (W3 decide)

export function readingAt(v: VenueSeries, t: number, windowS: number): VenueReading | null {
  let sum = 0, n = 0, last = -1;
  for (let k = 0; k < v.rows.length; k++) {
    const r = v.rows[k]!;
    if (r.ts > t) break;
    if (r.ts > t - windowS) { sum += r.rate; n++; last = k; }
  }
  if (n === 0) return null;
  const lr = v.rows[last]!;
  return { id: v.id, ratePerInterval: sum / n, intervalH: lr.intervalH, asOfS: lr.ts };
}

/** The live benchmark rule (D14), run over a grid. `apr` is non-null only where the live agent would have posted. */
export function buildBenchmarkSeries(venues: readonly VenueSeries[], grid: readonly number[], params: BenchmarkParams, windowS = 28_800): GridPoint[] {
  let lastPosted: number | null = null;
  let pendingJump: number | null = null;
  return grid.map((ts, i) => {
    const readings = venues.map((v) => readingAt(v, ts, windowS)).filter((x): x is VenueReading => x !== null);
    const r = computeBenchmark({ readings, nowS: ts, lastPosted, pendingJump, params });
    const apr = r.post && r.aprBenchmark !== null ? r9(r.aprBenchmark) : null;
    if (apr !== null) lastPosted = apr;
    pendingJump = r.pendingJump;
    return { i, ts, apr, status: r.status, venues: r.venues };
  });
}

export function makeGrid(startS: number, endS: number, step: number): number[] {
  const out: number[] = [];
  for (let t = Math.ceil(startS / step) * step; t <= endS; t += step) out.push(t);
  return out;
}
