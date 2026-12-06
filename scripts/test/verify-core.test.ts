import { describe, expect, it } from "vitest";
import type { ContractEvent, TopicEntry } from "@fixpoint/shared";
import { verifyEvents, type VerifyInput } from "../src/verify-core";

const BENCH_ID = "0.0.101", MM_ID = "0.0.102", HEDGER_ID = "0.0.103";
const PAYER: Record<string, string> = { benchmark: BENCH_ID, "market-maker": MM_ID, hedger: HEDGER_ID };
const env = { v: 1, ts: 0, nonce: "n" };
const entry = (seq: number, ts: string, msg: { agent: string; [k: string]: unknown }, payer = PAYER[msg.agent]!): [bigint, TopicEntry] =>
  [BigInt(seq), { seq: BigInt(seq), consensusTs: ts, payer, msg: { ...env, ...msg } as never }];
const ev = (name: string, ts: string, args: Record<string, unknown>): ContractEvent => ({ name, args, timestamp: ts, txHash: "0x" + name.length.toString(16).padStart(64, "0") });
const decision = (agent: string, d: string, action: Record<string, unknown> = {}) =>
  ({ kind: "DECISION", agent, decision: d, inputsHash: "0x" + "0".repeat(64), quant: {}, llm: null, policy: { ok: true, checks: [] }, action });
const MM = "0x" + "aa".repeat(20);
const HEDGER = "0x" + "bb".repeat(20);
const quoteMsg = (decisionSeq: number, aprWad: string, side: 0 | 1) => ({
  kind: "QUOTE", agent: "market-maker", decisionSeq,
  quote: { mm: MM, side, fixedAprWad: aprWad, maxNotional: "10000000000", tenorPeriods: 12, startPeriod: 7, expiry: 9, nonce: "1" }, sig: "0x" + "11".repeat(65),
});

function base(): VerifyInput {
  return {
    rates: new Map([entry(3, "100.000000001", { kind: "RATE", agent: "benchmark", period: 6, aprBenchmark: 0.11, status: "OK", venues: [] }),
      entry(4, "200.0", { kind: "RATE", agent: "benchmark", period: 7, aprBenchmark: -0.9, status: "JUMP_CONFIRMED", venues: [] })]),
    decisions: new Map([entry(10, "110.0", decision("market-maker", "QUOTE")), entry(12, "130.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11, nonce: "1" })),
      entry(13, "140.0", decision("market-maker", "PAUSE")), entry(14, "150.0", decision("hedger", "SCHEDULE", { notional: 60000, taker: HEDGER }))]),
    quotes: new Map([entry(11, "120.0", quoteMsg(10, "80000000000000000", 0))]),
    hedger: HEDGER,
    mm: MM,
    payers: { benchmark: BENCH_ID, mm: MM_ID, hedger: HEDGER_ID },
    events: [
      ev("RatePosted", "100.5", { period: 6n, aprWad: 110_000_000_000_000_000n, hcsSeq: 3n, jumpConfirmed: false }),
      ev("Opened", "131.0", { id: 1n, taker: HEDGER, mm: MM, takerSide: 0n, notional: 10_000_000_000n, fixedAprWad: 80_000_000_000_000_000n, startPeriod: 7n, tenorPeriods: 12n, decisionSeq: 12n }),
      ev("PausedSet", "141.0", { paused: true, by: MM, decisionSeq: 13n }),
      ev("LargeApproved", "151.0", { taker: HEDGER, maxNotional: 60_000_000_000n, decisionSeq: 14n }),
      ev("RatePosted", "201.0", { period: 7n, aprWad: -900_000_000_000_000_000n, hcsSeq: 4n, jumpConfirmed: true }),
      ev("Deposited", "90.0", { account: HEDGER, amount: 1n }),
    ],
  };
}

describe("verifyEvents", () => {
  it("PASS when every action has an earlier, matching HCS message", () => {
    const r = verifyEvents(base());
    expect(r.rows.map((x) => [x.event, x.status])).toEqual([["RatePosted", "pass"], ["Opened", "pass"], ["PausedSet", "pass"], ["LargeApproved", "pass"], ["RatePosted", "pass"]]);
    expect(r.ok).toBe(true);
    expect(r.rows[0]!.leadNs).toBe(499_999_999n);
    expect(r.unlinked).toEqual({ Deposited: 1 });
  });
  it("FAIL when the HCS message is not strictly earlier", () => {
    const i = base(); i.events[0] = ev("RatePosted", "100.000000001", i.events[0]!.args);
    const r = verifyEvents(i);
    expect(r.rows[0]!.notes).toContain("RATE #3 not before its tx");
    expect(r.ok).toBe(false);
  });
  it("FAIL on missing, zero or wrong-kind decisions", () => {
    const i = base();
    i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, decisionSeq: 99n });
    i.events[2] = ev("PausedSet", "141.0", { paused: false, by: MM, decisionSeq: 13n }); // DECISION says PAUSE
    i.events[3] = ev("LargeApproved", "151.0", { ...i.events[3]!.args, decisionSeq: 0n });
    const r = verifyEvents(i);
    expect(r.ok).toBe(false);
    expect(r.rows[1]!.notes.join()).toMatch(/DECISION #99 missing/);
    expect(r.rows[2]!.notes.join()).toMatch(/expected market-maker UNPAUSE/);
    expect(r.rows[3]!.notes.join()).toMatch(/decisionSeq 0/);
  });
  it("FAIL when the posted rate differs from the RATE message, or a jump lacks JUMP_CONFIRMED (D12)", () => {
    const i = base();
    i.events[0] = ev("RatePosted", "100.5", { ...i.events[0]!.args, aprWad: 120_000_000_000_000_000n });
    i.events[4] = ev("RatePosted", "201.0", { ...i.events[4]!.args, hcsSeq: 3n, period: 6n, aprWad: 110_000_000_000_000_000n });
    const r = verifyEvents(i);
    expect(r.rows[0]!.notes.join()).toMatch(/posted rate != RATE/);
    expect(r.rows[4]!.notes.join()).toMatch(/jump post but RATE status OK/);
  });
  it("FAIL when a plain post links a RATE that does not allow it, or the period differs", () => {
    const i = base();
    i.rates.set(3n, entry(3, "100.0", { kind: "RATE", agent: "benchmark", period: 6, aprBenchmark: 0.11, status: "JUMP_PENDING", venues: [] })[1]);
    i.events[4] = ev("RatePosted", "201.0", { ...i.events[4]!.args, period: 8n });
    const r = verifyEvents(i);
    expect(r.rows[0]!.notes.join()).toMatch(/RATE status JUMP_PENDING does not allow a plain post/);
    expect(r.rows[4]!.notes.join()).toMatch(/period 8 != RATE period 7/);
  });
  it("FAIL when the opened swap does not match the quoted rate, notional or terms", () => {
    const i = base();
    i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, fixedAprWad: 1n, notional: 20_000_000_000n, takerSide: 1n, tenorPeriods: 6n });
    const notes = verifyEvents(i).rows[1]!.notes.join();
    expect(notes).toMatch(/rate differs from QUOTE #11/);
    expect(notes).toMatch(/notional differs from DECISION/);
    expect(notes).toMatch(/side differs from QUOTE #11/);
    expect(notes).toMatch(/terms differ from QUOTE #11/);
  });
  it("FAIL when the quote chain is out of order or its MM decision is not an MM QUOTE", () => {
    const i = base();
    i.quotes.set(11n, entry(11, "135.0", quoteMsg(13, "80000000000000000", 0))[1]); // after the HEDGE; points at a PAUSE
    const notes = verifyEvents(i).rows[1]!.notes.join();
    expect(notes).toMatch(/QUOTE #11 not before DECISION #12/);
    expect(notes).toMatch(/QUOTE's DECISION #13 is not an MM QUOTE/);
  });
  it("FAIL when a HEDGE or SCHEDULE decision lacks the fields verify must compare", () => {
    const i = base();
    i.decisions.set(12n, entry(12, "130.0", decision("hedger", "HEDGE", {}))[1]);
    i.decisions.set(14n, entry(14, "150.0", decision("hedger", "SCHEDULE", {}))[1]);
    const r = verifyEvents(i);
    expect(r.rows[1]!.notes).toEqual(expect.arrayContaining(["DECISION lacks action.notional", "DECISION lacks action.quoteSeq"]));
    expect(r.rows[3]!.notes).toEqual(expect.arrayContaining(["DECISION lacks action.notional", "DECISION lacks action.taker"]));
  });
  it("FAIL when the large approval names a different taker or amount than the SCHEDULE decision", () => {
    const i = base();
    i.events[3] = ev("LargeApproved", "151.0", { taker: "0x" + "cc".repeat(20), maxNotional: 70_000_000_000n, decisionSeq: 14n });
    const notes = verifyEvents(i).rows[3]!.notes.join();
    expect(notes).toMatch(/taker differs from DECISION/);
    expect(notes).toMatch(/notional differs from DECISION/);
  });

  describe("payer binding (the DECISIONS submit key is 1-of-2: MM or hedger)", () => {
    it("FAIL when the MM key posts a DECISION claiming agent hedger", () => {
      const i = base();
      i.decisions.set(12n, entry(12, "130.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11, nonce: "1" }), MM_ID)[1]);
      i.decisions.set(14n, entry(14, "150.0", decision("hedger", "SCHEDULE", { notional: 60000, taker: HEDGER }), MM_ID)[1]);
      const r = verifyEvents(i);
      expect(r.ok).toBe(false);
      expect(r.rows.map((x) => x.status)).toEqual(["pass", "fail", "pass", "fail", "pass"]);
      expect(r.rows[1]!.notes).toEqual([`DECISION #12 paid by ${MM_ID}, not the hedger account ${HEDGER_ID}`]);
      expect(r.rows[3]!.notes).toEqual([`DECISION #14 paid by ${MM_ID}, not the hedger account ${HEDGER_ID}`]);
      expect(r.rows[1]!.notes).toContain(`DECISION #12 paid by ${MM_ID}, not the hedger account ${HEDGER_ID}`);
      expect(r.rows[3]!.notes).toContain(`DECISION #14 paid by ${MM_ID}, not the hedger account ${HEDGER_ID}`);
    });
    it("FAIL when the hedger key posts a DECISION claiming agent market-maker", () => {
      const i = base();
      i.decisions.set(13n, entry(13, "140.0", decision("market-maker", "PAUSE"), HEDGER_ID)[1]);
      expect(verifyEvents(i).rows[2]!.notes).toContain(`DECISION #13 paid by ${HEDGER_ID}, not the market-maker account ${MM_ID}`);
    });
    it("FAIL when the quote chain's MM DECISION or QUOTE was paid by someone else", () => {
      const i = base();
      i.decisions.set(10n, entry(10, "110.0", decision("market-maker", "QUOTE"), HEDGER_ID)[1]);
      i.quotes.set(11n, entry(11, "120.0", quoteMsg(10, "80000000000000000", 0), HEDGER_ID)[1]);
      const notes = verifyEvents(i).rows[1]!.notes;
      expect(notes).toContain(`DECISION #10 paid by ${HEDGER_ID}, not the market-maker account ${MM_ID}`);
      expect(notes).toContain(`QUOTE #11 paid by ${HEDGER_ID}, not the market-maker account ${MM_ID}`);
    });
    it("FAIL when a RATE was not paid by the benchmark account", () => {
      const i = base();
      i.rates.set(3n, entry(3, "100.0", { kind: "RATE", agent: "benchmark", period: 6, aprBenchmark: 0.11, status: "OK", venues: [] }, "0.0.666")[1]);
      expect(verifyEvents(i).rows[0]!.notes).toContain(`RATE #3 paid by 0.0.666, not the benchmark account ${BENCH_ID}`);
    });
  });

  it("FAIL when one DECISION is used by two transactions", () => {
    const i = base();
    i.events.splice(2, 0, ev("Opened", "132.0", { ...i.events[1]!.args, id: 2n }));
    const r = verifyEvents(i);
    expect(r.rows[1]!.status).toBe("pass");
    expect(r.rows[2]!.notes.join()).toMatch(/DECISION #12 already used by an earlier tx/);
  });
  it("owner pauses with decisionSeq 0 are unverified (owner), not FAIL, and do not count as verified", () => {
    const i = base();
    i.events.push(ev("PausedSet", "300.0", { paused: true, by: "0x" + "ee".repeat(20), decisionSeq: 0n }));
    const r = verifyEvents(i);
    expect(r.rows.at(-1)!.status).toBe("unverified");
    expect(r.rows.at(-1)!.ok).toBe(false);
    expect(r.rows.at(-1)!.hcs).toBe("unverified (owner)");
    expect(r.ok).toBe(true);
    expect(verifyEvents({ ...base(), events: [i.events.at(-1)!] }).ok).toBe(false); // nothing verified
  });
  it("counts Settled/Matured/Liquidated without failing", () => {
    const i = base();
    i.events.push(ev("Settled", "400.0", { period: 7n, id: 1n, receiverPnl: 5n }), ev("Matured", "401.0", { id: 1n }), ev("Liquidated", "402.0", { id: 2n, account: HEDGER, period: 7n }));
    const r = verifyEvents(i);
    expect(r.ok).toBe(true);
    expect(r.unlinked).toEqual({ Deposited: 1, Settled: 1, Matured: 1, Liquidated: 1 });
  });
  it("skips opens by other takers; empty input fails", () => {
    const i = base(); i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, taker: "0x" + "cc".repeat(20) });
    expect(verifyEvents(i).skipped).toBe(1);
    expect(verifyEvents({ ...base(), events: [] }).ok).toBe(false);
  });

  describe("chain identity (review I1, I2)", () => {
    const OTHER = "0x" + "cc".repeat(20);
    it("an open by another taker is not ours: counted, never PASS, never FAIL", () => {
      const i = base(); i.events = [i.events[1]!]; i.events[0] = ev("Opened", "131.0", { ...i.events[0]!.args, taker: OTHER });
      const r = verifyEvents(i);
      expect(r.skipped).toBe(1);
      expect(r.rows).toEqual([]);
      expect(r.ok).toBe(false); // nothing verified
    });
    it("a front-run open citing the hedger's HEDGE DECISION does not PASS, and does not consume the DECISION", () => {
      const i = base();
      i.events.splice(1, 0, ev("Opened", "130.5", { ...i.events[1]!.args, id: 9n, taker: OTHER }));
      const r = verifyEvents(i);
      expect(r.skipped).toBe(1);
      expect(r.rows.filter((x) => x.event === "Opened").map((x) => [x.ts, x.status])).toEqual([["131.0", "pass"]]);
      expect(r.ok).toBe(true);
    });
    it("a pause by someone other than the MM is unverified (owner) whatever its seq, and does not use the DECISION", () => {
      const i = base();
      i.events.splice(2, 0, ev("PausedSet", "140.5", { paused: true, by: "0x" + "ee".repeat(20), decisionSeq: 13n }));
      const r = verifyEvents(i);
      expect(r.rows.filter((x) => x.event === "PausedSet").map((x) => [x.hcs, x.status])).toEqual([["unverified (owner)", "unverified"], ["DECISION #13", "pass"]]);
      expect(r.ok).toBe(true);
    });
    it("a pause by the MM with a bad link fails", () => {
      const i = base(); i.events[2] = ev("PausedSet", "141.0", { paused: true, by: MM, decisionSeq: 12n });
      expect(verifyEvents(i).rows[2]!.notes.join()).toMatch(/DECISION is hedger HEDGE, expected market-maker PAUSE/);
    });
    it("Opened.mm and QUOTE.mm must be the MM", () => {
      const i = base();
      i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, mm: OTHER });
      const q = quoteMsg(10, "80000000000000000", 0); q.quote.mm = OTHER;
      i.quotes.set(11n, entry(11, "120.0", q)[1]);
      const notes = verifyEvents(i).rows[1]!.notes.join();
      expect(notes).toMatch(/opened against mm 0xcc.*not the MM/);
      expect(notes).toMatch(/QUOTE #11 names mm 0xcc.*not the MM/);
    });
  });

  it("FAIL when the HEDGE DECISION names another quote nonce, or none (M3)", () => {
    const i = base();
    i.decisions.set(12n, entry(12, "130.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11, nonce: "2" }))[1]);
    expect(verifyEvents(i).rows[1]!.notes).toEqual(["nonce differs from QUOTE #11"]);
    i.decisions.set(12n, entry(12, "130.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11 }))[1]);
    expect(verifyEvents(i).rows[1]!.notes).toEqual(["DECISION lacks action.nonce"]);
  });
  it("allows the same approveLarge twice for one SCHEDULE DECISION (schedule + approve-direct), not a different one (M5)", () => {
    const i = base();
    i.events.splice(4, 0, ev("LargeApproved", "152.0", { ...i.events[3]!.args }));
    expect(verifyEvents(i).rows[4]!.status).toBe("pass");
    i.events[4] = ev("LargeApproved", "152.0", { ...i.events[3]!.args, maxNotional: 50_000_000_000n });
    expect(verifyEvents(i).rows[4]!.notes).toContain("DECISION #14 already used by an earlier tx");
  });
  it("an undecodable message (msg null) or a RATE in the decisions map counts as missing (M6)", () => {
    const i = base();
    i.rates.set(3n, { seq: 3n, consensusTs: "100.0", payer: BENCH_ID, msg: null });
    i.decisions.set(13n, entry(13, "140.0", { kind: "RATE", agent: "benchmark", period: 6, aprBenchmark: 0.11, status: "OK", venues: [] }, MM_ID)[1]);
    const r = verifyEvents(i);
    expect(r.rows[0]!.notes).toEqual(["RATE #3 missing"]);
    expect(r.rows[2]!.notes).toEqual(["DECISION #13 missing"]);
  });

  it("FAIL when the SCHEDULE DECISION names a taker other than the hedger, even if the event matches it", () => {
    const i = base();
    const OTHER = "0x" + "cc".repeat(20);
    i.decisions.set(14n, entry(14, "150.0", decision("hedger", "SCHEDULE", { notional: 60000, taker: OTHER }))[1]);
    i.events[3] = ev("LargeApproved", "151.0", { ...i.events[3]!.args, taker: OTHER });
    expect(verifyEvents(i).rows[3]!.notes).toEqual([`SCHEDULE taker ${OTHER} is not the hedger ${HEDGER}`]);
  });
  it("a repeated identical approval is already used once a hedger open landed in between", () => {
    const i = base();
    // LargeApproved at 151 (seq 14), then a hedger open at 160 (fresh HEDGE #15 on QUOTE #11), then the same approval again.
    i.decisions.set(15n, entry(15, "155.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11, nonce: "1" }))[1]);
    i.events.splice(4, 0,
      ev("Opened", "160.0", { ...i.events[1]!.args, id: 2n, decisionSeq: 15n }),
      ev("LargeApproved", "161.0", { ...i.events[3]!.args }));
    const r = verifyEvents(i);
    expect(r.rows[4]!.status).toBe("pass");
    expect(r.rows[5]!.notes).toContain("DECISION #14 already used by an earlier tx");
    expect(r.warnings).toEqual([]);
  });
});
