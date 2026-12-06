# W3 · Benchmark agent Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first. Use @superpowers:test-driven-development.

**Goal:** A deterministic, LLM-free agent. Each poll it pulls HBAR funding from ≥3 venues, applies `quant.computeBenchmark`, writes a RATE message to HCS, and only then calls `postRate`/`postRateJump` with that message's sequence number. It also acts as the settlement keeper.

**Architecture:** Venue adapters each have a pure `parseX(json, nowS)` and a thin `fetchX()`. `applyDemo` (pure) applies NEWS-topic INJECT/CONTROL only in `DEMO_MODE` (D15). `decideBenchmark` (pure) turns state into `{message, post, nextPendingJump}`. `keeper.ts` (pure) picks which periods to settle. `main.ts` is the I/O loop that enforces rule 2.

**Tech Stack:** TypeScript, `@hashgraph/sdk` (HCS), ethers 6 (contract), vitest.

**Starts after:** W0 tag (shell and adapters now). `decide` tests need W2 Task 6. The live run needs the W1 deploy. **Owns:** `agents/benchmark/**`.

**Spec:** §5.4, §8. Decisions: D7 (no LLM), D12 (jump posting), D15 (demo injection).

---

## Chunk 1: Pure core

### Task 1: Venue adapters (parsers tested on recorded responses)

**Files:**
- Create: `agents/benchmark/src/venues/{binance,bybit,okx,hyperliquid,index}.ts`
- Create: `agents/benchmark/test/fixtures/` (copy the `*-latest.json`, `binance-fundinginfo.json` and `bybit-instrument.json` files from `scripts/cruxes/fixtures/`)
- Test: `agents/benchmark/test/venues.test.ts`

- [ ] **Step 1: Copy the fixtures**

```bash
mkdir -p agents/benchmark/test/fixtures
cp scripts/cruxes/fixtures/{binance-latest,binance-fundinginfo,bybit-latest,bybit-instrument,okx-latest,hyperliquid-latest}.json agents/benchmark/test/fixtures/
```

- [ ] **Step 2: Write the failing test.** It reads the real responses and asserts shape and units, not exact values.

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseBinance } from "../src/venues/binance";
import { parseBybit } from "../src/venues/bybit";
import { parseOkx } from "../src/venues/okx";
import { parseHyperliquid } from "../src/venues/hyperliquid";

const fx = (f: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", f), "utf8"));
const NOW = 1_765_000_000;
const sane = (r: { ratePerInterval: number; intervalH: number; asOfS: number }) => {
  expect(Number.isFinite(r.ratePerInterval)).toBe(true);
  expect(Math.abs(r.ratePerInterval)).toBeLessThan(0.05); // per-interval, not APR, not percent
  expect([1, 2, 4, 8]).toContain(r.intervalH);
  expect(r.asOfS).toBeGreaterThan(1_600_000_000);
};

describe("venue parsers on recorded C2 responses", () => {
  it("binance: lastFundingRate + fundingInfo interval (default 8h)", () => {
    const r = parseBinance(fx("binance-latest.json"), fx("binance-fundinginfo.json"), NOW);
    expect(r.id).toBe("binance"); sane(r);
    expect(parseBinance({ ...fx("binance-latest.json") }, [], NOW).intervalH).toBe(8);
  });
  it("bybit: fundingRate + fundingInterval minutes → hours", () => {
    const r = parseBybit(fx("bybit-latest.json"), fx("bybit-instrument.json"), NOW); expect(r.id).toBe("bybit"); sane(r);
  });
  it("okx: interval from nextFundingTime − fundingTime", () => {
    const r = parseOkx(fx("okx-latest.json"), NOW); expect(r.id).toBe("okx"); sane(r);
  });
  it("hyperliquid: HBAR ctx funding is hourly", () => {
    const r = parseHyperliquid(fx("hyperliquid-latest.json"), NOW); expect(r).toMatchObject({ id: "hyperliquid", intervalH: 1, asOfS: NOW }); sane(r);
  });
  it("throws on an error payload (the venue is then dropped, never guessed)", () => {
    expect(() => parseBybit({ retCode: 10001, result: { list: [] } }, fx("bybit-instrument.json"), NOW)).toThrow();
    expect(() => parseOkx({ code: "51001", data: [] }, NOW)).toThrow();
  });
});
```

- [ ] **Step 3: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: FAIL (modules missing).

- [ ] **Step 4: Implement the adapters.** If a recorded fixture's shape differs from the code below, follow the fixture and log the difference in the friction log.

`agents/benchmark/src/venues/binance.ts`:

```ts
import type { VenueReading } from "@fixpoint/quant";

const BASE = "https://fapi.binance.com";
const SYMBOL = process.env.BINANCE_SYMBOL ?? "HBARUSDT";

export function parseBinance(latest: any, fundingInfo: any[], nowS: number): VenueReading {
  const rate = Number(latest?.lastFundingRate);
  if (latest?.symbol !== SYMBOL || !Number.isFinite(rate)) throw new Error(`binance: bad payload ${JSON.stringify(latest).slice(0, 120)}`);
  const info = Array.isArray(fundingInfo) ? fundingInfo.find((x) => x.symbol === SYMBOL) : undefined;
  const intervalH = Number(info?.fundingIntervalHours ?? 8);
  const asOfS = Number(latest.time) > 0 ? Math.floor(Number(latest.time) / 1000) : nowS;
  return { id: "binance", ratePerInterval: rate, intervalH, asOfS };
}

export async function fetchBinance(nowS: number, f: typeof fetch = fetch): Promise<VenueReading> {
  const [latest, info] = await Promise.all([
    f(`${BASE}/fapi/v1/premiumIndex?symbol=${SYMBOL}`).then((r) => r.json()),
    f(`${BASE}/fapi/v1/fundingInfo`).then((r) => r.json()),
  ]);
  return parseBinance(latest, info, nowS);
}
```

`agents/benchmark/src/venues/bybit.ts`:

```ts
import type { VenueReading } from "@fixpoint/quant";

const BASE = "https://api.bybit.com";
const SYMBOL = process.env.BYBIT_SYMBOL ?? "HBARUSDT";

export function parseBybit(tickers: any, instrument: any, nowS: number): VenueReading {
  const t = tickers?.result?.list?.[0];
  const rate = Number(t?.fundingRate);
  if (tickers?.retCode !== 0 || !Number.isFinite(rate)) throw new Error(`bybit: bad payload retCode=${tickers?.retCode}`);
  const minutes = Number(instrument?.result?.list?.[0]?.fundingInterval ?? 480);
  const asOfS = Number(tickers.time) > 0 ? Math.floor(Number(tickers.time) / 1000) : nowS;
  return { id: "bybit", ratePerInterval: rate, intervalH: minutes / 60, asOfS };
}

export async function fetchBybit(nowS: number, f: typeof fetch = fetch): Promise<VenueReading> {
  const [tickers, instrument] = await Promise.all([
    f(`${BASE}/v5/market/tickers?category=linear&symbol=${SYMBOL}`).then((r) => r.json()),
    f(`${BASE}/v5/market/instruments-info?category=linear&symbol=${SYMBOL}`).then((r) => r.json()),
  ]);
  return parseBybit(tickers, instrument, nowS);
}
```

`agents/benchmark/src/venues/okx.ts`:

```ts
import type { VenueReading } from "@fixpoint/quant";

const INST = process.env.OKX_INST ?? "HBAR-USDT-SWAP";

export function parseOkx(body: any, nowS: number): VenueReading {
  const d = body?.data?.[0];
  const rate = Number(d?.fundingRate);
  if (body?.code !== "0" || !Number.isFinite(rate)) throw new Error(`okx: bad payload code=${body?.code}`);
  const intervalH = Math.round((Number(d.nextFundingTime) - Number(d.fundingTime)) / 3_600_000) || 8;
  const asOfS = Number(d.ts) > 0 ? Math.floor(Number(d.ts) / 1000) : nowS;
  return { id: "okx", ratePerInterval: rate, intervalH, asOfS };
}

export async function fetchOkx(nowS: number, f: typeof fetch = fetch): Promise<VenueReading> {
  return parseOkx(await (await f(`https://www.okx.com/api/v5/public/funding-rate?instId=${INST}`)).json(), nowS);
}
```

`agents/benchmark/src/venues/hyperliquid.ts`:

```ts
import type { VenueReading } from "@fixpoint/quant";

const COIN = process.env.HYPERLIQUID_COIN ?? "HBAR";

export function parseHyperliquid(body: any, nowS: number): VenueReading {
  const [meta, ctxs] = Array.isArray(body) ? body : [];
  const i = meta?.universe?.findIndex((u: any) => u.name === COIN) ?? -1;
  const rate = Number(ctxs?.[i]?.funding);
  if (i < 0 || !Number.isFinite(rate)) throw new Error(`hyperliquid: ${COIN} not found`);
  return { id: "hyperliquid", ratePerInterval: rate, intervalH: 1, asOfS: nowS }; // no venue timestamp: fetch time
}

export async function fetchHyperliquid(nowS: number, f: typeof fetch = fetch): Promise<VenueReading> {
  const res = await f("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) });
  return parseHyperliquid(await res.json(), nowS);
}
```

`agents/benchmark/src/venues/index.ts`:

```ts
import type { VenueReading } from "@fixpoint/quant";
import { fetchBinance } from "./binance";
import { fetchBybit } from "./bybit";
import { fetchHyperliquid } from "./hyperliquid";
import { fetchOkx } from "./okx";

const REGISTRY: Record<string, (nowS: number, f?: typeof fetch) => Promise<VenueReading>> = {
  binance: fetchBinance, bybit: fetchBybit, okx: fetchOkx, hyperliquid: fetchHyperliquid,
};

/** Fetch every configured venue with a timeout. A failed venue is dropped and reported, never guessed. */
export async function fetchAll(ids: readonly string[], nowS: number, timeoutMs = 5000): Promise<{ readings: VenueReading[]; errors: Record<string, string> }> {
  const errors: Record<string, string> = {};
  const settled = await Promise.allSettled(ids.map(async (id) => {
    const fn = REGISTRY[id];
    if (!fn) throw new Error(`unknown venue ${id}`);
    const f: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    return fn(nowS, f);
  }));
  const readings: VenueReading[] = [];
  settled.forEach((s, i) => { if (s.status === "fulfilled") readings.push(s.value); else errors[ids[i]!] = String(s.reason).slice(0, 120); });
  return { readings, errors };
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add agents/benchmark/src/venues agents/benchmark/test
git commit -m "benchmark: venue adapters with parsers tested on recorded responses"
```

### Task 2: Demo injection (pure, D15)

**Files:**
- Create: `agents/benchmark/src/demo.ts`
- Test: `agents/benchmark/test/demo.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { applyDemo, type NewsEvent } from "../src/demo";

const NOW = 1_765_000_000;
const readings = [
  { id: "binance", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
  { id: "bybit", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
];
const inject = (at: number, ttlS = 600): NewsEvent => ({ atS: at, msg: { type: "INJECT", venue: "binance", apr: -3, ttlS } as any });
const control = (at: number, action: "halt" | "resume", ttlS = 900): NewsEvent => ({ atS: at, msg: { type: "CONTROL", target: "benchmark", action, ttlS } as any });

describe("applyDemo", () => {
  it("is a no-op unless demo mode is on", () => {
    expect(applyDemo(readings, [inject(NOW - 10), control(NOW - 10, "halt")], NOW, false)).toEqual({ readings, halted: false, injected: [] });
  });
  it("replaces the venue's reading with the injected APR at that venue's interval while the TTL is live", () => {
    const r = applyDemo(readings, [inject(NOW - 10)], NOW, true);
    expect(r.readings[0]!.ratePerInterval * (8760 / 8)).toBeCloseTo(-3, 12);
    expect(r.readings[0]!.asOfS).toBe(NOW);
    expect(r.injected).toEqual(["binance"]);
    expect(applyDemo(readings, [inject(NOW - 700)], NOW, true).injected).toEqual([]);
  });
  it("halts on the latest live CONTROL halt; a later resume or expiry ends it", () => {
    expect(applyDemo(readings, [control(NOW - 10, "halt")], NOW, true).halted).toBe(true);
    expect(applyDemo(readings, [control(NOW - 20, "halt"), control(NOW - 10, "resume")], NOW, true).halted).toBe(false);
    expect(applyDemo(readings, [control(NOW - 1000, "halt")], NOW, true).halted).toBe(false);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: FAIL.

- [ ] **Step 3: Implement `agents/benchmark/src/demo.ts`**

```ts
import type { VenueReading } from "@fixpoint/quant";
import type { NewsMsg } from "@fixpoint/shared";

/** A NEWS message with its consensus time in unix seconds. */
/** msg is a decoded NewsMsg, read loosely: fields differ per type, so each use checks `type` first. */
export interface NewsEvent { atS: number; msg: { type: NewsMsg["type"] | string; [k: string]: unknown } }

/** D15: only in DEMO_MODE. INJECT overrides one venue's reading, CONTROL halt stops the agent. Both expire after ttlS. */
export function applyDemo(readings: readonly VenueReading[], events: readonly NewsEvent[], nowS: number, demoMode: boolean) {
  if (!demoMode) return { readings: [...readings], halted: false, injected: [] as string[] };
  const live = events.filter((e) => typeof e.msg.ttlS === "number" && e.atS + (e.msg.ttlS as number) > nowS);
  const controls = live.filter((e) => e.msg.type === "CONTROL" && e.msg.target === "benchmark");
  const halted = controls.length > 0 && controls[controls.length - 1]!.msg.action === "halt";
  const injected: string[] = [];
  const out = readings.map((r) => {
    const inj = [...live].reverse().find((e) => e.msg.type === "INJECT" && e.msg.venue === r.id);
    if (!inj) return r;
    injected.push(r.id);
    return { ...r, ratePerInterval: (inj.msg.apr as number) / (8760 / r.intervalH), asOfS: nowS };
  });
  return { readings: out, halted, injected };
}
```

- [ ] **Step 4: Run the test to verify it passes, then commit**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: PASS.

```bash
git add agents/benchmark/src/demo.ts agents/benchmark/test/demo.test.ts
git commit -m "benchmark: DEMO_MODE-only NEWS injection and halt control"
```

### Task 3: `decideBenchmark` and the keeper rule (needs W2 Task 6)

**Files:**
- Create: `agents/benchmark/src/decide.ts`, `agents/benchmark/src/keeper.ts`
- Test: `agents/benchmark/test/decide.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { aprToWad } from "@fixpoint/shared";
import { decideBenchmark, type BenchState } from "../src/decide";
import { periodsToSettle } from "../src/keeper";

const NOW = 1_765_000_000;
const P = { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const r = (id: string, apr: number) => ({ id, ratePerInterval: apr / 1095, intervalH: 8, asOfS: NOW - 5 });
const st = (over: Partial<BenchState> = {}): BenchState => ({
  readings: [r("binance", 0.1), r("bybit", 0.11), r("okx", 0.12)], nowS: NOW, period: 500, halted: false,
  lastPosted: null, lastPostedPeriod: null, pendingJump: null, params: P, ...over,
});

describe("decideBenchmark", () => {
  it("OK → message and a postRate for this period with the WAD rate", () => {
    const d = decideBenchmark(st());
    expect(d.message).toMatchObject({ kind: "RATE", agent: "benchmark", period: 500, status: "OK", aprBenchmark: 0.11 });
    expect(d.post).toEqual({ period: 500, aprWad: aprToWad(0.11), jump: false });
  });
  it("halted → nothing at all (the contract then goes stale: fail closed)", () => {
    expect(decideBenchmark(st({ halted: true }))).toEqual({ message: null, post: null, nextPendingJump: null });
  });
  it("DEGRADED → message, no post", () => {
    const d = decideBenchmark(st({ readings: [r("binance", 0.1)] }));
    expect(d.message!.status).toBe("DEGRADED");
    expect(d.post).toBeNull();
  });
  it("posts at most once per period", () => {
    expect(decideBenchmark(st({ lastPosted: 0.11, lastPostedPeriod: 500 })).post).toBeNull();
  });
  it("keeps a confirmed jump pending when this period is already posted, so it posts next period", () => {
    const readings = [r("binance", -0.8), r("bybit", -0.79), r("okx", -0.81)];
    const first = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499 }));
    const confirmed = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 500, pendingJump: first.nextPendingJump, nowS: NOW + 60 }));
    expect(confirmed.message!.status).toBe("JUMP_CONFIRMED");
    expect(confirmed.post).toBeNull();
    expect(confirmed.nextPendingJump).not.toBeNull();
  });
  it("JUMP_CONFIRMED → postRateJump", () => {
    const readings = [r("binance", -0.8), r("bybit", -0.79), r("okx", -0.81)];
    const first = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499 }));
    expect(first.message!.status).toBe("JUMP_PENDING");
    expect(first.post).toBeNull();
    const second = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499, pendingJump: first.nextPendingJump, nowS: NOW + 60 }));
    expect(second.post).toMatchObject({ period: 500, jump: true });
  });
  it("keeps the RATE message within 1024 bytes with 4 venues", async () => {
    const { encodeMessage } = await import("@fixpoint/shared");
    const d = decideBenchmark(st({ readings: [r("binance", 0.1), r("bybit", 0.11), r("okx", 0.12), r("hyperliquid", 0.105)] }));
    expect(encodeMessage({ v: 1, ts: Date.now(), nonce: "abcd1234", ...d.message! }).length).toBeLessThan(1024);
  });
});

describe("periodsToSettle", () => {
  it("returns posted periods after lastSettled, ascending", () => {
    expect(periodsToSettle([7, 3, 5, 9], 5)).toEqual([7, 9]);
    expect(periodsToSettle([3, 5], 0)).toEqual([3, 5]);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: FAIL.

- [ ] **Step 3: Implement `agents/benchmark/src/decide.ts`**

```ts
import { computeBenchmark, type BenchmarkParams, type VenueReading } from "@fixpoint/quant";
import { aprToWad, type RateMsg } from "@fixpoint/shared";

export interface BenchState {
  readings: VenueReading[];
  nowS: number;
  period: number;
  halted: boolean;
  lastPosted: number | null;
  lastPostedPeriod: number | null;
  pendingJump: number | null;
  params: BenchmarkParams;
}
export type RateBody = Omit<RateMsg, "v" | "ts" | "nonce">;
export interface BenchDecision { message: RateBody | null; post: { period: number; aprWad: bigint; jump: boolean } | null; nextPendingJump: number | null }

const round = (x: number) => Math.round(x * 1e9) / 1e9; // keeps messages short and makes the posted WAD equal the message's value

export function decideBenchmark(s: BenchState): BenchDecision {
  if (s.halted) return { message: null, post: null, nextPendingJump: null };
  const r = computeBenchmark({ readings: s.readings, nowS: s.nowS, lastPosted: s.lastPosted, pendingJump: s.pendingJump, params: s.params });
  const apr = r.aprBenchmark === null ? null : round(r.aprBenchmark);
  const message: RateBody = {
    kind: "RATE", agent: "benchmark", period: s.period, aprBenchmark: apr, status: r.status,
    venues: r.venues.map((v) => ({ id: v.id, apr: round(v.apr), intervalH: v.intervalH, ageS: Math.round(v.ageS), outlier: v.outlier, stale: v.stale })),
  };
  const alreadyPosted = s.lastPostedPeriod !== null && s.period <= s.lastPostedPeriod;
  const post = r.post && apr !== null && !alreadyPosted ? { period: s.period, aprWad: aprToWad(apr), jump: r.status === "JUMP_CONFIRMED" } : null;
  // A confirmed jump that cannot post this period (already posted) stays pending, so the next period confirms and posts it.
  const nextPendingJump = r.status === "JUMP_CONFIRMED" && post === null ? r.aprBenchmark : r.pendingJump;
  return { message, post, nextPendingJump };
}
```

- [ ] **Step 4: Implement `agents/benchmark/src/keeper.ts`**

```ts
/** Settlement must run over posted periods in order (FundingSwap.settle). Settle every posted period after lastSettled. */
export function periodsToSettle(posted: readonly number[], lastSettled: number): number[] {
  return [...new Set(posted)].filter((p) => p > lastSettled).sort((a, b) => a - b);
}
```

- [ ] **Step 5: Run the test to verify it passes, then commit**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: PASS.

```bash
git add agents/benchmark/src/decide.ts agents/benchmark/src/keeper.ts agents/benchmark/test/decide.test.ts
git commit -m "benchmark: pure decide (rate message + post plan) and keeper ordering"
```

---

## Chunk 2: I/O shell and live run

### Task 4: `main.ts`, the loop that enforces rule 2

**Files:**
- Create: `agents/benchmark/src/main.ts`, `agents/benchmark/src/log.ts`
- Test: `agents/benchmark/test/tick.test.ts`

The loop body is a `tick(deps)` function with injected I/O, so rule 2 can be tested without a network.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, vi } from "vitest";
import { tick, type Deps } from "../src/main";

const NOW = 1_765_000_000;
const r = (id: string) => ({ id, ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 });

function deps(over: Partial<Deps> = {}): Deps {
  return {
    now: () => NOW, periodSeconds: 300, demoMode: false, params: { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
    fetchReadings: async () => ({ readings: [r("binance"), r("bybit"), r("okx")], errors: {} }),
    readNews: async () => [],
    submitRate: vi.fn(async () => 77n),
    postRate: vi.fn(async () => "0xtx"),
    settleDue: vi.fn(async () => []),
    log: () => {},
    ...over,
  };
}
const state = () => ({ lastPosted: null, lastPostedPeriod: null, pendingJump: null, posted: [] as number[] });

describe("tick (rule 2)", () => {
  it("submits RATE first, then posts with that sequence number", async () => {
    const order: string[] = [];
    const d = deps({ submitRate: vi.fn(async () => { order.push("hcs"); return 77n; }), postRate: vi.fn(async () => { order.push("tx"); return "0xtx"; }) });
    const s = state();
    await tick(d, s);
    expect(order).toEqual(["hcs", "tx"]);
    expect(d.postRate).toHaveBeenCalledWith({ period: Math.floor(NOW / 300), aprWad: expect.any(BigInt), jump: false }, 77n);
    expect(s.lastPostedPeriod).toBe(Math.floor(NOW / 300));
  });
  it("takes no action when the HCS submit fails", async () => {
    const d = deps({ submitRate: vi.fn(async () => { throw new Error("BUSY"); }) });
    const s = state();
    await tick(d, s);
    expect(d.postRate).not.toHaveBeenCalled();
    expect(s.lastPostedPeriod).toBeNull();
  });
  it("does not update state when postRate reverts", async () => {
    const d = deps({ postRate: vi.fn(async () => { throw new Error("JumpTooLarge"); }) });
    const s = state();
    await tick(d, s);
    expect(s.lastPostedPeriod).toBeNull();
  });
  it("a halted benchmark submits nothing and posts nothing", async () => {
    const d = deps({ demoMode: true, readNews: async () => [{ atS: NOW - 5, msg: { type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900 } as any }] });
    await tick(d, state());
    expect(d.submitRate).not.toHaveBeenCalled();
    expect(d.postRate).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/benchmark test`
Expected: FAIL.

- [ ] **Step 3: Implement `agents/benchmark/src/log.ts`**

```ts
export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ t: new Date().toISOString(), agent: "benchmark", event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
```

- [ ] **Step 4: Implement `agents/benchmark/src/main.ts`**

```ts
import type { BenchmarkParams, VenueReading } from "@fixpoint/quant";
import {
  currentPeriod, evmWallet, fundingSwap, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, readContractEvents, readTopic, revertName,
  submitMessage, tsToNanos, wadToApr, type NewsMsg,
} from "@fixpoint/shared";
import { decideBenchmark } from "./decide";
import { applyDemo, type NewsEvent } from "./demo";
import { periodsToSettle } from "./keeper";
import { log as defaultLog } from "./log";
import { fetchAll } from "./venues";

export interface Deps {
  now: () => number;
  periodSeconds: number;
  demoMode: boolean;
  params: BenchmarkParams;
  fetchReadings: (nowS: number) => Promise<{ readings: VenueReading[]; errors: Record<string, string> }>;
  readNews: () => Promise<NewsEvent[]>;
  submitRate: (body: ReturnType<typeof decideBenchmark>["message"] & object) => Promise<bigint>;
  postRate: (post: { period: number; aprWad: bigint; jump: boolean }, hcsSeq: bigint) => Promise<string>;
  settleDue: (posted: number[]) => Promise<number[]>;
  log: (event: string, data?: Record<string, unknown>) => void;
}
export interface LoopState { lastPosted: number | null; lastPostedPeriod: number | null; pendingJump: number | null; posted: number[] }

export async function tick(d: Deps, s: LoopState): Promise<void> {
  const nowS = d.now();
  const period = currentPeriod(nowS, d.periodSeconds);
  const { readings, errors } = await d.fetchReadings(nowS);
  if (Object.keys(errors).length) d.log("venue_errors", errors);
  const demo = applyDemo(readings, d.demoMode ? await d.readNews() : [], nowS, d.demoMode);
  if (demo.injected.length) d.log("demo_injected", { venues: demo.injected });

  const dec = decideBenchmark({ readings: demo.readings, nowS, period, halted: demo.halted, params: d.params,
    lastPosted: s.lastPosted, lastPostedPeriod: s.lastPostedPeriod, pendingJump: s.pendingJump });
  if (!dec.message) { d.log("halted"); return; }

  let seq: bigint;
  try { seq = await d.submitRate(dec.message); }
  catch (e) { d.log("hcs_failed_no_action", { error: String(e) }); return; } // rule 2
  s.pendingJump = dec.nextPendingJump;
  d.log("rate", { seq, period, status: dec.message.status, apr: dec.message.aprBenchmark });

  if (dec.post) {
    try {
      const tx = await d.postRate(dec.post, seq);
      s.lastPosted = wadToApr(dec.post.aprWad);
      s.lastPostedPeriod = dec.post.period;
      s.posted.push(dec.post.period);
      d.log("posted", { tx, period: dec.post.period, jump: dec.post.jump, hcsSeq: seq });
    } catch (e) { d.log("post_reverted", { error: String(e) }); }
  }
  try { const settled = await d.settleDue(s.posted); if (settled.length) d.log("settled", { periods: settled }); }
  catch (e) { d.log("settle_failed", { error: String(e) }); }
}

async function main() {
  loadEnvFiles();
  const cfg = loadConfig("benchmark");
  const client = hederaClient(cfg.BENCHMARK_ID, cfg.BENCHMARK_KEY);
  const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, evmWallet(cfg.BENCHMARK_KEY, cfg.JSON_RPC_URL));

  // Resume from chain state, not memory.
  const events = await readContractEvents(cfg.MIRROR_URL, cfg.FUNDING_SWAP_ADDRESS);
  const postedEvents = events.filter((e) => e.name === "RatePosted");
  const last = postedEvents.at(-1);
  const s: LoopState = {
    lastPosted: last ? wadToApr(last.args.aprWad as bigint) : null,
    lastPostedPeriod: last ? Number(last.args.period) : null,
    pendingJump: null,
    posted: postedEvents.map((e) => Number(e.args.period)),
  };
  let newsCursor: bigint | undefined;
  const news: NewsEvent[] = [];

  const deps: Deps = {
    now: () => Math.floor(Date.now() / 1000),
    periodSeconds: cfg.PERIOD_SECONDS,
    demoMode: cfg.DEMO_MODE,
    params: { venueStaleSeconds: cfg.VENUE_STALE_SECONDS, minVenues: cfg.MIN_VENUES, outlierMad: cfg.OUTLIER_MAD, madFloorApr: cfg.MAD_FLOOR_APR, maxJumpApr: cfg.MAX_JUMP_APR, jumpConfirmTolApr: cfg.JUMP_CONFIRM_TOL_APR },
    fetchReadings: (nowS) => fetchAll(cfg.VENUES, nowS),
    readNews: async () => {
      const entries = await readTopic(cfg.MIRROR_URL, cfg.TOPIC_NEWS, { afterSeq: newsCursor });
      for (const e of entries) {
        newsCursor = e.seq;
        if (e.msg?.kind === "NEWS") news.push({ atS: Number(tsToNanos(e.consensusTs) / 1_000_000_000n), msg: e.msg as NewsMsg });
      }
      return news;
    },
    submitRate: async (body) => (await submitMessage(client, cfg.TOPIC_RATE, { v: 1, ts: Date.now(), nonce: makeNonce(), ...body })).seq,
    postRate: async (p, seq) => {
      const fn = p.jump ? swap.postRateJump! : swap.postRate!;
      const tx = await fn(p.period, p.aprWad, seq, { gasLimit: GAS.postRate });
      await tx.wait();
      return tx.hash as string;
    },
    settleDue: async (posted) => {
      const lastSettled = Number(await swap.lastSettled!());
      const done: number[] = [];
      for (const p of periodsToSettle(posted, lastSettled)) {
        try { await (await swap.settle!(p, { gasLimit: GAS.settle })).wait(); done.push(p); }
        catch (e) { defaultLog("settle_reverted", { period: p, reason: revertName(e) }); break; }
      }
      return done;
    },
    log: defaultLog,
  };

  defaultLog("start", { venues: cfg.VENUES, period: cfg.PERIOD_SECONDS, demo: cfg.DEMO_MODE, resumeFrom: s.lastPostedPeriod });
  for (;;) {
    try { await tick(deps, s); } catch (e) { defaultLog("tick_error", { error: String(e) }); }
    await new Promise((r) => setTimeout(r, cfg.RATE_POLL_SECONDS * 1000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { defaultLog("fatal", { error: String(e) }); process.exit(1); });
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter @fixpoint/benchmark test && pnpm --filter @fixpoint/benchmark typecheck`
Expected: PASS, with no type errors.

- [ ] **Step 6: Commit**

```bash
git add agents/benchmark/src/main.ts agents/benchmark/src/log.ts agents/benchmark/test/tick.test.ts
git commit -m "benchmark: I/O loop with HCS-before-postRate, chain-state resume, settlement keeper"
```

### Task 5: Live run on testnet (needs the W1 deploy)

- [ ] **Step 1: Start the agent**

Run: `pnpm --filter @fixpoint/benchmark start`
Expected JSON log lines: `start`, then about every 60 s `rate {seq, status:"OK", apr}`. At most once per 300 s period you see `posted {tx, period, hcsSeq}`. After the second posted period, `settled`.

- [ ] **Step 2: Check it against public data**

```bash
source .env.local
curl -s "$MIRROR_URL/api/v1/topics/$TOPIC_RATE/messages?order=desc&limit=1" | python3 -c "import sys,json,base64;m=json.load(sys.stdin)['messages'][0];print(m['sequence_number'],m['consensus_timestamp'],base64.b64decode(m['message']).decode()[:200])"
curl -s "$MIRROR_URL/api/v1/contracts/$FUNDING_SWAP_ADDRESS/results/logs?order=desc&limit=3" | python3 -m json.tool | head -40
```

Expected: the RATE message's `sequence_number` equals the `hcsSeq` in the latest `RatePosted` log (decode it with `pnpm verify` in W8 later), and its consensus timestamp is earlier.

- [ ] **Step 3: Check that it fails closed.** Stop the agent with Ctrl-C and wait `staleAfter` (600 s). Then:

Run: `pnpm --filter @fixpoint/contracts exec hardhat run scripts/check-deploy.ts --network hederaTestnet`
Expected: `isFresh: false`. Restart the agent. It resumes from the last posted period.

- [ ] **Step 4: Log friction and commit**

```bash
git add docs/04-cruxes.md
git commit -m "benchmark: live testnet run notes"
```
