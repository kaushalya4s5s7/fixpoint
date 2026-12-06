"use client";
import { liveQuotes } from "@/lib/hero";
import { pct } from "../format";
import { useLandingFeed } from "./FeedContext";

/**
 * The product in one figure, drawn in isometric 3D: each slate slab is one period's floating funding rate, and the
 * cobalt plane cutting through them is the fixed rate. What settles each period is the gap between a slab's top and
 * the plane. Live data when the feed has it; otherwise the first ten benchmark posts and swap #1's fixed rate, both
 * recorded on testnet on 6 Dec 2026 (docs/07-proof-walkthrough.md §2 and §5).
 */

const RECORDED = [0.0557, 0.0514, 0.0463, 0.0445, 0.0286, 0.0295, 0.0293, 0.0236, 0.0229, 0.0235];
const RECORDED_K = -0.0178;
const MAX_BARS = 12;

const C30 = Math.cos(Math.PI / 6), S30 = 0.5;
const U = 40;          // px per unit along the floor
const W = 0.4;        // slab thickness along the period axis
const D = 1.25;        // slab depth
const MAX_H = 170;     // px for the largest absolute rate

type Pt = [number, number];
const pts = (p: Pt[]) => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

export function SwapPrism() {
  const { feed, nowMs } = useLandingFeed();
  const liveSeries = feed && !feed.mock ? feed.rateHistory.map((r) => r.apr).filter(Number.isFinite).slice(-MAX_BARS) : [];
  const q = feed && nowMs ? liveQuotes(feed, nowMs) : null;
  const liveK = q?.receive?.apr ?? q?.pay?.apr ?? null;
  const live = liveSeries.length >= 4 && liveK !== null;
  const series = live ? liveSeries : RECORDED;
  const K = live ? liveK! : RECORDED_K;

  const maxAbs = Math.max(...series.map(Math.abs), Math.abs(K), 0.01);
  const hs = MAX_H / maxAbs;
  const P = (a: number, d: number, h: number): Pt => [(a - d) * C30 * U, (a + d) * S30 * U - h * hs];

  const n = series.length;
  const a0 = -0.5, a1 = n - 1 + W + 0.5, d0 = -0.35, d1 = D + 0.35;
  const plane = (h: number): Pt[] => [P(a0, d0, h), P(a1, d0, h), P(a1, d1, h), P(a0, d1, h)];

  /** Visible faces of one slab segment from h = lo to h = hi: left (+d), right (+a), top. */
  function slab(i: number, lo: number, hi: number, key: string, tone: "slate" | "deep") {
    if (hi - lo < 1e-9) return null;
    const s = i, e = i + W;
    const left: Pt[] = [P(s, D, lo), P(e, D, lo), P(e, D, hi), P(s, D, hi)];
    const right: Pt[] = [P(e, 0, lo), P(e, D, lo), P(e, D, hi), P(e, 0, hi)];
    const top: Pt[] = [P(s, 0, hi), P(e, 0, hi), P(e, D, hi), P(s, D, hi)];
    const f = tone === "slate" ? ["#c3cad6", "#94a0b2", "#e6e9ef"] : ["#aab3c2", "#7f8ba0", "#d3d8e1"];
    return (
      <g key={key}>
        <polygon points={pts(left)} fill={f[0]} stroke="#7a8699" strokeWidth={0.6} />
        <polygon points={pts(right)} fill={f[1]} stroke="#6b778b" strokeWidth={0.6} />
        <polygon points={pts(top)} fill={f[2]} stroke="#7a8699" strokeWidth={0.6} />
      </g>
    );
  }

  // Split every slab at the fixed plane: the part under the plane is drawn first, the plane, then the part above it.
  const under = series.map((v, i) => {
    const lo = Math.min(0, v), hi = Math.max(0, v);
    return slab(i, lo, Math.min(hi, K), `u${i}`, "deep");
  });
  const over = series.map((v, i) => {
    const lo = Math.min(0, v), hi = Math.max(0, v);
    return slab(i, Math.max(lo, K), hi, `o${i}`, "slate");
  });

  const floor = plane(0);
  const fixed = plane(K);
  // Floor ruling: one line per period boundary, along the depth axis, plus the depth edges. The desk's ledger lines.
  const rules: [Pt, Pt][] = [];
  for (let i = 0; i <= n; i++) rules.push([P(i - (1 - W) / 2, d0, 0), P(i - (1 - W) / 2, d1, 0)]);

  const last = series[n - 1]!;
  const up = last >= 0;
  const lastEnd = P(n - 1 + W, 0, last);
  const kAnchor = P(a1, d0, K);
  const zero = P(a0, d1, 0);
  const all = [...floor, ...fixed, ...series.flatMap((v, i) => [P(i, D, v), P(i + W, 0, v), P(i, D, 0)])];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const pad = 24, labelW = 250;
  const minX = Math.min(...xs) - pad - 40, maxX = Math.max(...xs) + labelW, minY = Math.min(...ys) - 70, maxY = Math.max(...ys) + 70;
  const fy = up ? minY + 30 : maxY - 40;   // floating label sits above when the rate is positive, below when negative
  const FS = 19;
  const desc = `${n} periods of HBAR funding as slabs, from ${pct(Math.min(...series))} to ${pct(Math.max(...series))}, cut by a fixed-rate plane at ${pct(K)}.`;

  return (
    <figure className="min-w-0">
      <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="h-auto w-full" role="img" aria-label={desc}>
        <defs>
          <pattern id="floor-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#d5dae2" strokeWidth="1" />
          </pattern>
        </defs>
        <polygon points={pts(floor)} fill="url(#floor-hatch)" stroke="#b9c1cd" strokeWidth={1} />
        {rules.map(([p, r], i) => <line key={i} x1={p[0]} y1={p[1]} x2={r[0]} y2={r[1]} stroke="#cdd3dc" strokeWidth={0.8} />)}
        {under}
        <g className="plane-in">
          <polygon points={pts(fixed)} fill="var(--color-primary)" fillOpacity={0.13} stroke="var(--color-primary)" strokeWidth={1.6} />
          <line x1={fixed[0]![0]} y1={fixed[0]![1]} x2={fixed[1]![0]} y2={fixed[1]![1]} stroke="var(--color-primary)" strokeWidth={3} />
        </g>
        {over}

        <text x={zero[0] - 10} y={zero[1]} dy="0.32em" textAnchor="end" fontSize={FS - 3} className="num" fill="var(--color-faint)">0%</text>
        {/* Leader: the fixed plane. */}
        <line x1={kAnchor[0]} y1={kAnchor[1]} x2={kAnchor[0] + 30} y2={kAnchor[1]} stroke="var(--color-primary)" strokeWidth={1.2} />
        <text x={kAnchor[0] + 38} y={kAnchor[1] - 5} fontSize={FS} fill="var(--color-text)" fontWeight={500}>Fixed: you lock this</text>
        <text x={kAnchor[0] + 38} y={kAnchor[1] + 18} fontSize={FS - 1} className="num" fill="var(--color-primary)">{pct(K)} APR</text>
        {/* Leader: the latest floating period. */}
        <polyline points={pts([lastEnd, [lastEnd[0] + 30, fy], [lastEnd[0] + 52, fy]])} fill="none" stroke="var(--color-series-1)" strokeWidth={1.2} />
        <text x={lastEnd[0] + 60} y={fy - 5} fontSize={FS} fill="var(--color-text)" fontWeight={500}>Floating: this period</text>
        <text x={lastEnd[0] + 60} y={fy + 18} fontSize={FS - 1} className="num" fill="var(--color-series-1)">{pct(last)} APR</text>
      </svg>
      <figcaption className="mt-2 text-xs leading-relaxed text-muted">
        {live
          ? <>Live: the last {n} benchmark periods on testnet, and the desk&apos;s current signed quote as the fixed plane.</>
          : <>Recorded on testnet, 6 Dec 2026: the first {n} benchmark posts, and swap #1&apos;s fixed rate as the plane.</>}
        {" "}Each period, the gap between a slab and the plane is what settles.
      </figcaption>
    </figure>
  );
}
