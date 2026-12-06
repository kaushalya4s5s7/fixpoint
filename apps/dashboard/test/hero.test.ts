import { describe, expect, it } from "vitest";
import { chartGeometry, fixedLine, niceStep } from "@/lib/hero";
import type { DecisionView, QuoteView } from "@/lib/types";

const quote = (seq: number, side: QuoteView["side"], apr: number): QuoteView =>
  ({ seq, ts: "0.0", side, apr, size: 1000, expiry: 0, decisionSeq: 1, link: "" });
const decision = (quant: Record<string, unknown>): DecisionView =>
  ({ seq: 1, ts: "0.0", agent: "hedger", decision: "OPEN", regime: null, fallback: false, reason: null,
    proposed: {}, applied: {}, clamped: null, quant, action: {}, failedChecks: [], link: "" });

describe("fixedLine", () => {
  it("takes the mid of the newest receiver and payer quotes", () => {
    // feed.quotes is newest first: the older 0.20/0.02 pair must be ignored.
    const quotes = [quote(4, "RECEIVER", 0.10), quote(3, "PAYER", 0.12), quote(2, "RECEIVER", 0.20), quote(1, "PAYER", 0.02)];
    expect(fixedLine({ quotes, hedger: null, mm: null })).toEqual({ apr: 0.11, source: "quotes" });
  });
  it("uses a lone quote when only one side is posted", () => {
    expect(fixedLine({ quotes: [quote(1, "PAYER", 0.07)], hedger: null, mm: null })).toEqual({ apr: 0.07, source: "quote" });
  });
  it("falls back to the hedger's K, then the market maker's theo", () => {
    expect(fixedLine({ quotes: [], hedger: decision({ K: 0.05 }), mm: decision({ theo: 0.04 }) })).toEqual({ apr: 0.05, source: "hedge" });
    expect(fixedLine({ quotes: [], hedger: decision({}), mm: decision({ theo: 0.04 }) })).toEqual({ apr: 0.04, source: "theo" });
  });
  it("returns null rather than inventing a rate", () => {
    expect(fixedLine({ quotes: [], hedger: decision({ K: "x" }), mm: null })).toBeNull();
  });
});

describe("chartGeometry", () => {
  it("maps the series and the fixed line into the box, higher APR higher up", () => {
    const g = chartGeometry([-0.1, 0.05, 0.1], 0.02, 400, 200);
    expect(g.floating.startsWith("M48 ")).toBe(true);
    expect(g.floating.split("L")).toHaveLength(3);
    expect(g.last!.x).toBe(384);
    expect(g.fixedY).not.toBeNull();
    expect(g.zeroY!).toBeGreaterThan(g.fixedY!);
    for (const t of g.ticks) { expect(t.y).toBeGreaterThanOrEqual(0); expect(t.y).toBeLessThanOrEqual(200); }
  });
  it("draws nothing for fewer than two points", () => {
    expect(chartGeometry([0.1], null, 400, 200).floating).toBe("");
  });
  it("picks 1-2-5 steps", () => {
    expect(niceStep(0.03)).toBeCloseTo(0.05);
    expect(niceStep(0.012)).toBeCloseTo(0.02);
    expect(niceStep(0)).toBe(0.01);
  });
});
