import { describe, expect, it, vi } from "vitest";
import { fitDecision } from "@fixpoint/shared";
import { tick, type TickDeps } from "../src/main";
import { decideMm, type MmDecision, type MmState } from "../src/decide";

const dec = (over: Partial<MmDecision> = {}): MmDecision => ({
  decision: { kind: "DECISION", agent: "market-maker", decision: "QUOTE", inputsHash: "0x" + "0".repeat(64), quant: {}, llm: null, policy: { ok: true, checks: [] }, action: {} },
  quotes: [
    { mm: "0x" + "aa".repeat(20), side: 0, fixedAprWad: 1n, maxNotional: 1n, tenorPeriods: 12n, startPeriod: 2n, expiry: 3n, nonce: 4n },
    { mm: "0x" + "aa".repeat(20), side: 1, fixedAprWad: 2n, maxNotional: 1n, tenorPeriods: 12n, startPeriod: 2n, expiry: 3n, nonce: 5n },
  ],
  pauseAction: null, ...over,
});
const deps = (over: Partial<TickDeps> = {}): TickDeps => ({
  gather: async () => ({ state: {} as MmState, facts: {} as never }),
  perceive: async () => ({ raw: null, error: "x" }),
  decide: () => dec(),
  submitDecision: vi.fn(async () => 11n),
  publishQuote: vi.fn(async () => 12n),
  setPaused: vi.fn(async () => "0xtx"),
  log: () => {},
  ...over,
});

describe("mm tick (rule 2)", () => {
  it("publishes quotes carrying the DECISION sequence number, after the decision", async () => {
    const order: string[] = [];
    const d = deps({
      submitDecision: vi.fn(async () => { order.push("decision"); return 11n; }),
      publishQuote: vi.fn(async (q, seq) => { order.push(`quote${q.side}@${seq}`); return 12n; }),
    });
    await tick(d);
    expect(order).toEqual(["decision", "quote0@11", "quote1@11"]);
    expect(d.setPaused).not.toHaveBeenCalled();
  });
  it("no HCS sequence → no quotes and no pause tx", async () => {
    const d = deps({ submitDecision: vi.fn(async () => { throw new Error("BUSY"); }), decide: () => dec({ pauseAction: "pause" }) });
    await tick(d);
    expect(d.publishQuote).not.toHaveBeenCalled();
    expect(d.setPaused).not.toHaveBeenCalled();
  });
  it("a DECISION that fitDecision rejects is never submitted and nothing follows", async () => {
    const submit = vi.fn(async (body: MmDecision["decision"]) => { fitDecision({ v: 1, ts: 1, nonce: "abcd1234", ...body }); return 11n; });
    const bad = dec({ pauseAction: "pause" });
    bad.decision.llm = { model: "m", regime: "calm", fallback: false, proposed: {}, applied: { spreadMultiplier: Number.NaN }, reason: "" };
    const d = deps({ submitDecision: submit, decide: () => bad });
    await tick(d);
    expect(submit).toHaveBeenCalledOnce();
    expect(d.publishQuote).not.toHaveBeenCalled();
    expect(d.setPaused).not.toHaveBeenCalled();
  });
  it("a zero or missing sequence number counts as no sequence (the contract rejects decisionSeq 0)", async () => {
    const d = deps({ submitDecision: vi.fn(async () => 0n), decide: () => dec({ pauseAction: "pause" }) });
    await tick(d);
    expect(d.publishQuote).not.toHaveBeenCalled();
    expect(d.setPaused).not.toHaveBeenCalled();
  });
  it("PAUSE sends setPaused(true, decisionSeq); UNPAUSE sends setPaused(false, decisionSeq)", async () => {
    const p = deps({ decide: () => dec({ pauseAction: "pause", quotes: [] }) });
    await tick(p);
    expect(p.setPaused).toHaveBeenCalledWith(true, 11n);
    const u = deps({ decide: () => dec({ pauseAction: "unpause", quotes: [] }) });
    await tick(u);
    expect(u.setPaused).toHaveBeenCalledWith(false, 11n);
  });
  it("SKIP still writes the DECISION (audit trail) but sends nothing else", async () => {
    const d = deps({ decide: () => dec({ quotes: [], pauseAction: null }) });
    await tick(d);
    expect(d.submitDecision).toHaveBeenCalledOnce();
    expect(d.publishQuote).not.toHaveBeenCalled();
    expect(d.setPaused).not.toHaveBeenCalled();
  });
  it("one failed QUOTE publish does not stop the other", async () => {
    const pub = vi.fn(async (q: { side: number }) => { if (q.side === 0) throw new Error("BUSY"); return 12n; });
    const d = deps({ publishQuote: pub });
    await tick(d);
    expect(pub).toHaveBeenCalledTimes(2);
  });
  it("gather failure → nothing at all, not even a DECISION", async () => {
    const d = deps({ gather: async () => { throw new Error("mirror 503"); } });
    await expect(tick(d)).rejects.toThrow("mirror 503");
    expect(d.submitDecision).not.toHaveBeenCalled();
  });
  it("a perceive that throws is treated as a broken LLM: the cautious default is applied and recorded", async () => {
    const hist = Array.from({ length: 300 }, (_, i) => 0.1 + 0.02 * Math.sin(i / 7));
    const state: MmState = {
      history: hist, nowS: 1_765_000_000, lastPeriod: 5_883_333, fresh: true, inventoryUnits: 0n, notionalPeriodsUnits: 0n,
      maxInventoryUnits: 500_000n * 10n ** 6n, maxDv01Units: 50_000n, chainPaused: false, pausedSinceS: null, pausedByMm: false, minPauseSeconds: 600,
      nPeriods: 12, quoteTtlS: 60, mmAddress: "0x" + "aa".repeat(20), nonceBase: 1n, model: "m",
      params: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 300, lookback: 540 },
    };
    const bodies: MmDecision["decision"][] = [];
    const pub = vi.fn(async () => 12n);
    const d = deps({
      gather: async () => ({ state, facts: {} as never }),
      perceive: async () => { throw new Error("boom"); },
      decide: decideMm,
      submitDecision: vi.fn(async (b) => { bodies.push(b); return 11n; }),
      publishQuote: pub,
    });
    await tick(d);
    expect(bodies[0]!.llm).toMatchObject({ fallback: true, applied: { spreadMultiplier: 1.5, sizeMultiplier: 0.5 } });
    expect(pub).toHaveBeenCalledTimes(2);
    expect(pub.mock.calls.every((c) => (c as unknown as [{ maxNotional: bigint }])[0].maxNotional === 5_000_000_000n)).toBe(true);
  });
});
