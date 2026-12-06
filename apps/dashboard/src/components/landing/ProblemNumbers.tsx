"use client";
import { PROBLEM_FALLBACK, problemRanges } from "@/lib/hero";
import { useLandingFeed } from "./FeedContext";

/** Signed APR percent with one decimal and a true minus sign: +5.6%, −9.9%. */
const sp = (apr: number) => `${apr > 0 ? "+" : apr < 0 ? "−" : ""}${Math.abs(apr * 100).toFixed(1)}%`;
const utc = (s: number) => new Date(s * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });

/** The problem in numbers, read from the live feed. With no feed, the frozen record from 6 Dec 2026. */
export function ProblemNumbers() {
  const { feed } = useLandingFeed();
  const r = problemRanges(feed);
  if (!r.venues && !r.bench) {
    return (
      <p className="text-base leading-relaxed">
        <span className="text-muted">Recorded on testnet, </span>{PROBLEM_FALLBACK}.
      </p>
    );
  }
  return (
    <dl className="grid grid-cols-2 gap-6">
      {r.venues && (
        <div className="flex flex-col">
          <dt className="text-sm text-muted">Venue readings, latest RATE</dt>
          <dd className="num mt-1 text-2xl">{sp(r.venues.min)} to {sp(r.venues.max)}</dd>
          <dd className="mt-1 text-sm text-muted">APR at {utc(r.venues.atS)} UTC, outliers excluded</dd>
        </div>
      )}
      {r.bench && (
        <div className="flex flex-col">
          <dt className="text-sm text-muted">Benchmark, last {r.bench.periods} periods</dt>
          <dd className="num mt-1 text-2xl">{sp(r.bench.first.apr)} to {sp(r.bench.second.apr)}</dd>
          <dd className="mt-1 text-sm text-muted">APR, {utc(r.bench.first.atS)} to {utc(r.bench.second.atS)} UTC</dd>
        </div>
      )}
    </dl>
  );
}
