import { describe, expect, it } from "vitest";
import { encodeMessage } from "@fixpoint/shared";
import { decideHedge, MAX_LIVE_PER_TAKER, MIN_NOTIONAL_FUSD, type HedgeState } from "../src/decide";

const hist = Array.from({ length: 400 }, (_, i) => 0.1 + 0.15 * Math.sin(i / 5) + (i % 17 === 0 ? -0.6 : 0));
const quote = { mm: "0x" + "aa".repeat(20), side: 0 as const, fixedAprWad: 8n * 10n ** 16n, maxNotional: 80_000n * 10n ** 6n, tenorPeriods: 12n, startPeriod: 101n, expiry: 2n ** 40n, nonce: 9n };
const base = (over: Partial<HedgeState> = {}): HedgeState => ({
  history: hist, period: 100, fresh: true, best: { quote, sig: "0x" + "11".repeat(65), quoteSeq: 3n, decisionSeq: 2 },
  carryNotional: 100_000, alreadyHedged: 0, liveSwaps: 0, mmPaused: false, cvarLimitBase: 0, paths: 500, seed: 7, block: 4, lookback: 540,
  minTrade: 1_000, largeThreshold: 50_000, largeAllowance: 0, model: "gemini-3.5-flash-lite", hedgerAddress: "0x" + "bb".repeat(20), ...over,
});
const calm = { regime: "calm" as const, cvarLimit: 0, reason: "ok" };
const strict = { ...calm, cvarLimit: -0.07 }; // force a full hedge

describe("decideHedge", () => {
  it("is deterministic for the same state (seeded sims)", () => {
    expect(decideHedge(base(), calm)).toEqual(decideHedge(base(), calm));
  });
  it("SKIP when stale or no quote", () => {
    expect(decideHedge(base({ fresh: false }), calm).decision.decision).toBe("SKIP");
    expect(decideHedge(base({ best: null }), calm).decision.decision).toBe("SKIP");
  });
  it("SKIP mm-paused when the contract is paused (open would revert MmPaused)", () => {
    const d = decideHedge(base({ mmPaused: true, largeAllowance: 1e6 }), strict);
    expect(d.decision.decision).toBe("SKIP");
    expect(d.decision.action).toEqual({ reason: "mm-paused" });
    expect(d.action).toBeNull();
  });
  it("a lower LLM limit never hedges less than the base limit", () => {
    const a = decideHedge(base({ cvarLimitBase: 0.5 }), { ...calm, cvarLimit: 0.5 });
    const b = decideHedge(base({ cvarLimitBase: 0.5 }), { ...calm, cvarLimit: -0.05 });
    expect(Number(b.decision.quant.ratio)).toBeGreaterThanOrEqual(Number(a.decision.quant.ratio));
  });
  it("an LLM asking to RAISE the limit is clamped and recorded", () => {
    const d = decideHedge(base({ cvarLimitBase: 0 }), { ...calm, cvarLimit: 9 });
    expect(d.decision.llm).toMatchObject({ proposed: { cvarLimit: 9 }, applied: { cvarLimit: 0 } });
    expect(d.decision.quant.cvarLimit).toBe(0);
  });
  it("a missing LLM keeps the base limit and records the fallback", () => {
    const d = decideHedge(base({ cvarLimitBase: 0.01 }), null);
    expect(d.decision.llm).toMatchObject({ fallback: true, proposed: { cvarLimit: null }, applied: { cvarLimit: 0.01 } });
  });
  it("routes above-threshold trades to SCHEDULE unless the on-chain large allowance covers them", () => {
    const s = decideHedge(base(), strict);
    expect(s.decision.quant.ratio).toBe(1);
    expect(s.decision.decision).toBe("SCHEDULE");
    expect(s.action).toEqual({ type: "schedule", notionalUnits: 80_000n * 10n ** 6n });
    const o = decideHedge(base({ largeAllowance: 1_000_000 }), strict);
    expect(o.decision.decision).toBe("HEDGE");
    expect(o.action).toMatchObject({ type: "open", notionalUnits: 80_000n * 10n ** 6n });
    // an allowance at or below the threshold does not count
    expect(decideHedge(base({ largeAllowance: 50_000 }), strict).decision.decision).toBe("SCHEDULE");
  });
  it("a trade exactly at largeNotional opens without a co-sign (the contract gates only notional > largeNotional)", () => {
    const d = decideHedge(base({ alreadyHedged: 50_000 }), strict); // delta 50k == threshold 50k
    expect(d.decision.decision).toBe("HEDGE");
    expect(d.action).toMatchObject({ type: "open", notionalUnits: 50_000n * 10n ** 6n });
  });
  it("after a co-sign for less than the new trade, opens min(trade, allowance) instead of scheduling again", () => {
    // 80k wanted, 60k approved (> 50k threshold): open 60k, not another SCHEDULE that would stall forever
    const d = decideHedge(base({ largeAllowance: 60_000 }), strict);
    expect(d.decision.decision).toBe("HEDGE");
    expect(d.action).toMatchObject({ type: "open", notionalUnits: 60_000n * 10n ** 6n });
    expect(d.decision.action).toMatchObject({ notional: 60_000 });
    // an allowance at or below the threshold is useless for a large open: schedule
    expect(decideHedge(base({ largeAllowance: 50_000 }), strict).decision.decision).toBe("SCHEDULE");
  });
  it("caps the trade at the quote size", () => {
    const d = decideHedge(base({ largeThreshold: 1e9 }), strict);
    expect(d.decision.quant).toMatchObject({ target: 100_000, notional: 80_000 });
    expect(d.action).toMatchObject({ type: "open", notionalUnits: 80_000n * 10n ** 6n });
  });
  it("SKIP when already hedged to target", () => {
    expect(decideHedge(base({ alreadyHedged: 100_000 }), calm).decision.decision).toBe("SKIP");
  });
  it(`SKIP when the trade is below the contract minimum (${MIN_NOTIONAL_FUSD} fUSD), even with MIN_TRADE 0`, () => {
    const tiny = { ...quote, maxNotional: 99_999_999n }; // 99.999999 fUSD
    const d = decideHedge(base({ minTrade: 0, largeThreshold: 1e9, best: { ...base().best!, quote: tiny } }), strict);
    expect(d.decision.decision).toBe("SKIP");
    expect(d.action).toBeNull();
    expect(d.decision.action).toEqual({ reason: "below-min-notional" });
    const d2 = decideHedge(base({ minTrade: 0, largeThreshold: 1e9, alreadyHedged: 99_950 }), strict); // delta 50 fUSD
    expect(d2.decision.action).toEqual({ reason: "below-min-notional" });
    const ok = decideHedge(base({ minTrade: 0, largeThreshold: 1e9, alreadyHedged: 99_900 }), strict); // delta exactly 100
    expect(ok.action).toMatchObject({ type: "open", notionalUnits: 100n * 10n ** 6n });
  });
  it(`SKIP when the hedger already has ${MAX_LIVE_PER_TAKER} live swaps`, () => {
    const d = decideHedge(base({ liveSwaps: MAX_LIVE_PER_TAKER, largeAllowance: 1e6 }), strict);
    expect(d.decision.decision).toBe("SKIP");
    expect(d.decision.action).toEqual({ reason: "too-many-swaps" });
    expect(decideHedge(base({ liveSwaps: MAX_LIVE_PER_TAKER - 1, largeAllowance: 1e6 }), strict).decision.decision).toBe("HEDGE");
  });
  it("fails closed on bad history: short → short-history, non-finite → sim-failed (generic quant throws)", () => {
    expect(decideHedge(base({ history: [0.1, 0.2] }), calm).decision.action).toEqual({ reason: "short-history" });
    const nan = [...hist.slice(0, 50), NaN, ...hist.slice(51)];
    const d = decideHedge(base({ history: nan }), strict);
    expect(d.decision.decision).toBe("SKIP");
    expect(d.decision.action).toEqual({ reason: "sim-failed" });
    expect(d.action).toBeNull();
  });
  it("a chooseHedgeRatio throw (empty sums) is also sim-failed, not a full hedge", () => {
    const d = decideHedge(base({ paths: 0 }), strict);
    expect(d.decision.action).toEqual({ reason: "sim-failed" });
    expect(d.action).toBeNull();
  });
  it("DECISION fits 1024 bytes", () => {
    for (const d of [decideHedge(base(), { ...calm, reason: "x".repeat(240) }), decideHedge(base(), { ...strict, reason: "x".repeat(240) })]) {
      expect(encodeMessage({ v: 1, ts: Date.now(), nonce: "abcd1234", ...d.decision }).length).toBeLessThanOrEqual(1024);
    }
  });
});
