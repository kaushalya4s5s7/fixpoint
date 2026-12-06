import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { quoteDomain, quoteToWire, signQuote, type Quote, type TopicEntry } from "@fixpoint/shared";
import { buildHedgeState, rateFreshness, trimRates, type ChainReads, type HedgeConfig } from "../src/state";

const NOW = 1_765_000_000;
const rate = (seq: number, period: number, status: "OK" | "DEGRADED" | "JUMP_PENDING" | "JUMP_CONFIRMED", tsS: number, apr: number | null = 0.1): TopicEntry =>
  ({ seq: BigInt(seq), consensusTs: `${tsS}.000000001`, payer: "0.0.2", msg: { v: 1, ts: 0, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: status === "DEGRADED" ? null : apr, venues: [], status } }) as TopicEntry;

describe("rateFreshness", () => {
  it("fresh when the newest RATE is OK and recent", () => {
    expect(rateFreshness([rate(1, 1, "OK", NOW - 30)], NOW, 120)).toEqual({ fresh: true, latestAt: NOW - 30 });
  });
  it("a newer DEGRADED or JUMP_PENDING RATE makes it stale, and does not refresh latestAt", () => {
    for (const st of ["DEGRADED", "JUMP_PENDING"] as const) {
      const r = rateFreshness([rate(1, 1, "OK", NOW - 100), rate(2, 2, st, NOW - 5)], NOW, 120);
      expect(r).toEqual({ fresh: false, latestAt: NOW - 100 });
    }
  });
  it("JUMP_CONFIRMED counts; an old OK is stale; no RATE is stale", () => {
    expect(rateFreshness([rate(1, 1, "JUMP_CONFIRMED", NOW - 10)], NOW, 120).fresh).toBe(true);
    expect(rateFreshness([rate(1, 1, "OK", NOW - 121)], NOW, 120).fresh).toBe(false);
    expect(rateFreshness([], NOW, 120)).toEqual({ fresh: false, latestAt: 0 });
  });
});

describe("trimRates", () => {
  it("keeps only the last `lookback` periods (and always the newest entry)", () => {
    const cache = Array.from({ length: 10 }, (_, i) => rate(i + 1, i, "OK", NOW));
    const t = trimRates(cache, 3);
    expect(t.map((e) => (e.msg as any).period)).toEqual([7, 8, 9]);
    expect(t.at(-1)!.seq).toBe(10n);
    expect(trimRates(cache, 100)).toHaveLength(10);
  });
});

const mm = ethers.Wallet.createRandom();
const me = "0x" + "bb".repeat(20);
const domain = quoteDomain(296, "0x" + "22".repeat(20));
const cfg: HedgeConfig = { MAX_DATA_AGE_S: 120, CARRY_NOTIONAL: 100_000, CVAR_LIMIT_APR: 0, HEDGE_PATHS: 100, HEDGE_SEED: 7, HEDGE_BLOCK: 4, HISTORY_LOOKBACK: 540, MIN_TRADE: 1000, LLM_MODEL: "m" };
const chain = (over: Partial<ChainReads> = {}): ChainReads => ({
  isFresh: true, lastPeriod: 100n, mm: mm.address, paused: false, largeAllowance: 0n, largeNotional: 50_000n * 10n ** 6n,
  swaps: [
    { receiver: me, payer: mm.address, notional: 3_000n * 10n ** 6n, live: true },
    { receiver: mm.address, payer: me, notional: 7n * 10n ** 6n, live: true },
    { receiver: me, payer: mm.address, notional: 9_000n * 10n ** 6n, live: false },
    { receiver: "0x" + "cc".repeat(20), payer: mm.address, notional: 1n, live: true },
  ],
  isNonceUsed: async () => false, ...over,
});
async function quoteEntry(seq: number): Promise<TopicEntry> {
  const q: Quote = { mm: mm.address, side: 0, fixedAprWad: 8n * 10n ** 16n, maxNotional: 10n ** 10n, tenorPeriods: 12n, startPeriod: 101n, expiry: BigInt(NOW + 60), nonce: 1n };
  return { seq: BigInt(seq), consensusTs: `${NOW}.0`, payer: "0.0.3", msg: { v: 1, ts: 0, nonce: "n", kind: "QUOTE", agent: "market-maker", decisionSeq: 4, quote: quoteToWire(q), sig: await signQuote(mm, domain, q) } } as TopicEntry;
}

describe("buildHedgeState", () => {
  it("assembles the state from rates, quotes and chain reads", async () => {
    const rates = [rate(1, 99, "OK", NOW - 400, 0.2), rate(2, 100, "OK", NOW - 20, 0.3), rate(3, 100, "OK", NOW - 10, 0.9)];
    const { state, input } = await buildHedgeState({ rates, quotes: [await quoteEntry(5)], chain: chain(), cfg, seed: [0.05], nowS: NOW, domain, hedgerAddress: me });
    expect(state).toMatchObject({ fresh: true, period: 100, mmPaused: false, alreadyHedged: 3_000, liveSwaps: 2, largeThreshold: 50_000, largeAllowance: 0, carryNotional: 100_000 });
    expect(state.history).toEqual([0.05, 0.2, 0.3]); // first OK reading per period
    expect(state.best?.quoteSeq).toBe(5n);
    expect(input).toContain('"bestFixedApr":0.08');
  });
  it("on-chain stale, a DEGRADED newest RATE, or paused flow through to the state", async () => {
    const ok = [rate(1, 100, "OK", NOW - 10)];
    expect((await buildHedgeState({ rates: ok, quotes: [], chain: chain({ isFresh: false }), cfg, seed: [], nowS: NOW, domain, hedgerAddress: me })).state.fresh).toBe(false);
    expect((await buildHedgeState({ rates: [...ok, rate(2, 101, "DEGRADED", NOW - 1)], quotes: [], chain: chain(), cfg, seed: [], nowS: NOW, domain, hedgerAddress: me })).state.fresh).toBe(false);
    expect((await buildHedgeState({ rates: ok, quotes: [], chain: chain({ paused: true }), cfg, seed: [], nowS: NOW, domain, hedgerAddress: me })).state.mmPaused).toBe(true);
  });
  it("a used nonce removes the quote", async () => {
    const { state } = await buildHedgeState({ rates: [rate(1, 100, "OK", NOW - 10)], quotes: [await quoteEntry(5)], chain: chain({ isNonceUsed: async () => true }), cfg, seed: [], nowS: NOW, domain, hedgerAddress: me });
    expect(state.best).toBeNull();
  });
});
