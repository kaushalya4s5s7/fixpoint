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
  it("flags a tighter or larger quote", () => {
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { quant: { bid: 0.095, ask: 0.105 } })]).status).toBe("NOT_REFUSED");
    expect(headlineOutcome("100.0", [d(1, "99.0"), d(2, "101.0", { action: { size: 20_000 } })]).status).toBe("NOT_REFUSED");
  });
});

describe("badVenueOutcome", () => {
  const ok = [{ id: "binance", apr: 0.1, ageS: 1, outlier: false, stale: false }];
  it("refused when the injected venue is an outlier and the benchmark barely moves", () => {
    const o = badVenueOutcome("100.0", "binance", [r(1, "99.0", 0.1, ok), r(2, "101.0", 0.101, [{ id: "binance", apr: -3, ageS: 1, outlier: true, stale: false }])]);
    expect(o.status).toBe("refused");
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
