import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fundingSwapInterface, loadConfig, type Config } from "@fixpoint/shared";
import { assertIsMm, ensureMargin, loadSeed, makeGatherer, pauseOrigin, trimToPeriods, type Chain } from "../src/io";

const MM = "0x" + "aa".repeat(20);
const OWNER = "0x" + "bb".repeat(20);
const SWAP = "0x" + "cc".repeat(20);
const cfg = (over: Record<string, string> = {}): Config<"mm"> => loadConfig("mm", {
  HEDERA_NETWORK: "testnet", MIRROR_URL: "https://mirror.test", JSON_RPC_URL: "https://rpc.test",
  TOPIC_RATE: "0.0.1", TOPIC_QUOTES: "0.0.2", TOPIC_DECISIONS: "0.0.3", TOPIC_NEWS: "0.0.4",
  FUNDING_SWAP_ADDRESS: SWAP, FUSD_TOKEN_ID: "0.0.5", FUSD_EVM_ADDRESS: "0x" + "dd".repeat(20),
  MM_ID: "0.0.6", MM_KEY: "11".repeat(32), ...over,
});

// ---- mirror stubs ----
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const rateMsg = (period: number, status: string, apr: number | null) => ({
  v: 1, ts: 1, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: apr, status,
  venues: [{ id: "bybit", apr: 0.1, intervalH: 8, ageS: 1, outlier: false, stale: false }],
});
const mirrorMsg = (seq: number, tsS: number, msg: unknown) => ({ sequence_number: seq, consensus_timestamp: `${tsS}.000000001`, payer_account_id: "0.0.9", message: b64(msg) });
const pausedLog = (tsS: number, paused: boolean, by: string) => {
  const l = fundingSwapInterface.encodeEventLog("PausedSet", [paused, by, 7n]);
  return { timestamp: `${tsS}.000000002`, topics: l.topics, data: l.data, transaction_hash: "0x" + "ee".repeat(32) };
};
function mirror(o: { rates?: unknown[]; news?: unknown[]; logs?: unknown[] }) {
  const urls: string[] = [];
  const fetchFn = vi.fn(async (u: string | URL | Request) => {
    const url = String(u);
    urls.push(url);
    const body = url.includes("/topics/0.0.1/") ? { messages: o.rates ?? [], links: { next: null } }
      : url.includes("/topics/0.0.4/") ? { messages: [...(o.news ?? [])].reverse(), links: { next: null } }
      : url.includes("/results/logs") ? { logs: o.logs ?? [], links: { next: null } }
      : null;
    return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}
const chain = (over: Record<string, unknown> = {}): Chain => ({
  wallet: { address: MM },
  swap: {
    isFresh: async () => true, lastPeriod: async () => 100n, mmInventory: async () => 0n, mmNotionalPeriods: async () => 0n,
    getCaps: async () => ({ maxInventoryNotional: 500_000n * 10n ** 6n, maxDv01: 50_000n }), paused: async () => false, mm: async () => MM, ...over,
  },
  token: {},
  domain: {},
}) as unknown as Chain;

describe("loadSeed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mmseed-"));
  const file = (name: string, v: string) => { const p = path.join(dir, name); fs.writeFileSync(p, v); return p; };
  it("reads a bare array or { apr: [...] }", () => {
    expect(loadSeed(cfg({ SEED_HISTORY_FILE: file("a.json", "[0.1,0.2]") }))).toEqual([0.1, 0.2]);
    expect(loadSeed(cfg({ SEED_HISTORY_FILE: file("b.json", '{"apr":[0.3]}') }))).toEqual([0.3]);
  });
  it("missing file → [] (live history only)", () => {
    expect(loadSeed(cfg({ SEED_HISTORY_FILE: path.join(dir, "nope.json") }))).toEqual([]);
  });
  it("non-finite or non-number values → throws at start", () => {
    expect(() => loadSeed(cfg({ SEED_HISTORY_FILE: file("c.json", '[0.1,null]') }))).toThrow(/bad seed/);
    expect(() => loadSeed(cfg({ SEED_HISTORY_FILE: file("d.json", '{"apr":[0.1,"x"]}') }))).toThrow(/bad seed/);
    expect(() => loadSeed(cfg({ SEED_HISTORY_FILE: file("e.json", '{"x":1}') }))).toThrow(/bad seed/);
  });
});

describe("pauseOrigin", () => {
  const ev = (tsS: number, paused: boolean, by: string) => ({ name: "PausedSet", args: { paused, by }, timestamp: `${tsS}.5`, txHash: "0x" });
  it("MM's own pause: time and pausedByMm (address compare is case-insensitive)", () => {
    expect(pauseOrigin(ev(1000, true, MM.toUpperCase().replace("0X", "0x")), MM)).toEqual({ pausedSinceS: 1000, pausedByMm: true });
  });
  it("owner's pause → pausedByMm false", () => {
    expect(pauseOrigin(ev(1000, true, OWNER), MM)).toEqual({ pausedSinceS: 1000, pausedByMm: false });
  });
  it("no event, or the latest PausedSet is an unpause → unknown", () => {
    expect(pauseOrigin(null, MM)).toEqual({ pausedSinceS: null, pausedByMm: false });
    expect(pauseOrigin(ev(1000, false, MM), MM)).toEqual({ pausedSinceS: null, pausedByMm: false });
  });
});

describe("trimToPeriods", () => {
  it("keeps only entries of the newest n distinct periods (undecodable entries in that tail too)", () => {
    const e = (seq: number, period: number | null) => ({ seq: BigInt(seq), consensusTs: "1.0", payer: "", msg: period === null ? null : (rateMsg(period, "OK", 0.1) as never) });
    const xs = [e(1, 1), e(2, 1), e(3, 2), e(4, null), e(5, 3), e(6, 3)];
    expect(trimToPeriods(xs, 2).map((x) => x.seq)).toEqual([3n, 4n, 5n, 6n]);
    expect(trimToPeriods(xs, 10)).toHaveLength(6);
  });
});

describe("gather", () => {
  const nowS = 10_000;
  it("fresh when the chain is fresh and the latest usable RATE is recent", async () => {
    const { fetchFn } = mirror({ rates: [mirrorMsg(1, nowS - 30, rateMsg(1, "OK", 0.1))] });
    const g = await makeGatherer(cfg(), chain(), [0.05], fetchFn)(nowS);
    expect(g.state.fresh).toBe(true);
    expect(g.state.history).toEqual([0.05, 0.1]);
  });
  it("every message DEGRADED → not fresh, even with recent RATE messages and a fresh contract", async () => {
    const { fetchFn } = mirror({ rates: [mirrorMsg(1, nowS - 30, rateMsg(1, "DEGRADED", null)), mirrorMsg(2, nowS - 5, rateMsg(2, "DEGRADED", null))] });
    const g = await makeGatherer(cfg(), chain(), [], fetchFn)(nowS);
    expect(g.state.fresh).toBe(false);
    expect(g.facts.status).toBe("DEGRADED");
  });
  it("a recent DEGRADED after an old OK does not refresh freshness", async () => {
    const { fetchFn } = mirror({ rates: [mirrorMsg(1, nowS - 600, rateMsg(1, "OK", 0.1)), mirrorMsg(2, nowS - 5, rateMsg(2, "DEGRADED", null))] });
    expect((await makeGatherer(cfg(), chain(), [], fetchFn)(nowS)).state.fresh).toBe(false);
  });
  it("derives pause origin from the latest PausedSet event: MM pause vs owner pause vs none", async () => {
    const paused = chain({ paused: async () => true });
    const mmP = mirror({ logs: [pausedLog(nowS - 900, true, MM)] });
    expect((await makeGatherer(cfg(), paused, [], mmP.fetchFn)(nowS)).state).toMatchObject({ chainPaused: true, pausedSinceS: nowS - 900, pausedByMm: true });
    const ownerP = mirror({ logs: [pausedLog(nowS - 900, true, MM), pausedLog(nowS - 800, false, MM), pausedLog(nowS - 100, true, OWNER)] });
    expect((await makeGatherer(cfg(), paused, [], ownerP.fetchFn)(nowS)).state).toMatchObject({ pausedSinceS: nowS - 100, pausedByMm: false });
    const none = mirror({});
    expect((await makeGatherer(cfg(), paused, [], none.fetchFn)(nowS)).state).toMatchObject({ pausedSinceS: null, pausedByMm: false });
  });
  it("M1/M2: later ticks read the RATE topic and the contract logs only after their cursors", async () => {
    const m = mirror({ rates: [mirrorMsg(5, nowS - 30, rateMsg(1, "OK", 0.1))], logs: [pausedLog(nowS - 900, true, MM)] });
    const g = makeGatherer(cfg(), chain({ paused: async () => true }), [], m.fetchFn);
    await g(nowS);
    const first = m.urls.length;
    const s2 = await g(nowS + 30);
    const later = m.urls.slice(first);
    expect(later.find((u) => u.includes("/topics/0.0.1/"))).toContain("sequencenumber=gt:5");
    expect(later.find((u) => u.includes("/results/logs"))).toContain(`timestamp=gt:${nowS - 900}.000000002`);
    expect(s2.state).toMatchObject({ pausedSinceS: nowS - 900, pausedByMm: true }); // kept across ticks
    expect(s2.state.history).toEqual([0.1]); // one value per period, even though the stub ignores gt: and re-serves seq 5
  });
  it("headlines: only recent NEWS HEADLINEs", async () => {
    const news = [
      mirrorMsg(1, nowS - 5000, { v: 1, ts: 1, nonce: "n", kind: "NEWS", agent: "dashboard", source: "demo", type: "HEADLINE", headline: "old" }),
      mirrorMsg(2, nowS - 10, { v: 1, ts: 1, nonce: "n", kind: "NEWS", agent: "dashboard", source: "demo", type: "HEADLINE", headline: "fresh" }),
      mirrorMsg(3, nowS - 5, { v: 1, ts: 1, nonce: "n", kind: "NEWS", agent: "dashboard", source: "demo", type: "CONTROL", target: "benchmark", action: "halt", ttlS: 60 }),
    ];
    const { fetchFn } = mirror({ news });
    expect((await makeGatherer(cfg(), chain(), [], fetchFn)(nowS)).facts.headlines).toEqual(["fresh"]);
  });
});

describe("startup checks", () => {
  it("M4: assertIsMm passes for the contract's MM (any case) and throws a clear error otherwise", async () => {
    await expect(assertIsMm(chain({ mm: async () => MM.toUpperCase().replace("0X", "0x") }))).resolves.toBeUndefined();
    await expect(assertIsMm(chain({ mm: async () => OWNER }))).rejects.toThrow(/MM_KEY .* is not the contract's mm/);
  });
  it("M3: ensureMargin deposits min(need, balance), and nothing when already funded or broke", async () => {
    const calls: string[] = [];
    const mk = (margin: bigint, balance: bigint) => ({
      wallet: { address: MM },
      swap: { margin: async () => margin, deposit: async (a: bigint) => { calls.push(`deposit ${a}`); return { wait: async () => ({}) }; } },
      token: { balanceOf: async () => balance, approve: async (_s: string, a: bigint) => { calls.push(`approve ${a}`); return { wait: async () => ({}) }; } },
      domain: {},
    }) as unknown as Chain;
    expect(await ensureMargin(mk(50n, 30n), SWAP, 100n)).toEqual({ margin: 50n, need: 50n, balance: 30n, deposited: 30n });
    expect(calls).toEqual(["approve 30", "deposit 30"]);
    calls.length = 0;
    expect(await ensureMargin(mk(100n, 30n), SWAP, 100n)).toMatchObject({ deposited: 0n });
    expect(await ensureMargin(mk(0n, 0n), SWAP, 100n)).toMatchObject({ need: 100n, deposited: 0n });
    expect(calls).toEqual([]);
  });
});
