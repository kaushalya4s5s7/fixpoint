import { describe, expect, it } from "vitest";
import { mockReplay } from "@/lib/mock";
import { pauseRuns, regimeChanges, replayRows } from "@/lib/replay";

describe("replay view model", () => {
  const file = mockReplay();
  const rows = replayRows(file);
  it("maps every period to a chart row (APR in %, label in UTC)", () => {
    expect(rows).toHaveLength(file.periods.length);
    const p = file.periods[0]!;
    expect(rows[0]).toMatchObject({ i: 0, apr: p.apr === null ? null : p.apr * 100, passive: p.passive.pnl, agent: p.agent.pnl, passiveInv: p.passive.inv, agentInv: p.agent.inv });
    expect(rows[0]!.t).toBe(new Date(p.ts * 1000).toISOString().slice(5, 13).replace("T", " "));
  });
  it("groups contiguous PAUSE periods into shaded runs", () => {
    const r = [{ decision: "QUOTE" }, { decision: "PAUSE" }, { decision: "PAUSE" }, { decision: "QUOTE" }, { decision: "PAUSE" }].map((x, i) => ({ ...rows[0]!, i, t: `t${i}`, decision: x.decision }));
    expect(pauseRuns(r)).toEqual([{ from: "t1", to: "t2" }, { from: "t4", to: "t4" }]);
  });
  it("marks a regime change only where the regime differs from the previous period", () => {
    const r = ["calm", "calm", "stressed", "stressed", "panic", null, "calm"].map((g, i) => ({ ...rows[0]!, i, t: `t${i}`, regime: g }));
    expect(regimeChanges(r)).toEqual([{ t: "t2", regime: "stressed" }, { t: "t4", regime: "panic" }, { t: "t6", regime: "calm" }]);
  });
  it("mock replay has a PAUSE and is clearly labelled", () => {
    expect(file.periods.some((p) => p.agent.decision === "PAUSE")).toBe(true);
    expect(file.hash).toMatch(/^MOCK/);
  });
});

describe("isReplayFile", () => {
  it("accepts the replay shape and rejects anything else", async () => {
    const { isReplayFile } = await import("@/lib/replay");
    expect(isReplayFile(mockReplay())).toBe(true);
    for (const bad of [null, [], {}, { ...mockReplay(), periods: "x" }, { ...mockReplay(), summary: {} }, { ...mockReplay(), hash: 1 },
      { ...mockReplay(), periods: [{ ts: 1 }] }, { ...mockReplay(), meta: { ...mockReplay().meta, venues: "binance" } }]) {
      expect(isReplayFile(bad)).toBe(false);
    }
  });
});

describe("replay decomposition (W6 D30)", () => {
  const D = {
    passiveIsFreshPnl: 37.4, passiveNoPostNoTradePnl: 23.5, failClosedCost: 14, quantSkewSigma: 0.6, agentQuantOnlyPnl: 24.1,
    agentTapePnl: 96.4, llmContribution: 72.3, agentAlwaysWidePnl: 91, agentAlwaysWideMaxDrawdown: 4.78, llmTimingOverAlwaysWide: 5.4,
  };
  it("accepts a file with or without a decomposition, rejects a malformed one, and feeds the always-wide tiles", async () => {
    const { alwaysWideTiles, isReplayFile } = await import("@/lib/replay");
    const base = mockReplay();
    const withD = { ...base, summary: { ...base.summary, decomposition: D } };
    expect(isReplayFile(withD)).toBe(true);
    expect(isReplayFile({ ...base, summary: { ...base.summary, decomposition: { ...D, agentTapePnl: null, llmContribution: null, llmTimingOverAlwaysWide: null } } })).toBe(true);
    expect(isReplayFile({ ...base, summary: { ...base.summary, decomposition: { ...D, agentAlwaysWideMaxDrawdown: "x" } } })).toBe(false);
    expect(isReplayFile({ ...base, summary: { ...base.summary, decomposition: 1 } })).toBe(false);
    expect(alwaysWideTiles(withD.summary)).toEqual({ timing: 5.4, wideMaxDrawdown: 4.78 });
    expect(alwaysWideTiles(base.summary)).toBeNull();
  });
});
