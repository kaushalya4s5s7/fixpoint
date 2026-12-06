import type { FeedView, QuoteView } from "./types";

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export interface LiveQuotes {
  /** Newest unexpired RECEIVER quote: the customer receives this fixed rate. */
  receive: QuoteView | null;
  /** Newest unexpired PAYER quote: the customer pays this fixed rate. */
  pay: QuoteView | null;
  /** True only when at least one quote is live AND the on-chain rate is fresh, i.e. an open() could succeed now. */
  lockable: boolean;
}

/**
 * The desk's live fixed rates, for display only (no money logic). Only quotes whose expiry (unix seconds) is still
 * in the future count; there is no fallback to a hedge K or a fair value, because those cannot be traded.
 */
export function liveQuotes(feed: Pick<FeedView, "quotes" | "chain">, nowMs: number): LiveQuotes {
  const live = (q: QuoteView) => finite(q.apr) && q.expiry * 1000 > nowMs;
  const receive = feed.quotes.find((q) => q.side === "RECEIVER" && live(q)) ?? null; // feed.quotes is newest first
  const pay = feed.quotes.find((q) => q.side === "PAYER" && live(q)) ?? null;
  return { receive, pay, lockable: (receive !== null || pay !== null) && feed.chain?.fresh === true };
}

export interface Extreme { apr: number; atS: number }
export interface ProblemRanges {
  /** Non-outlier venue readings in the latest RATE message. */
  venues: { min: number; max: number; atS: number } | null;
  /** Benchmark history: the extremes in time order (first, then second), and the window it covers. */
  bench: { first: Extreme; second: Extreme; fromS: number; toS: number; periods: number } | null;
}

/** Frozen text for when the feed is down. From the live testnet record. */
export const PROBLEM_FALLBACK = "6 Dec 2026, 08:37–13:39 UTC: venues −19.6% to +11.0%; benchmark +5.6% to −9.9%";

/**
 * Ranges for the "problem" section, read from the feed. Period start times come from the period number times the
 * period length, which is inferred from the latest RATE message (its consensus time / its period), default 300 s.
 */
export function problemRanges(feed: Pick<FeedView, "rate" | "rateHistory"> | null): ProblemRanges {
  if (!feed) return { venues: null, bench: null };
  const rate = feed.rate;
  const tsS = rate ? Number(rate.ts) : NaN;
  const usable = rate?.venues.filter((v) => !v.outlier && finite(v.apr)) ?? [];
  const venues = usable.length
    ? { min: Math.min(...usable.map((v) => v.apr)), max: Math.max(...usable.map((v) => v.apr)), atS: tsS }
    : null;

  const h = feed.rateHistory.filter((r) => finite(r.apr));
  let bench: ProblemRanges["bench"] = null;
  if (h.length >= 2) {
    const periodS = rate && rate.period > 0 && Number.isFinite(tsS) ? Math.round(tsS / rate.period) : 300;
    let lo = h[0]!, hi = h[0]!;
    for (const r of h) { if (r.apr < lo.apr) lo = r; if (r.apr > hi.apr) hi = r; }
    const ex = (r: { period: number; apr: number }): Extreme => ({ apr: r.apr, atS: r.period * periodS });
    const [first, second] = hi.period <= lo.period ? [ex(hi), ex(lo)] : [ex(lo), ex(hi)];
    bench = { first, second, fromS: h[0]!.period * periodS, toS: h[h.length - 1]!.period * periodS, periods: h.length };
  }
  return { venues, bench };
}

export interface ChartGeometry {
  /** SVG path for the floating series, or "" with fewer than 2 points. */
  floating: string;
  /** y pixel of each horizontal level, in the order given (null for a non-finite level). */
  levelYs: (number | null)[];
  /** Domain in APR decimals, padded. */
  min: number; max: number;
  /** Gridline ticks (APR decimals) with their y pixel. */
  ticks: { apr: number; y: number }[];
  /** Pixel position of the last floating point (for its end label). */
  last: { x: number; y: number } | null;
}

/** Pure layout for the hero chart: maps APR decimals onto a w×h box with the given padding. */
export function chartGeometry(
  series: number[], levels: (number | null)[], w: number, h: number,
  pad = { top: 16, right: 16, bottom: 16, left: 48 },
): ChartGeometry {
  const vals = [...series, ...levels].filter(finite);
  let min = vals.length ? Math.min(...vals) : -0.1;
  let max = vals.length ? Math.max(...vals) : 0.1;
  if (max - min < 0.02) { const c = (max + min) / 2; min = c - 0.01; max = c + 0.01; }
  const span = max - min;
  min -= span * 0.12; max += span * 0.12;
  const iw = Math.max(1, w - pad.left - pad.right);
  const ih = Math.max(1, h - pad.top - pad.bottom);
  const y = (v: number) => pad.top + ((max - v) / (max - min)) * ih;
  const x = (i: number) => pad.left + (series.length <= 1 ? 0 : (i / (series.length - 1)) * iw);
  const r = (n: number) => Math.round(n * 10) / 10;
  const pts = series.map((v, i) => [r(x(i)), r(y(v))] as const);
  const floating = pts.length >= 2 ? pts.map(([px, py], i) => `${i ? "L" : "M"}${px} ${py}`).join(" ") : "";
  const step = niceStep((max - min) / 5);
  const ticks: { apr: number; y: number }[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + 1e-12; t += step) ticks.push({ apr: Math.round(t * 1e9) / 1e9, y: r(y(t)) });
  return {
    floating,
    levelYs: levels.map((l) => (finite(l) ? r(y(l)) : null)),
    min, max, ticks,
    last: pts.length ? { x: pts[pts.length - 1]![0], y: pts[pts.length - 1]![1] } : null,
  };
}

/**
 * Moves label centres apart so each pair is at least `gap` apart, keeping all inside [lo, hi] when they fit.
 * Returns the new centres in the input order.
 */
export function spreadLabels(ys: number[], gap: number, lo: number, hi: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 0; k < order.length; k++) {
    const min = k === 0 ? lo : order[k - 1]!.y + gap;
    order[k]!.y = Math.max(order[k]!.y, min);
  }
  for (let k = order.length - 1; k >= 0; k--) {
    const max = k === order.length - 1 ? hi : order[k + 1]!.y - gap;
    order[k]!.y = Math.min(order[k]!.y, max);
  }
  const out = new Array<number>(ys.length);
  for (const o of order) out[o.i] = o.y;
  return out;
}

/** 1, 2 or 5 × 10^k at or above `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 0.01;
  const k = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / k;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * k;
}
