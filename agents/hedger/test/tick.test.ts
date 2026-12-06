import { describe, expect, it, vi } from "vitest";
import { MessageTooLarge } from "@fixpoint/shared";
import { makeOpen, makeSubmitDecision, pendingScheduleFrom, SCHEDULE_WAIT_S, parseSeedHistory, tick, type HedgerDeps } from "../src/main";
import type { HedgeDecision } from "../src/decide";

const decision = (type: "open" | "schedule" | null): HedgeDecision => ({
  decision: { kind: "DECISION", agent: "hedger", decision: type === "open" ? "HEDGE" : type === "schedule" ? "SCHEDULE" : "SKIP", inputsHash: "0x" + "0".repeat(64), quant: {}, llm: null, policy: { ok: true, checks: [] }, action: {} },
  action: type === "open" ? { type: "open", best: { quote: {} as any, sig: "0x", quoteSeq: 1n, decisionSeq: 1 }, notionalUnits: 5n } : type === "schedule" ? { type: "schedule", notionalUnits: 9n } : null,
});
const deps = (type: "open" | "schedule" | null, over: Partial<HedgerDeps> = {}): HedgerDeps => ({
  gather: async () => ({ state: {} as any, input: "x" }), perceive: async () => ({ raw: null, error: null }), decide: () => decision(type),
  submitDecision: vi.fn(async () => 31n), open: vi.fn(async () => "0xopen"), schedule: vi.fn(async () => "0.0.777"), log: () => {}, ...over,
});

describe("hedger tick", () => {
  it("HEDGE: open(…, decisionSeq) only after the DECISION seq exists", async () => {
    const order: string[] = [];
    const d = deps("open", { submitDecision: vi.fn(async () => { order.push("hcs"); return 31n; }), open: vi.fn(async () => { order.push("open"); return "0xopen"; }) });
    await tick(d, { pendingScheduleUntil: 0 });
    expect(d.open).toHaveBeenCalledWith(expect.anything(), 5n, 31n);
    expect(order).toEqual(["hcs", "open"]);
  });
  it("HCS failure → no open, no schedule", async () => {
    for (const type of ["open", "schedule"] as const) {
      const d = deps(type, { submitDecision: vi.fn(async () => { throw new Error("x"); }) });
      await tick(d, { pendingScheduleUntil: 0 });
      expect(d.open).not.toHaveBeenCalled();
      expect(d.schedule).not.toHaveBeenCalled();
    }
  });
  it("a fitDecision throw (DECISION does not fit / fails the schema) → no action", async () => {
    const submit = vi.fn(async () => ({ seq: 40n }));
    const bad = decision("open");
    bad.decision.llm = { model: "m", regime: "calm", fallback: false, proposed: {}, applied: { cvarLimit: NaN }, reason: "r" }; // applied NaN is a bug: schema rejects it
    const d = deps("open", { decide: () => bad, submitDecision: makeSubmitDecision(submit) });
    const logs: string[] = [];
    d.log = (e) => logs.push(e);
    await tick(d, { pendingScheduleUntil: 0 });
    expect(submit).not.toHaveBeenCalled();
    expect(d.open).not.toHaveBeenCalled();
    expect(logs).toContain("hcs_failed_no_action");
  });
  it("makeSubmitDecision wraps the envelope, fits it and returns the HCS seq", async () => {
    const submit = vi.fn(async (_m: unknown) => ({ seq: 41n }));
    expect(await makeSubmitDecision(submit)(decision("open").decision)).toBe(41n);
    expect(submit.mock.calls[0]![0]).toMatchObject({ v: 1, kind: "DECISION", agent: "hedger", decision: "HEDGE" });
    const tooBig = vi.fn(async () => { throw new MessageTooLarge("x"); });
    await expect(makeSubmitDecision(tooBig)(decision("open").decision)).rejects.toThrow();
  });
  it("a zero or missing sequence number → no open, no schedule (never act with decisionSeq 0)", async () => {
    for (const type of ["open", "schedule"] as const) {
      const d = deps(type, { submitDecision: vi.fn(async () => 0n) });
      await tick(d, { pendingScheduleUntil: 0 });
      expect(d.open).not.toHaveBeenCalled();
      expect(d.schedule).not.toHaveBeenCalled();
    }
  });
  it("SKIP still publishes the DECISION but takes no action", async () => {
    const d = deps(null);
    await tick(d, { pendingScheduleUntil: 0 });
    expect(d.submitDecision).toHaveBeenCalledTimes(1);
    expect(d.open).not.toHaveBeenCalled();
    expect(d.schedule).not.toHaveBeenCalled();
  });
  it("SCHEDULE creates one schedule and waits before creating another", async () => {
    const d = deps("schedule");
    const s = { pendingScheduleUntil: 0 };
    await tick(d, s, 1000);
    await tick(d, s, 1010);
    expect(d.schedule).toHaveBeenCalledTimes(1);
    expect(d.schedule).toHaveBeenCalledWith(9n, 31n);
    expect(d.submitDecision).toHaveBeenCalledTimes(1); // no duplicate SCHEDULE DECISION while waiting
    expect(s.pendingScheduleUntil).toBeGreaterThan(1010);
  });
  it("a failed schedule does not start the wait; an open revert is logged, not thrown", async () => {
    const s = { pendingScheduleUntil: 0 };
    await tick(deps("schedule", { schedule: vi.fn(async () => { throw new Error("boom"); }) }), s, 1000);
    expect(s.pendingScheduleUntil).toBe(0);
    const logs: string[] = [];
    await tick(deps("open", { open: vi.fn(async () => { throw new Error("reverted"); }), log: (e) => logs.push(e) }), s);
    expect(logs).toContain("open_reverted");
  });
});

describe("parseSeedHistory", () => {
  it("accepts a bare array or {apr: [...]} and rejects anything non-finite", () => {
    expect(parseSeedHistory([0.1, 0.2])).toEqual([0.1, 0.2]);
    expect(parseSeedHistory({ apr: [0.3], from: "x" })).toEqual([0.3]);
    expect(parseSeedHistory({ apr: [0.3, "x"] })).toEqual([]);
    expect(parseSeedHistory(null)).toEqual([]);
  });
});

describe("makeOpen (margin top-up only after a HEDGE DECISION, D13 amendment)", () => {
  const best = { quote: {} as any, sig: "0x", quoteSeq: 1n, decisionSeq: 1 };
  it("tops up, then opens with the DECISION seq", async () => {
    const order: string[] = [];
    const open = makeOpen(async () => { order.push("topup"); return 5n; }, async (_b, u, seq) => { order.push(`open ${u} ${seq}`); return "0xh"; }, () => {});
    expect(await open(best, 7n, 31n)).toBe("0xh");
    expect(order).toEqual(["topup", "open 7 31"]);
  });
  it("a failed top-up is logged and the open is still attempted (the contract enforces IM)", async () => {
    const logs: string[] = [];
    const send = vi.fn(async () => "0xh");
    const open = makeOpen(async () => { throw new Error("AMOUNT_EXCEEDS_ALLOWANCE"); }, send, (e) => logs.push(e));
    expect(await open(best, 7n, 31n)).toBe("0xh");
    expect(send).toHaveBeenCalledWith(best, 7n, 31n);
    expect(logs).toContain("topup_failed");
  });
});

describe("pendingScheduleFrom (restart does not re-schedule while a co-sign is pending)", () => {
  const dec = (seq: number, tsS: number, decision: string, agent = "hedger", payer = "0.0.9") =>
    ({ seq: BigInt(seq), consensusTs: `${tsS}.5`, payer, msg: { kind: "DECISION", agent, decision } }) as any;
  it("uses the newest hedger SCHEDULE paid by the hedger account", () => {
    const es = [dec(1, 1000, "SCHEDULE"), dec(2, 1500, "SCHEDULE"), dec(3, 1600, "QUOTE", "market-maker", "0.0.4"), dec(4, 1700, "SCHEDULE", "hedger", "0.0.666")];
    expect(pendingScheduleFrom(es, "0.0.9", 1600)).toBe(1500 + SCHEDULE_WAIT_S);
  });
  it("an expired wait or no SCHEDULE gives 0", () => {
    expect(pendingScheduleFrom([dec(1, 1000, "SCHEDULE")], "0.0.9", 1000 + SCHEDULE_WAIT_S)).toBe(0);
    expect(pendingScheduleFrom([dec(1, 1000, "HEDGE")], "0.0.9", 1001)).toBe(0);
    expect(pendingScheduleFrom([], "0.0.9", 1)).toBe(0);
  });
});
