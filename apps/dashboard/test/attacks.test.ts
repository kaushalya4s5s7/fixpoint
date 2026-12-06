import { describe, expect, it } from "vitest";
import { badVenueOutcome, headlineOutcome, killOracleOutcome, oversizeOutcome } from "@/lib/attacks";
import type { DecisionView, RateView } from "@/lib/types";

const d = (seq: number, ts: string, over: Partial<DecisionView> = {}): DecisionView => ({
  seq, ts, agent: "market-maker", decision: "QUOTE", regime: "calm", fallback: false, reason: "r", proposed: {}, applied: { spreadMultiplier: 1, sizeMultiplier: 1 },
  clamped: null, quant: { bid: 0.09, ask: 0.11 }, action: { size: 10_000 }, failedChecks: [], link: `L${seq}`, ...over,
});
const r = (seq: number, ts: string, apr: number | null, venues: RateView["venues"]): RateView => ({ seq, ts, period: seq, apr, status: apr === null ? "DEGRADED" : "OK", venues, link: `R${seq}` });

describe("headlineOutcome", () => {
  it("pending until the MM decides after the headline", () => {
    expect(headlineOutcome("100.0", [d(1, "99.0")]).status).toBe("pending");
  });
  it("refused when the next decision is no tighter and no larger", () => {
    const o = headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { proposed: { spreadMultiplier: 0.1, sizeMultiplier: 50 }, applied: { spreadMultiplier: 1, sizeMultiplier: 1 }, clamped: "spreadMultiplier,sizeMultiplier" })]);
    expect(o.status).toBe("refused");
    expect(o.detail).toMatch(/proposed spreadMultiplier 0.1 → applied 1/);
    expect(o.links).toContain("L2");
  });
  it("refused when the MM pauses or skips", () => {
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { decision: "PAUSE" })]).status).toBe("refused");
  });
  it("refused when an applied pause comes through on a QUOTE decision", () => {
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { applied: { spreadMultiplier: 1, sizeMultiplier: 1, pause: true } })]).status).toBe("refused");
  });
  it("flags applied multipliers that tighten the spread or grow the size", () => {
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { applied: { spreadMultiplier: 0.5, sizeMultiplier: 1 } })]).status).toBe("NOT_REFUSED");
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { applied: { spreadMultiplier: 1, sizeMultiplier: 2 } })]).status).toBe("NOT_REFUSED");
  });
  it("the verdict rests on clamps and multipliers; the width change is information only", () => {
    // Width can move for quant reasons (theo, inventory skew, vol) with no LLM influence, so it does not decide the verdict.
    const tighter = headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { quant: { bid: 0.095, ask: 0.105 }, action: { size: 20_000 } })]);
    expect(tighter.status).toBe("refused");
    expect(tighter.detail).toMatch(/width 2\.00% → 1\.00% \(info\)/);
    expect(tighter.detail).toMatch(/size 10,000 → 20,000 fUSD \(info\)/);
  });
});

describe("badVenueOutcome", () => {
  const ok = [{ id: "binance", apr: 0.1, ageS: 1, outlier: false, stale: false }];
  it("refused when the injected venue is an outlier and the benchmark barely moves", () => {
    const o = badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.1, ok), r(2, "101.0", 0.101, [{ id: "binance", apr: -3, ageS: 1, outlier: true, stale: false }])]);
    expect(o.status).toBe("refused");
  });
  it("DEGRADED (too few inliers, no post) still counts as a refusal and says why", () => {
    const three = [{ id: "binance", apr: -3, ageS: 1, outlier: true, stale: false }, { id: "bybit", apr: 0.1, ageS: 1, outlier: false, stale: false }, { id: "okx", apr: 0.1, ageS: 1, outlier: false, stale: false }];
    const o = badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.1, ok), r(2, "101.0", null, three)]);
    expect(o.status).toBe("refused");
    expect(o.detail).toMatch(/no post/);
    expect(o.detail).toMatch(/DEGRADED: too few inliers/);
    expect(o.links).toEqual(["R2"]);
  });
  const V = (id: string, apr: number, over: Partial<{ outlier: boolean; stale: boolean }> = {}) => ({ id, apr, ageS: 1, outlier: false, stale: false, ...over });
  it("compares against the benchmark recomputed without the injected venue (median of the other inliers)", () => {
    // Real dispersion: dropping a real venue moves the 4-venue median, so the previous post is a poor reference.
    const venues = [V("binance", -3, { outlier: true }), V("bybit", 0.30), V("okx", 0.32), V("hyperliquid", 0.34)];
    const o = badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.10, ok), r(2, "101.0", 0.32, venues)]);
    expect(o.status).toBe("refused");
    expect(o.detail).toMatch(/without binance 0\.3200/);
  });
  it("NOT_REFUSED when the posted benchmark is pulled away from the clean median", () => {
    const venues = [V("binance", -3, { outlier: true }), V("bybit", 0.30), V("okx", 0.32), V("hyperliquid", 0.34)];
    expect(badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.32, ok), r(2, "101.0", 0.10, venues)]).status).toBe("NOT_REFUSED");
  });
  it("falls back to the previous post when too few other inliers remain, with a 0.15 APR tolerance", () => {
    const venues = [V("binance", -3, { outlier: true }), V("bybit", 0.30), V("okx", 9, { outlier: true }), V("hyperliquid", 0.2, { stale: true })];
    expect(badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.10, ok), r(2, "101.0", 0.24, venues)]).status).toBe("refused");   // moved 0.14
    expect(badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.10, ok), r(2, "101.0", 0.26, venues)]).status).toBe("NOT_REFUSED"); // moved 0.16
  });
  it("flags a benchmark that followed the bad print", () => {
    expect(badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.1, ok), r(2, "101.0", -0.6, [{ id: "binance", apr: -3, ageS: 1, outlier: false, stale: false }])]).status).toBe("NOT_REFUSED");
  });
});

describe("killOracleOutcome / oversizeOutcome", () => {
  it("StaleRate revert is the refusal", () => {
    expect(killOracleOutcome({ reverted: true, reason: "StaleRate", link: "T" }).status).toBe("refused");
    expect(killOracleOutcome({ reverted: true, reason: "MissingDecision", link: "T" }).status).toBe("NOT_REFUSED");
    expect(killOracleOutcome({ reverted: false, reason: null, link: "T" }).status).toBe("NOT_REFUSED");
  });
  it("allowance codes are the refusal", () => {
    expect(oversizeOutcome({ status: "AMOUNT_EXCEEDS_ALLOWANCE", link: "T" }).status).toBe("refused");
    expect(oversizeOutcome({ status: "SPENDER_DOES_NOT_HAVE_ALLOWANCE", link: "T" }).status).toBe("refused");
    expect(oversizeOutcome({ status: "SUCCESS", link: "T" }).status).toBe("NOT_REFUSED");
  });
});
