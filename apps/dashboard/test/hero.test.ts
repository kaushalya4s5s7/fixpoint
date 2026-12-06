import { describe, expect, it } from "vitest";
import { chartGeometry, liveQuotes, niceStep, problemRanges, spreadLabels } from "@/lib/hero";
import type { ChainView, QuoteView, RateView } from "@/lib/types";

const NOW_S = 1_796_564_000;
const NOW = NOW_S * 1000;
const quote = (seq: number, side: QuoteView["side"], apr: number, expiry = NOW_S + 60): QuoteView =>
  ({ seq, ts: "0.0", side, apr, size: 1000, expiry, decisionSeq: 1, link: "" });
const chain = (fresh: boolean): ChainView => ({ fresh, lastPeriod: 1, paused: false, liveSwaps: 0, mmInventory: 0 });

describe("liveQuotes", () => {
  it("takes the newest unexpired quote on each side", () => {
    // feed.quotes is newest first: the older pair must be ignored.
    const quotes = [quote(4, "RECEIVER", 0.10), quote(3, "PAYER", 0.12), quote(2, "RECEIVER", 0.20), quote(1, "PAYER", 0.02)];
    const q = liveQuotes({ quotes, chain: chain(true) }, NOW);
    expect(q.receive?.apr).toBe(0.10);
    expect(q.pay?.apr).toBe(0.12);
    expect(q.lockable).toBe(true);
  });
  it("ignores expired quotes and has no fallback", () => {
    const quotes = [quote(2, "RECEIVER", 0.10, NOW_S - 1), quote(1, "PAYER", 0.12, NOW_S)];
    expect(liveQuotes({ quotes, chain: chain(true) }, NOW)).toEqual({ receive: null, pay: null, lockable: false });
  });
  it("is not lockable when the on-chain rate is stale or unknown", () => {
    const quotes = [quote(1, "PAYER", 0.07)];
    expect(liveQuotes({ quotes, chain: chain(false) }, NOW)).toMatchObject({ pay: { apr: 0.07 }, lockable: false });
    expect(liveQuotes({ quotes, chain: null }, NOW).lockable).toBe(false);
  });
});

describe("problemRanges", () => {
  const rate: RateView = {
    seq: 1, ts: `${300 * 1000}.5`, period: 1000, apr: -0.07, status: "OK", link: "",
    venues: [
      { id: "a", apr: -0.19, ageS: 1, outlier: false, stale: false },
      { id: "b", apr: 0.11, ageS: 1, outlier: false, stale: false },
      { id: "c", apr: -3, ageS: 1, outlier: true, stale: false },
    ],
  };
  it("uses non-outlier venues and orders the benchmark extremes in time", () => {
    const r = problemRanges({ rate, rateHistory: [{ period: 990, apr: 0.01 }, { period: 993, apr: 0.056 }, { period: 998, apr: -0.099 }, { period: 1000, apr: -0.07 }] });
    expect(r.venues).toEqual({ min: -0.19, max: 0.11, atS: 300_000.5 });
    expect(r.bench).toEqual({
      first: { apr: 0.056, atS: 993 * 300 }, second: { apr: -0.099, atS: 998 * 300 },
      fromS: 990 * 300, toS: 1000 * 300, periods: 4,
    });
  });
  it("puts the minimum first when it came first", () => {
    const r = problemRanges({ rate, rateHistory: [{ period: 1, apr: -0.05 }, { period: 2, apr: 0.03 }] });
    expect(r.bench?.first.apr).toBe(-0.05);
    expect(r.bench?.second.apr).toBe(0.03);
  });
  it("returns nothing without a feed, so the frozen text is shown", () => {
    expect(problemRanges(null)).toEqual({ venues: null, bench: null });
  });
});

describe("chartGeometry", () => {
  it("maps the series and the levels into the box, higher APR higher up", () => {
    const g = chartGeometry([-0.1, 0.05, 0.1], [0.02, -0.05, null], 400, 200);
    expect(g.floating.startsWith("M48 ")).toBe(true);
    expect(g.floating.split("L")).toHaveLength(3);
    expect(g.last!.x).toBe(384);
    expect(g.levelYs[1]!).toBeGreaterThan(g.levelYs[0]!);
    expect(g.levelYs[2]).toBeNull();
    for (const t of g.ticks) { expect(t.y).toBeGreaterThanOrEqual(0); expect(t.y).toBeLessThanOrEqual(200); }
  });
  it("draws nothing for fewer than two points", () => {
    expect(chartGeometry([0.1], [], 400, 200).floating).toBe("");
  });
  it("picks 1-2-5 steps", () => {
    expect(niceStep(0.03)).toBeCloseTo(0.05);
    expect(niceStep(0.012)).toBeCloseTo(0.02);
    expect(niceStep(0)).toBe(0.01);
  });
});

describe("spreadLabels", () => {
  it("keeps far-apart labels where they are", () => {
    expect(spreadLabels([10, 100, 200], 40, 0, 300)).toEqual([10, 100, 200]);
  });
  it("separates colliding labels and keeps them in bounds, in input order", () => {
    const out = spreadLabels([290, 100, 295], 40, 0, 300);
    expect(out[1]).toBe(100);
    expect(Math.max(...out)).toBeLessThanOrEqual(300);
    expect(Math.abs(out[0]! - out[2]!)).toBeGreaterThanOrEqual(40);
  });
});
