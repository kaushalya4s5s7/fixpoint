"use client";
import { useEffect, useRef, useState } from "react";
import { chartGeometry, liveQuotes, spreadLabels } from "@/lib/hero";
import { clock, pct } from "../format";
import { useLandingFeed } from "./FeedContext";

const WIDE = 640;           // at or above this width, labels sit in a right gutter beside the lines
const GUTTER = 220;
const LEFT = 52;
const LABEL_GAP = 40;       // minimum vertical distance between two-line end labels

type Line = { key: string; label: string; value: number; color: string; dash?: string; width: number };

/**
 * The live benchmark funding rate (jagged, slate) against the desk's live signed quotes (flat, cobalt).
 * Real data only: expired quotes are not drawn, and nothing else stands in for them.
 */
export function HeroChart() {
  const { feed, error, nowMs } = useLandingFeed();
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
  const q = feed && nowMs ? liveQuotes(feed, nowMs) : { receive: null, pay: null, lockable: false };
  const levels: Line[] = [
    ...(q.receive ? [{ key: "receive", label: "Receive fixed", value: q.receive.apr, color: "var(--color-series-2)", width: 3 }] : []),
    ...(q.pay ? [{ key: "pay", label: "Pay fixed", value: q.pay.apr, color: "var(--color-series-2)", dash: "8 5", width: 2.5 }] : []),
  ];
  const anyQuote = levels.length > 0;
  const wide = (size?.w ?? 0) >= WIDE;
  const right = wide ? GUTTER : 12;
  const g = size && series.length >= 2
    ? chartGeometry(series, levels.map((l) => l.value), size.w, size.h, { top: 20, right, bottom: 20, left: LEFT })
    : null;
  const latest = series.length ? series[series.length - 1]! : null;
  const lo = Math.min(...series), hi = Math.max(...series);

  let note: string | null = null;
  if (!feed && error) note = "The live feed is unavailable right now, so there is no chart. We will not draw a made-up one.";
  else if (!feed) note = "Reading the benchmark rate from Hedera…";
  else if (series.length < 2) note = "No benchmark history posted yet.";

  // End labels in the gutter: the floating line first, then each quote line, spread so they never overlap.
  const anchors = g && g.last ? [g.last.y, ...g.levelYs.map((y) => y ?? 0)] : [];
  const placed = g && size ? spreadLabels(anchors, LABEL_GAP, 14, size.h - 14) : [];
  const gx = size ? size.w - GUTTER + 14 : 0;

  const ariaQuotes = anyQuote ? ` Live quotes: ${levels.map((l) => `${l.label.toLowerCase()} ${pct(l.value)}`).join(", ")}.` : " No live quote right now.";

  return (
    <figure className="min-w-0">
      {feed?.mock && (
        <p role="note" className="mb-3 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          Mock mode: this chart shows generated fixtures, not the testnet rate.
        </p>
      )}
      {feed && feed.chain && !feed.chain.fresh && (
        <p role="note" className="mb-3 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          The on-chain rate is stale right now, so no swap can open.
        </p>
      )}
      <div ref={box} className="relative h-[300px] w-full sm:h-[380px] lg:h-[440px]">
        {note && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted">{note}</p>}
        {g && size && (
          <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="absolute inset-0 overflow-visible"
            role="img"
            aria-label={`HBAR benchmark funding rate over the last ${series.length} periods, from ${pct(lo)} to ${pct(hi)}, now ${pct(latest)}.${ariaQuotes}`}>
            {g.ticks.map((t) => (
              <g key={t.apr}>
                <line x1={LEFT} x2={size.w - right} y1={t.y} y2={t.y}
                  stroke="var(--color-rule)" strokeWidth={t.apr === 0 ? 1.5 : 1} strokeDasharray={t.apr === 0 ? undefined : "2 4"} />
                <text x={44} y={t.y} dy="0.32em" textAnchor="end" className="num" fontSize={12} fill="var(--color-muted)">
                  {`${+(t.apr * 100).toFixed(1)}%`.replace("-", "−")}
                </text>
              </g>
            ))}
            {levels.map((l, i) => g.levelYs[i] !== null && (
              <line key={l.key} x1={LEFT} x2={size.w - right} y1={g.levelYs[i]!} y2={g.levelYs[i]!}
                stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dash} />
            ))}
            <path d={g.floating} pathLength={1} fill="none" stroke="var(--color-series-1)" strokeWidth={2.25}
              strokeLinejoin="round" strokeLinecap="round" className="hero-draw" />
            {g.last && <circle cx={g.last.x} cy={g.last.y} r={4} fill="var(--color-series-1)" className="hero-dot" />}
            {wide && g.last && (
              <g>
                <text x={gx} y={placed[0]! - 4} fontSize={14} fill="var(--color-text)">Floating: today&apos;s funding rate</text>
                <text x={gx} y={placed[0]! + 15} fontSize={13} className="num" fill="var(--color-series-1)">{pct(latest)} APR</text>
              </g>
            )}
            {wide && levels.map((l, i) => (
              <g key={l.key}>
                <text x={gx} y={placed[i + 1]! - 4} fontSize={14} fill="var(--color-text)">{l.label}</text>
                <text x={gx} y={placed[i + 1]! + 15} fontSize={13} className="num" fill="var(--color-series-2)">{pct(l.value)} APR</text>
              </g>
            ))}
            {wide && !anyQuote && (
              <text x={gx} y={24} fontSize={13} fill="var(--color-muted)">No live quote right now</text>
            )}
          </svg>
        )}
      </div>
      {g && !wide && (
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0.5 w-5 shrink-0 bg-series-1" />
            <span>Floating: today&apos;s funding rate</span><span className="num ml-auto text-series-1">{pct(latest)}</span>
          </li>
          {levels.map((l) => (
            <li key={l.key} className="flex items-center gap-2">
              <svg aria-hidden="true" width="20" height="4" className="shrink-0"><line x1="0" x2="20" y1="2" y2="2" stroke={l.color} strokeWidth="3" strokeDasharray={l.dash ? "5 3" : undefined} /></svg>
              <span>{l.label}</span><span className="num ml-auto text-series-2">{pct(l.value)}</span>
            </li>
          ))}
          {!anyQuote && <li className="text-muted">No live quote right now</li>}
        </ul>
      )}
      <figcaption className="mt-3 text-xs leading-relaxed text-muted">
        {feed && series.length >= 2 ? (
          <>
            HBAR benchmark funding rate, APR, last {series.length} periods (5 minutes each on this demo), median of 4 venues.
            {feed.rate && <> Last posted at <span className="num">{clock(feed.rate.ts)}</span>.</>}
            {q.lockable ? <> The cobalt lines are the desk&apos;s live signed quotes: what you can lock right now.</>
              : anyQuote ? <> The cobalt lines are live signed quotes, but no swap can open while the on-chain rate is stale.</>
              : <> The market maker has no unexpired quote right now, so there is no fixed rate to show.</>}
            {error && <> The last read failed; showing the previous one.</>}
          </>
        ) : <>Live from the Hedera testnet mirror node.</>}
      </figcaption>
    </figure>
  );
}
