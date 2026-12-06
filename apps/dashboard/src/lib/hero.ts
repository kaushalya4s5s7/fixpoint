import type { FeedView } from "./types";

/** Where the landing hero's flat "fixed" line comes from, in order of preference. */
export type FixedSource = "quotes" | "quote" | "hedge" | "theo";
export interface FixedLine { apr: number; source: FixedSource }

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * The desk's current fixed rate, for display only (no money logic).
 * 1. Mid of the latest RECEIVER and latest PAYER quote (feed.quotes is newest first).
 * 2. If only one side is quoted, that quote.
 * 3. Otherwise the hedger's last fixed rate K, then the market maker's theo.
 * Returns null when the feed carries none of these.
 */
export function fixedLine(feed: Pick<FeedView, "quotes" | "hedger" | "mm">): FixedLine | null {
  const rec = feed.quotes.find((q) => q.side === "RECEIVER" && finite(q.apr));
  const pay = feed.quotes.find((q) => q.side === "PAYER" && finite(q.apr));
  if (rec && pay) return { apr: (rec.apr + pay.apr) / 2, source: "quotes" };
  if (rec || pay) return { apr: (rec ?? pay)!.apr, source: "quote" };
  const k = feed.hedger?.quant?.K;
  if (finite(k)) return { apr: k, source: "hedge" };
  const theo = feed.mm?.quant?.theo;
  if (finite(theo)) return { apr: theo, source: "theo" };
  return null;
}

export const FIXED_SOURCE_LABEL: Record<FixedSource, string> = {
  quotes: "mid of the latest signed quotes",
  quote: "latest signed quote",
  hedge: "fixed rate on the hedger's last trade",
  theo: "market maker's fair value",
};

export interface ChartGeometry {
  /** SVG path for the floating series, or "" with fewer than 2 points. */
  floating: string;
  /** y pixel of the fixed line, or null. */
  fixedY: number | null;
  /** y pixel of the 0% axis, or null when 0 is outside the domain. */
  zeroY: number | null;
  /** Domain in APR decimals, padded. */
  min: number; max: number;
  /** Gridline ticks (APR decimals) with their y pixel. */
  ticks: { apr: number; y: number }[];
  /** Pixel position of the last floating point (for its end label). */
  last: { x: number; y: number } | null;
}

/** Pure layout for the hero chart: maps APR decimals onto a w×h box with the given padding. */
export function chartGeometry(
  series: number[], fixed: number | null, w: number, h: number,
  pad = { top: 16, right: 16, bottom: 16, left: 48 },
): ChartGeometry {
  const vals = [...series, ...(fixed === null ? [] : [fixed])].filter(finite);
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
  const step = niceStep((max - min) / 4);
  const ticks: { apr: number; y: number }[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + 1e-12; t += step) ticks.push({ apr: Math.round(t * 1e9) / 1e9, y: r(y(t)) });
  return {
    floating,
    fixedY: fixed !== null && finite(fixed) ? r(y(fixed)) : null,
    zeroY: min <= 0 && max >= 0 ? r(y(0)) : null,
    min, max, ticks,
    last: pts.length ? { x: pts[pts.length - 1]![0], y: pts[pts.length - 1]![1] } : null,
  };
}

/** 1, 2 or 5 × 10^k at or above `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 0.01;
  const k = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / k;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * k;
}
