"use client";
import { useEffect, useRef, useState } from "react";
import { chartGeometry, FIXED_SOURCE_LABEL, fixedLine } from "@/lib/hero";
import { clock, pct } from "../format";
import { useLandingFeed } from "./FeedContext";

const WIDE = 640;           // at or above this width, labels sit in a right gutter beside the lines
const GUTTER = 220;
const LABEL_GAP = 40;       // minimum vertical distance between the two end labels

/** Pushes two label centres apart so their two-line blocks never overlap, keeping them inside [lo, hi]. */
function separate(a: number, b: number, lo: number, hi: number): [number, number] {
  if (Math.abs(a - b) >= LABEL_GAP) return [a, b];
  const mid = (a + b) / 2;
  const up = Math.max(lo, Math.min(hi - LABEL_GAP, mid - LABEL_GAP / 2));
  return a <= b ? [up, up + LABEL_GAP] : [up + LABEL_GAP, up];
}

/** The live benchmark funding rate (jagged, blue) against the desk's current fixed rate (flat, orange). Real data only. */
export function HeroChart() {
  const { feed, error } = useLandingFeed();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e!.contentRect;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series = feed?.rateHistory.map((r) => r.apr) ?? [];
  const fixed = feed ? fixedLine(feed) : null;
  const wide = (size?.w ?? 0) >= WIDE;
  const g = size && series.length >= 2
    ? chartGeometry(series, fixed?.apr ?? null, size.w, size.h, { top: 20, right: wide ? GUTTER : 12, bottom: 20, left: 52 })
    : null;
  const latest = series.length ? series[series.length - 1]! : null;
  const lo = Math.min(...series), hi = Math.max(...series);

  let note: string | null = null;
  if (!feed && error) note = "The live feed is unavailable right now, so there is no chart. We will not draw a made-up one.";
  else if (!feed) note = "Reading the benchmark rate from Hedera…";
  else if (series.length < 2) note = "No benchmark history posted yet.";

  const [fl, fx] = g && g.last && g.fixedY !== null
    ? separate(g.last.y, g.fixedY, 14, (size?.h ?? 0) - 14)
    : [g?.last?.y ?? 0, g?.fixedY ?? 0];

  return (
    <figure className="min-w-0">
      {feed?.mock && (
        <p role="note" className="mb-3 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          Mock mode: this chart shows generated fixtures, not the testnet rate.
        </p>
      )}
      {feed && feed.chain && !feed.chain.fresh && (
        <p role="note" className="mb-3 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          The on-chain rate is stale right now, so the desk is not opening swaps.
        </p>
      )}
      <div ref={box} className="relative h-[300px] w-full sm:h-[380px] lg:h-[440px]">
        {note && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted">{note}</p>}
        {g && size && (
          <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="absolute inset-0 overflow-visible"
            role="img"
            aria-label={`HBAR benchmark funding rate over the last ${series.length} periods, from ${pct(lo)} to ${pct(hi)}, now ${pct(latest)}.${fixed ? ` The desk's fixed rate is ${pct(fixed.apr)}.` : ""}`}>
            {g.ticks.map((t) => (
              <g key={t.apr}>
                <line x1={52} x2={size.w - (wide ? GUTTER : 12)} y1={t.y} y2={t.y}
                  stroke="var(--color-rule)" strokeWidth={t.apr === 0 ? 1.5 : 1} strokeDasharray={t.apr === 0 ? undefined : "2 4"} />
                <text x={44} y={t.y} dy="0.32em" textAnchor="end" className="num" fontSize={12} fill="var(--color-muted)">
                  {`${+(t.apr * 100).toFixed(1)}%`.replace("-", "\u2212")}
                </text>
              </g>
            ))}
            {g.fixedY !== null && (
              <line x1={52} x2={size.w - (wide ? GUTTER : 12)} y1={g.fixedY} y2={g.fixedY} stroke="var(--color-series-2)" strokeWidth={3} />
            )}
            <path d={g.floating} pathLength={1} fill="none" stroke="var(--color-series-1)" strokeWidth={2.25}
              strokeLinejoin="round" strokeLinecap="round" className="hero-draw" />
            {g.last && <circle cx={g.last.x} cy={g.last.y} r={4} fill="var(--color-series-1)" className="hero-dot" />}
            {wide && g.last && (
              <g>
                <text x={g.last.x + 14} y={fl - 4} fontSize={14} fill="var(--color-text)">Floating: what you earn today</text>
                <text x={g.last.x + 14} y={fl + 15} fontSize={13} className="num" fill="var(--color-series-1)">{pct(latest)} APR</text>
              </g>
            )}
            {wide && fixed && g.fixedY !== null && (
              <g>
                <text x={size.w - GUTTER + 14} y={fx - 4} fontSize={14} fill="var(--color-text)">Fixed: what you can lock</text>
                <text x={size.w - GUTTER + 14} y={fx + 15} fontSize={13} className="num" fill="var(--color-series-2)">{pct(fixed.apr)} APR</text>
              </g>
            )}
          </svg>
        )}
      </div>
      {g && !wide && (
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0.5 w-5 shrink-0 bg-series-1" />
            <span>Floating: what you earn today</span><span className="num ml-auto text-series-1">{pct(latest)}</span>
          </li>
          {fixed && (
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="h-1 w-5 shrink-0 bg-series-2" />
              <span>Fixed: what you can lock</span><span className="num ml-auto text-series-2">{pct(fixed.apr)}</span>
            </li>
          )}
        </ul>
      )}
      <figcaption className="mt-3 text-xs leading-relaxed text-muted">
        {feed && series.length >= 2 ? (
          <>
            HBAR benchmark funding rate, APR, last {series.length} periods (5 minutes each on this demo), median of 4 venues.
            {feed.rate && <> Last posted at <span className="num">{clock(feed.rate.ts)}</span>.</>}
            {fixed ? <> Fixed line: {FIXED_SOURCE_LABEL[fixed.source]}.</> : <> No fixed rate on the desk yet.</>}
            {error && <> The last read failed; showing the previous one.</>}
          </>
        ) : <>Live from the Hedera testnet mirror node.</>}
      </figcaption>
    </figure>
  );
}
