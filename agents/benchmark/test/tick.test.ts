import { describe, expect, it, vi } from "vitest";
import { aprToWad } from "@fixpoint/shared";
import { dryRunIo, tick, type Deps, type LoopState } from "../src/main";
import { runKeeper, type KeeperCursor } from "../src/keeper";
import type { NewsEvent } from "../src/demo";
import { FakeChain } from "./helpers/fake-chain";

const NOW = 1_765_000_000;
const PERIOD = Math.floor(NOW / 300);
/** Explicit params: tests must not depend on the shared MAD_FLOOR_APR default (W0 is changing it). */
const PARAMS = { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const r = (id: string, apr = 0.1095) => ({ id, ratePerInterval: apr / 1095, intervalH: 8, asOfS: NOW - 5 });
const three = (apr = 0.1095) => [r("binance", apr), r("bybit", apr), r("okx", apr)];

function deps(chain: FakeChain, over: Partial<Deps> = {}, cursor: KeeperCursor = { next: null }): Deps {
  return {
    now: () => NOW, periodSeconds: 300, demoMode: false, params: PARAMS,
    fetchReadings: async () => ({ readings: three(), errors: {} }),
    readNews: async () => [],
    readPosted: () => chain.readPosted(),
    submitRate: vi.fn(async () => 77n),
    postRate: vi.fn(async (p, _seq) => { chain.post(p.period, p.aprWad); return "0xtx"; }),
    settleDue: vi.fn(() => runKeeper(chain, cursor, () => {})),
    readMaxJumpWad: vi.fn(async () => aprToWad(0.5)),
    log: () => {},
    ...over,
  };
}
const state = (): LoopState => ({ lastPosted: null, lastPostedPeriod: null, pendingJump: null });
const halt = (): NewsEvent => ({ atS: NOW - 5, msg: { type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900 } });
const inject = (venue: string, apr: number, atS = NOW - 5): NewsEvent => ({ atS, msg: { type: "INJECT", venue, apr, ttlS: 600 } });

describe("tick (rule 2)", () => {
  it("submits RATE first, then posts with that sequence number", async () => {
    const order: string[] = [];
    const chain = new FakeChain();
    const d = deps(chain, { submitRate: vi.fn(async () => { order.push("hcs"); return 77n; }), postRate: vi.fn(async (p) => { order.push("tx"); chain.post(p.period, p.aprWad); return "0xtx"; }) });
    const s = state();
    await tick(d, s);
    expect(order).toEqual(["hcs", "tx"]);
    expect(d.postRate).toHaveBeenCalledWith({ period: PERIOD, aprWad: expect.any(BigInt), jump: false }, 77n);
    expect(s.lastPostedPeriod).toBe(PERIOD);
    expect(chain.settledLog).toEqual([PERIOD]);
  });
  it("takes no action when the HCS submit fails, but the keeper still settles (settle has no decision link)", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.1));
    const d = deps(chain, { submitRate: vi.fn(async () => { throw new Error("BUSY"); }) });
    const s = state();
    await tick(d, s);
    expect(d.postRate).not.toHaveBeenCalled();
    expect(s.lastPostedPeriod).toBe(PERIOD - 1); // from the chain, not from a post
    expect(chain.settledLog).toEqual([PERIOD - 1]);
  });
  it("does not record a post that reverted (state comes from the chain)", async () => {
    const chain = new FakeChain();
    const d = deps(chain, { postRate: vi.fn(async () => { throw new Error("execution reverted with custom error 'StaleRate()'"); }) });
    const s = state();
    await tick(d, s);
    expect(s.lastPostedPeriod).toBeNull();
    expect(chain.settledLog).toEqual([]);
  });
  it("a halted benchmark submits and posts nothing, clears its pending jump, and still settles", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.1));
    const d = deps(chain, { demoMode: true, readNews: async () => [halt()] });
    const s = { ...state(), pendingJump: -0.8 };
    await tick(d, s);
    expect(d.submitRate).not.toHaveBeenCalled();
    expect(d.postRate).not.toHaveBeenCalled();
    expect(s.pendingJump).toBeNull();
    expect(chain.settledLog).toEqual([PERIOD - 1]);
  });
  it("fewer than 3 venues → DEGRADED RATE is written, no post (fail closed)", async () => {
    const d = deps(new FakeChain(), { fetchReadings: async () => ({ readings: three().slice(0, 2), errors: { okx: "timeout" } }) });
    await tick(d, state());
    expect(d.submitRate).toHaveBeenCalledWith(expect.objectContaining({ status: "DEGRADED", aprBenchmark: null }));
    expect(d.postRate).not.toHaveBeenCalled();
  });
  it("ignores NEWS outside demo mode (never reads it)", async () => {
    const readNews = vi.fn(async () => [halt()]);
    const d = deps(new FakeChain(), { readNews });
    await tick(d, state());
    expect(readNews).not.toHaveBeenCalled();
    expect(d.postRate).toHaveBeenCalled();
  });
  it("a chain read failure means no RATE and no post (the jump guard needs the on-chain last rate)", async () => {
    const d = deps(new FakeChain(), { readPosted: async () => { throw new Error("rpc down"); } });
    await tick(d, state());
    expect(d.submitRate).not.toHaveBeenCalled();
    expect(d.postRate).not.toHaveBeenCalled();
  });
  it("a NEWS read failure in demo mode is 'no injections' for this tick", async () => {
    const logs: string[] = [];
    const d = deps(new FakeChain(), { demoMode: true, readNews: async () => { throw new Error("mirror 503"); }, log: (e) => logs.push(e) });
    await tick(d, state());
    expect(logs).toContain("news_unavailable");
    expect(d.postRate).toHaveBeenCalled();
  });
});

describe("tick: chain desync (I1)", () => {
  it("postRate lands but throws (wait timeout): the next tick does not re-post P and settles the right period", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.1)); await chain.settle(PERIOD - 1);
    const cursor: KeeperCursor = { next: null };
    const postRate = vi.fn(async (p: { period: number; aprWad: bigint }) => { chain.post(p.period, p.aprWad); throw new Error("timeout waiting for receipt"); });
    const d = deps(chain, { postRate }, cursor);
    const s = state();
    await tick(d, s);
    expect(s.lastPostedPeriod).toBe(PERIOD); // resynced from lastPeriod()/getRate()
    expect(chain.settledLog).toEqual([PERIOD - 1, PERIOD]);
    await tick({ ...d, now: () => NOW + 60 }, s);
    expect(postRate).toHaveBeenCalledTimes(1); // P is not re-posted
    // next period: posts P+1 and settles it, in order
    const d2 = { ...d, now: () => NOW + 300, postRate: vi.fn(async (p: { period: number; aprWad: bigint }) => { chain.post(p.period, p.aprWad); return "0xtx"; }) };
    await tick(d2, s);
    expect(d2.postRate).toHaveBeenCalledWith(expect.objectContaining({ period: PERIOD + 1 }), 77n);
    expect(chain.settledLog).toEqual([PERIOD - 1, PERIOD, PERIOD + 1]);
  });
  it("restarts from chain state with empty memory (no re-post of the current period)", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD, aprToWad(0.1095));
    const d = deps(chain);
    await tick(d, state());
    expect(d.postRate).not.toHaveBeenCalled();
    expect(chain.settledLog).toEqual([PERIOD]);
  });
});

describe("tick: jumps", () => {
  it("JUMP_PENDING then JUMP_CONFIRMED posts through postRateJump (jump: true)", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.1));
    const statuses: string[] = [];
    const d = deps(chain, {
      fetchReadings: async () => ({ readings: three(-0.8), errors: {} }),
      submitRate: vi.fn(async (b) => { statuses.push(b.status); return BigInt(statuses.length); }),
    });
    const s = state();
    await tick(d, s);
    expect(statuses).toEqual(["JUMP_PENDING"]);
    expect(d.postRate).not.toHaveBeenCalled();
    await tick({ ...d, now: () => NOW + 60 }, s);
    expect(statuses).toEqual(["JUMP_PENDING", "JUMP_CONFIRMED"]);
    expect(d.postRate).toHaveBeenCalledWith({ period: PERIOD, aprWad: aprToWad(-0.8), jump: true }, 2n);
  });
  it("an INJECT that moves the median past maxJump gives JUMP_PENDING and no post", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.11));
    const dispersed = [r("binance", 0.10), r("bybit", 0.12), r("okx", 0.70), r("hyperliquid", 0.72)];
    const base = { fetchReadings: async () => ({ readings: dispersed, errors: {} }), demoMode: true };
    const clean = deps(chain, base);
    const statuses: string[] = [];
    const d = deps(chain, { ...base, readNews: async () => [inject("binance", 2.0)], submitRate: vi.fn(async (b) => { statuses.push(b.status); return 5n; }) });
    await tick(d, state());
    expect(statuses).toEqual(["JUMP_PENDING"]);
    expect(d.postRate).not.toHaveBeenCalled();
    // control: without the INJECT the same market is an OK post
    await tick(clean, state());
    expect(clean.postRate).toHaveBeenCalled();
  });
  it("an INJECT into a tight 3-venue market is rejected as an outlier: DEGRADED, no post", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.11));
    const d = deps(chain, { demoMode: true, readNews: async () => [inject("binance", -3)] });
    await tick(d, state());
    expect(d.submitRate).toHaveBeenCalledWith(expect.objectContaining({ status: "DEGRADED" }));
    expect(d.postRate).not.toHaveBeenCalled();
  });
  it("on a JumpTooLarge revert it re-reads the chain cap and logs a jump_cap_mismatch error", async () => {
    const chain = new FakeChain();
    chain.post(PERIOD - 1, aprToWad(0.1));
    const logs: [string, Record<string, unknown> | undefined][] = [];
    const d = deps(chain, {
      fetchReadings: async () => ({ readings: three(0.5), errors: {} }),
      postRate: vi.fn(async () => { throw new Error("execution reverted with custom error 'JumpTooLarge(400000000000000000, 300000000000000000)'"); }),
      readMaxJumpWad: vi.fn(async () => aprToWad(0.3)),
      log: (e, x) => logs.push([e, x]),
    });
    await tick(d, state());
    expect(d.readMaxJumpWad).toHaveBeenCalled();
    const m = logs.find(([e]) => e === "jump_cap_mismatch");
    expect(m?.[1]).toMatchObject({ level: "error", chainMaxJumpWad: aprToWad(0.3), agentMaxJumpApr: 0.5 });
  });
});

describe("tick: balance", () => {
  it("warns when the benchmark account holds less than 20 HBAR", async () => {
    const logs: string[] = [];
    await tick(deps(new FakeChain(), { balanceWeibars: async () => 5n * 10n ** 18n, log: (e) => logs.push(e) }), state());
    expect(logs).toContain("low_balance");
    const ok: string[] = [];
    await tick(deps(new FakeChain(), { balanceWeibars: async () => 50n * 10n ** 18n, log: (e) => ok.push(e) }), state());
    expect(ok).not.toContain("low_balance");
  });
});

describe("dry run", () => {
  it("encodes the full RATE message (schema + 1024-byte check) and never touches the network", async () => {
    const lines: [string, Record<string, unknown> | undefined][] = [];
    const d = deps(new FakeChain(), { ...dryRunIo((e, data) => lines.push([e, data])) });
    const s = state();
    await tick(d, s);
    expect(lines.find(([e]) => e === "dry_run_rate")?.[1]?.bytes).toBeGreaterThan(100);
    expect(lines.some(([e]) => e === "dry_run_post")).toBe(true);
    expect(s.lastPostedPeriod).toBe(PERIOD);
    await tick({ ...d, now: () => NOW + 60 }, s);
    expect(lines.filter(([e]) => e === "dry_run_post")).toHaveLength(1); // once per period, like the chain
  });
  it("a message that fails the schema is an HCS failure: no post", async () => {
    const postRate = vi.fn(async () => "x");
    const d = deps(new FakeChain(), { ...dryRunIo(() => {}), postRate, fetchReadings: async () => ({ readings: [r("binance"), r("bybit"), r("a-venue-id-longer-than-16")], errors: {} }) });
    await tick(d, state());
    expect(postRate).not.toHaveBeenCalled();
  });
});
