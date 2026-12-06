import { describe, expect, it } from "vitest";
import { buildFeed } from "@/lib/feed";

const env = { v: 1, ts: 0, nonce: "n" };
const rate = (seq: number, ts: string, apr: number | null, status = "OK", outlier = false) => ({
  seq: BigInt(seq), consensusTs: ts, payer: "0.0.2",
  msg: { ...env, kind: "RATE", agent: "benchmark", period: 100 + seq, aprBenchmark: apr, status, venues: [{ id: "binance", apr: outlier ? -3 : 0.1, intervalH: 8, ageS: 5, outlier, stale: false }] },
});
const dec = (seq: number, agent: string, decision: string, over: Record<string, unknown> = {}) => ({
  seq: BigInt(seq), consensusTs: `${1000 + seq}.0`, payer: "0.0.3",
  msg: { ...env, kind: "DECISION", agent, decision, inputsHash: "0x" + "0".repeat(64), quant: { clamped: null }, llm: null, policy: { ok: true, checks: [] }, action: {}, ...over },
});
const raw = {
  mirror: "https://m", topics: { rate: "0.0.10", quotes: "0.0.11", decisions: "0.0.12", news: "0.0.13" },
  rate: [rate(1, "1.0", 0.1), rate(2, "2.0", 0.11, "OK", true), rate(3, "3.0", null, "DEGRADED")],
  quotes: [], news: [],
  decisions: [
    dec(5, "market-maker", "QUOTE", { quant: { clamped: "spreadMultiplier" }, llm: { model: "m", regime: "calm", fallback: false, proposed: { spreadMultiplier: 0.1 }, applied: { spreadMultiplier: 1 }, reason: "insiders" } }),
    dec(6, "hedger", "SKIP", { policy: { ok: false, checks: [{ name: "stale-rate", ok: false }] } }),
  ],
  events: [], chain: { fresh: true, lastPeriod: 102n, paused: false, liveSwaps: 2, mmInventory: 10_000_000_000n },
};

describe("buildFeed", () => {
  it("takes the latest message per panel and posted-rate history", () => {
    const f = buildFeed(raw as any, false);
    expect(f.rate).toMatchObject({ seq: 3, status: "DEGRADED", apr: null, link: "https://m/api/v1/topics/0.0.10/messages/3" });
    expect(f.rateHistory).toEqual([{ period: 101, apr: 0.1 }, { period: 102, apr: 0.11 }]);
    expect(f.mm).toMatchObject({ seq: 5, clamped: "spreadMultiplier", regime: "calm" });
    expect(f.hedger).toMatchObject({ seq: 6, failedChecks: ["stale-rate"] });
    expect(f.chain).toEqual({ fresh: true, lastPeriod: 102, paused: false, liveSwaps: 2, mmInventory: 10_000 });
  });
  it("collects refusals: clamps, failed checks, outliers, degraded", () => {
    const what = buildFeed(raw as any, false).refusals.map((r) => r.what);
    expect(what).toEqual(expect.arrayContaining([
      expect.stringMatching(/clamped spreadMultiplier 0.1 → 1/), expect.stringMatching(/SKIP: stale-rate/),
      expect.stringMatching(/binance flagged outlier/), expect.stringMatching(/DEGRADED/),
    ]));
  });
  it("produces JSON-safe output (no bigint)", () => {
    expect(() => JSON.stringify(buildFeed(raw as any, false))).not.toThrow();
  });
});

describe("buildFeed events", () => {
  it("summarises events with nested bigints (CapsSet tuple, Deposited) without throwing", () => {
    const events = [
      { name: "CapsSet", args: { caps: [10n, 20n] }, timestamp: "5.0", txHash: "0xaa" },
      { name: "Deposited", args: { account: "0x01", amount: 5_000_000n }, timestamp: "6.0", txHash: "0xbb" },
      { name: "Opened", args: { id: 7n, takerSide: 0n, notional: 10_000_000_000n, fixedAprWad: 120_000_000_000_000_000n, decisionSeq: 9n }, timestamp: "7.0", txHash: "0xcc" },
    ];
    const f = buildFeed({ ...raw, events } as any, false);
    expect(() => JSON.stringify(f)).not.toThrow();
    expect(f.events.map((e) => e.summary)).toEqual([
      "#7 RECEIVER 10,000 fUSD @ 12.00% (decision #9)",
      '{"account":"0x01","amount":5000000}',
      '{"caps":["10","20"]}',
    ]);
    expect(f.events[0]!.link).toBe("https://m/api/v1/contracts/results/0xcc");
    expect(f.events[0]!.hashscan).toBe("https://hashscan.io/testnet/transaction/7.0");
  });
});
