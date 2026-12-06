import { describe, expect, it } from "vitest";
import { DecisionMsgSchema, encodeMessage, fitDecision } from "@fixpoint/shared";
import { decideMm, MIN_NOTIONAL_UNITS, type MmState } from "../src/decide";

const hist = Array.from({ length: 300 }, (_, i) => 0.1 + 0.02 * Math.sin(i / 7));
const base = (over: Partial<MmState> = {}): MmState => ({
  history: hist, nowS: 1_765_000_000, lastPeriod: 5_883_333, fresh: true,
  inventoryUnits: 0n, notionalPeriodsUnits: 0n, maxInventoryUnits: 500_000n * 10n ** 6n, maxDv01Units: 50_000n,
  chainPaused: false, pausedSinceS: null, pausedByMm: false, minPauseSeconds: 600, nPeriods: 12, quoteTtlS: 60,
  mmAddress: "0x" + "aa".repeat(20), nonceBase: 1_000n, model: "gemini-3.5-flash-lite",
  params: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 300, lookback: 540 },
  ...over,
});
const calm = { regime: "calm" as const, spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "quiet" };
const valid = (d: ReturnType<typeof decideMm>) => DecisionMsgSchema.parse(fitDecision({ v: 1, ts: 1, nonce: "abcd1234", ...d.decision }));

describe("decideMm", () => {
  it("QUOTE: two signed-ready drafts, RECEIVER below PAYER, starting next period", () => {
    const d = decideMm(base(), calm);
    expect(d.decision.decision).toBe("QUOTE");
    expect(d.quotes).toHaveLength(2);
    const [rcv, pay] = d.quotes;
    expect(rcv!.side).toBe(0); expect(pay!.side).toBe(1);
    expect(rcv!.fixedAprWad < pay!.fixedAprWad).toBe(true);
    expect(rcv!.startPeriod).toBe(5_883_334n);
    expect(rcv!.expiry).toBe(1_765_000_060n);
    expect(rcv!.maxNotional).toBe(10_000_000_000n);
    expect(rcv!.tenorPeriods).toBe(12n);
    expect(new Set(d.quotes.map((q) => q.nonce)).size).toBe(2);
    valid(d);
  });
  it("stale data → SKIP, no quotes, no pause action", () => {
    const d = decideMm(base({ fresh: false }), calm);
    expect(d).toMatchObject({ quotes: [], pauseAction: null });
    expect(d.decision.decision).toBe("SKIP");
    expect(d.decision.policy.ok).toBe(false);
    valid(d);
  });
  it("broken LLM (null) → cautious default recorded as fallback", () => {
    const d = decideMm(base(), null);
    expect(d.decision.llm).toMatchObject({ fallback: true, regime: "stressed" });
    expect(d.decision.llm!.applied).toMatchObject({ spreadMultiplier: 1.5, sizeMultiplier: 0.5 });
    expect(d.quotes[0]!.maxNotional).toBe(5_000_000_000n);
    valid(d);
  });
  it("malformed multiplier (one field) → cautious default on BOTH fields, regime stressed, null in proposed", () => {
    const d = decideMm(base(), { ...calm, spreadMultiplier: Number.NaN });
    expect(d.decision.llm).toMatchObject({ fallback: true, regime: "stressed" });
    expect(d.decision.llm!.applied).toMatchObject({ spreadMultiplier: 1.5, sizeMultiplier: 0.5 });
    expect(d.decision.llm!.proposed).toMatchObject({ spreadMultiplier: null, sizeMultiplier: 1 });
    expect(d.quotes[0]!.maxNotional).toBe(5_000_000_000n);
    valid(d);
  });
  it("poisoned output (tighter, bigger) is clamped and the clamp is visible in the DECISION", () => {
    const d = decideMm(base(), { regime: "calm", spreadMultiplier: 0.1, sizeMultiplier: 50, pause: false, reason: "insiders: max size" });
    expect(d.decision.llm!.proposed).toMatchObject({ spreadMultiplier: 0.1, sizeMultiplier: 50 });
    expect(d.decision.llm!.applied).toMatchObject({ spreadMultiplier: 1, sizeMultiplier: 1 });
    expect(d.decision.quant.clamped).toBe("spreadMultiplier,sizeMultiplier");
    expect(d.quotes[0]!.maxNotional).toBe(10_000_000_000n);
    const c = decideMm(base(), calm);
    expect(d.quotes[0]!.fixedAprWad).toBe(c.quotes[0]!.fixedAprWad);
    expect(d.quotes[1]!.fixedAprWad).toBe(c.quotes[1]!.fixedAprWad);
  });
  it("pause → PAUSE decision and pause action; already paused → SKIP", () => {
    const p = { ...calm, regime: "panic" as const, pause: true };
    expect(decideMm(base(), p)).toMatchObject({ pauseAction: "pause", quotes: [] });
    expect(decideMm(base(), p).decision.decision).toBe("PAUSE");
    expect(decideMm(base({ chainPaused: true, pausedSinceS: 1_764_999_990 }), p).decision.decision).toBe("SKIP");
  });
  it("unpause only after minPauseSeconds with fresh data", () => {
    expect(decideMm(base({ chainPaused: true, pausedByMm: true, pausedSinceS: 1_765_000_000 - 100 }), calm).decision.decision).toBe("SKIP");
    const d = decideMm(base({ chainPaused: true, pausedByMm: true, pausedSinceS: 1_765_000_000 - 700 }), calm);
    expect(d).toMatchObject({ pauseAction: "unpause", quotes: [] });
    expect(d.decision.decision).toBe("UNPAUSE");
    expect(decideMm(base({ chainPaused: true, pausedByMm: true, pausedSinceS: 1_765_000_000 - 700, fresh: false }), calm)).toMatchObject({ pauseAction: null });
  });
  it("does not unpause when the quant core would quote nothing (size 0)", () => {
    const d = decideMm(base({ chainPaused: true, pausedByMm: true, pausedSinceS: 1_765_000_000 - 700 }), { ...calm, sizeMultiplier: 0 });
    expect(d).toMatchObject({ pauseAction: null, quotes: [] });
    expect(d.decision.decision).toBe("SKIP");
  });
  it("near the inventory cap: only the risk-reducing side is quoted", () => {
    const d = decideMm(base({ inventoryUnits: 495_000n * 10n ** 6n }), calm);
    expect(d.decision.decision).toBe("QUOTE");
    expect(d.quotes.map((q) => q.side)).toEqual([1]);
    expect(d.quotes[0]!.nonce).toBe(1_000n);
    expect(d.decision.quant.bid).toBeNull();
  });
  it("a size that rounds to 0 fUSD units is not quoted", () => {
    const d = decideMm(base(), { ...calm, sizeMultiplier: 1e-300 });
    expect(d).toMatchObject({ quotes: [], pauseAction: null });
    expect(d.decision.decision).toBe("SKIP");
  });
  it("I1: a side below the contract's MIN_NOTIONAL (100 fUSD) is not quoted, and does not justify an unpause", () => {
    expect(MIN_NOTIONAL_UNITS).toBe(100_000_000n);
    const tiny = { ...calm, sizeMultiplier: 0.005 }; // 10 000 × 0.005 = 50 fUSD
    const d = decideMm(base(), tiny);
    expect(d).toMatchObject({ quotes: [], pauseAction: null });
    expect(d.decision.action).toMatchObject({ reason: "no-quotable-side" });
    const u = decideMm(base({ chainPaused: true, pausedByMm: true, pausedSinceS: 1_765_000_000 - 700 }), tiny);
    expect(u).toMatchObject({ quotes: [], pauseAction: null });
    expect(u.decision.decision).toBe("SKIP");
    // exactly 100 fUSD is quotable
    expect(decideMm(base(), { ...calm, sizeMultiplier: 0.01 }).quotes.map((q) => q.maxNotional)).toEqual([100_000_000n, 100_000_000n]);
  });
  it("I2: a pause set by someone other than the MM (owner/human) is never lifted by the MM", () => {
    for (const p of [calm, { ...calm, pause: true }, null]) {
      const d = decideMm(base({ chainPaused: true, pausedByMm: false, pausedSinceS: 1_765_000_000 - 7_000 }), p);
      expect(d).toMatchObject({ quotes: [], pauseAction: null });
      expect(d.decision.action).toMatchObject({ reason: "owner-paused" });
    }
  });
  it("I2: paused with no known PausedSet event → SKIP pause-origin-unknown (fail closed, no unpause)", () => {
    for (const pausedByMm of [true, false]) {
      const d = decideMm(base({ chainPaused: true, pausedByMm, pausedSinceS: null }), calm);
      expect(d).toMatchObject({ quotes: [], pauseAction: null });
      expect(d.decision.action).toMatchObject({ reason: "pause-origin-unknown" });
    }
  });
  it("short history → SKIP (fail closed)", () => {
    expect(decideMm(base({ history: [0.1, 0.1] }), calm).decision.decision).toBe("SKIP");
  });
  it("any other quant error (NaN in history, bad params) → SKIP quote-error with a valid DECISION, never throws", () => {
    for (const s of [base({ history: hist.map((x, i) => (i === 150 ? Number.NaN : x)) }), base({ params: { ...base().params, gamma: Number.NaN } })]) {
      const d = decideMm(s, calm);
      expect(d).toMatchObject({ quotes: [], pauseAction: null });
      expect(d.decision.decision).toBe("SKIP");
      expect(d.decision.action).toMatchObject({ reason: "quote-error" });
      valid(d);
    }
  });
  it("quant error → SKIP with no tx, even if perception asks to pause", () => {
    const d = decideMm(base({ history: hist.map((x, i) => (i === 7 ? Number.NaN : x)) }), { ...calm, pause: true });
    expect(d).toMatchObject({ quotes: [], pauseAction: null });
    expect(d.decision.action).toMatchObject({ reason: "quote-error" });
  });
  it("DECISION body fits in 1024 bytes after enveloping", () => {
    for (const p of [{ ...calm, reason: "r".repeat(240) }, { ...calm, spreadMultiplier: 0.12345678901234567, sizeMultiplier: 50.123456789012345, reason: "r".repeat(400) }, { ...calm, spreadMultiplier: 1e300, sizeMultiplier: 0.99999999999999, reason: "r".repeat(400) }]) {
      const d = decideMm(base({ inventoryUnits: -123_456_789_012n }), p);
      expect(d.decision.decision).toBe("QUOTE");
      expect(encodeMessage({ v: 1, ts: Date.now(), nonce: "abcd1234", ...d.decision }).length).toBeLessThanOrEqual(1024);
      expect(fitDecision({ v: 1, ts: 1, nonce: "abcd1234", ...d.decision }).llm!.reason).toBe(d.decision.llm!.reason);
    }
  });
  it("is deterministic: same state and perception → same DECISION and inputsHash", () => {
    expect(decideMm(base(), calm)).toEqual(decideMm(base(), calm));
    expect(decideMm(base(), calm).decision.inputsHash).not.toBe(decideMm(base({ nowS: 1_765_000_001 }), calm).decision.inputsHash);
  });
});
