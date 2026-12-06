# W6 · Oct-2025 replay engine Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first. Use @superpowers:test-driven-development.

**Goal:** `pnpm replay` deterministically reproduces "passive MM vs Fixpoint MM" over HBAR funding from 2025-10-03 to 2025-10-17. Both MMs face the same scripted taker flow, settled with the contract's maths. It writes `replay/results/oct2025.json` and prints its hash.

**Architecture:** The pure modules are:
- `series.ts`: venue rows → 8h benchmark series, using `quant.computeBenchmark`, the live rule.
- `passive.ts`: theo ± a fixed spread.
- `takers.ts`: seeded informed and noise takers.
- `book.ts`: the in-memory contract model with settlement, maturity and caps.
- `engine.ts`: wires them together. The Fixpoint MM is **the live agent's `decideMm`**, imported from `@fixpoint/market-maker`.

The LLM is replaced by `replay/llm-tape.json`, recorded once from a real run. Each tape entry stores the hash of the exact prompt input. If the replayed input differs, replay stops: a stale tape cannot silently drive results.

I/O lives in `data.ts` (CSV/JSON), `fetch/` (venue history pulls) and the CLIs.

**Tech Stack:** TypeScript, `@fixpoint/quant`, `@fixpoint/shared`, `@fixpoint/market-maker`, vitest, tsx.

**Starts after:** W0 tag (Task 1 runs now). Tasks 2–5 need W2 Tasks 1–7. Task 6 (the tape) needs W4 Task 3 and an Anthropic credential. **Owns:** `replay/**`.

**Spec:** §5.7, §9 (golden hash). Decisions: D3 (BTC fallback), D14, D17, D22. Crux C3 decides which venues have Oct-2025 history.

**Replay conventions (disclosed in `replay/README.md`):**
- Period = 8h on a UTC grid (00/08/16). Tenor = 9 periods (3 days). `dt = 28800 / 31_536_000`.
- A grid point's venue reading is the mean funding print in `(t − 8h, t]`. Hourly venues average their 8 prints; 8h venues contribute their single print.
- A period with no posted rate (DEGRADED or JUMP_PENDING) pays nothing, and neither MM can trade in it, because the contract's staleness gate applies to both.
- Each quote fills at most once (nonce). The contract's caps apply without buffer. Margin and liquidation are not modelled: the PnL is the settlement cash flow.
- The passive half-spread is 0.02 APR, the Fixpoint A–S half-spread in calm conditions at the live defaults (γ 0.5, k 50). The difference between the two MMs is therefore skew, regime and pause, not a wider base spread.

---

## Chunk 1: Data

### Task 1: Venue history parsers and fetch CLI

**Files:**
- Create: `replay/src/types.ts`, `replay/src/fetch/venues.ts`, `replay/src/fetch/cli.ts`, `replay/src/data.ts`
- Test: `replay/test/venues.test.ts`, `replay/test/data.test.ts`

- [ ] **Step 1: Create `replay/src/types.ts`**

```ts
import type { BenchmarkParams, BenchmarkStatus, QuoteParams, VenueView } from "@fixpoint/quant";

/** One funding print: rate per interval (decimal), interval hours, unix seconds. */
export interface VenueRow { ts: number; rate: number; intervalH: number }
export interface VenueSeries { id: string; rows: VenueRow[] }
export interface GridPoint { i: number; ts: number; apr: number | null; status: BenchmarkStatus; venues: VenueView[] }
export interface Headline { ts: number; text: string; url: string }

export interface TakerParams { perPeriod: number; pInformed: number; pNoiseTrade: number; notional: number }
export interface ReplayConfig {
  warmupStartS: number; windowStartS: number; windowEndS: number;
  periodSeconds: number; nPeriods: number;
  bench: BenchmarkParams; quote: QuoteParams;
  caps: { maxInventory: number; maxDv01: number }; // whole fUSD
  passiveHalfSpread: number;
  takers: TakerParams; takerSeed: number;
  minPauseSeconds: number; headlineWindowS: number; model: string;
}
```

- [ ] **Step 2: Write the failing parser tests** (`replay/test/venues.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { inferIntervals, parseBinanceHistory, parseBybitHistory, parseHyperliquidHistory, parseOkxHistory } from "../src/fetch/venues";

describe("history parsers → {ts, rate} ascending", () => {
  it("binance", () => {
    expect(parseBinanceHistory([{ symbol: "HBARUSDT", fundingTime: 1759478400000, fundingRate: "0.00010000" }, { symbol: "HBARUSDT", fundingTime: 1759449600001, fundingRate: "-0.0002" }]))
      .toEqual([{ ts: 1759449600, rate: -0.0002 }, { ts: 1759478400, rate: 0.0001 }]);
  });
  it("bybit (descending list in result.list)", () => {
    expect(parseBybitHistory({ retCode: 0, result: { list: [{ fundingRate: "0.0001", fundingRateTimestamp: "1759478400000" }, { fundingRate: "0.00005", fundingRateTimestamp: "1759449600000" }] } }))
      .toEqual([{ ts: 1759449600, rate: 0.00005 }, { ts: 1759478400, rate: 0.0001 }]);
  });
  it("okx", () => {
    expect(parseOkxHistory({ code: "0", data: [{ fundingRate: "0.0001", realizedRate: "0.00009", fundingTime: "1759478400000" }] }))
      .toEqual([{ ts: 1759478400, rate: 0.00009 }]);
  });
  it("hyperliquid", () => {
    expect(parseHyperliquidHistory([{ coin: "HBAR", fundingRate: "0.0000125", premium: "0", time: 1759478400000 }])).toEqual([{ ts: 1759478400, rate: 0.0000125 }]);
  });
  it("rejects non-success envelopes", () => {
    expect(() => parseBybitHistory({ retCode: 10001, retMsg: "bad" })).toThrow(/bybit/);
    expect(() => parseOkxHistory({ code: "51000", msg: "bad", data: [] })).toThrow(/okx/);
  });
});

describe("inferIntervals", () => {
  it("derives the interval from neighbour gaps, snapped to 1/2/4/8h", () => {
    const rows = inferIntervals([{ ts: 0, rate: 1 }, { ts: 28800, rate: 1 }, { ts: 43200, rate: 1 }, { ts: 57600, rate: 1 }]);
    expect(rows.map((r) => r.intervalH)).toEqual([8, 8, 4, 4]);
  });
  it("uses the default when there is a single row", () => {
    expect(inferIntervals([{ ts: 0, rate: 1 }], 1)[0]!.intervalH).toBe(1);
  });
});
```

- [ ] **Step 3: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/replay test`
Expected: FAIL (module not found).

- [ ] **Step 4: Implement `replay/src/fetch/venues.ts`**

```ts
import type { VenueRow } from "../types";

type Print = { ts: number; rate: number };
const asc = (xs: Print[]) => xs.sort((a, b) => a.ts - b.ts);
const sec = (ms: number | string) => Math.floor(Number(ms) / 1000);

export function parseBinanceHistory(body: unknown): Print[] {
  if (!Array.isArray(body)) throw new Error(`binance: unexpected body ${JSON.stringify(body).slice(0, 120)}`);
  return asc(body.map((r: any) => ({ ts: sec(r.fundingTime), rate: Number(r.fundingRate) })));
}
export function parseBybitHistory(body: any): Print[] {
  if (body?.retCode !== 0) throw new Error(`bybit: ${body?.retMsg ?? "bad body"}`);
  return asc(body.result.list.map((r: any) => ({ ts: sec(r.fundingRateTimestamp), rate: Number(r.fundingRate) })));
}
/** OKX: realizedRate is what was actually paid; fall back to fundingRate if absent. */
export function parseOkxHistory(body: any): Print[] {
  if (body?.code !== "0") throw new Error(`okx: ${body?.msg ?? "bad body"}`);
  return asc(body.data.map((r: any) => ({ ts: sec(r.fundingTime), rate: Number(r.realizedRate ?? r.fundingRate) })));
}
export function parseHyperliquidHistory(body: unknown): Print[] {
  if (!Array.isArray(body)) throw new Error("hyperliquid: unexpected body");
  return asc(body.map((r: any) => ({ ts: sec(r.time), rate: Number(r.fundingRate) })));
}

const SNAP = [1, 2, 4, 8];
/** Funding intervals change over time (e.g. 8h → 4h in stress), so take them from the data. */
export function inferIntervals(prints: readonly Print[], defaultH = 8): VenueRow[] {
  return prints.map((p, k) => {
    const gap = k > 0 ? p.ts - prints[k - 1]!.ts : prints.length > 1 ? prints[1]!.ts - p.ts : defaultH * 3600;
    const h = gap / 3600;
    const intervalH = SNAP.reduce((best, s) => (Math.abs(s - h) < Math.abs(best - h) ? s : best), SNAP[0]!);
    return { ts: p.ts, rate: p.rate, intervalH };
  });
}

type Fetch = typeof fetch;
const getJson = async (f: Fetch, url: string, init?: RequestInit) => {
  const r = await f(url, init);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};

/** Paginated pulls over [startS, endS]. Each returns ascending, de-duplicated prints. */
export const FETCHERS: Record<string, (startS: number, endS: number, f?: Fetch) => Promise<Print[]>> = {
  async binance(startS, endS, f = fetch) {
    const out: Print[] = []; let from = startS * 1000;
    for (;;) {
      const page = parseBinanceHistory(await getJson(f, `https://fapi.binance.com/fapi/v1/fundingRate?symbol=HBARUSDT&startTime=${from}&endTime=${endS * 1000}&limit=1000`));
      out.push(...page);
      if (page.length < 1000) return dedupe(out);
      from = page.at(-1)!.ts * 1000 + 1;
    }
  },
  async bybit(startS, endS, f = fetch) {
    const out: Print[] = []; let to = endS * 1000;
    for (;;) {
      const page = parseBybitHistory(await getJson(f, `https://api.bybit.com/v5/market/funding/history?category=linear&symbol=HBARUSDT&startTime=${startS * 1000}&endTime=${to}&limit=200`));
      out.push(...page);
      if (page.length < 200) return dedupe(out);
      to = page[0]!.ts * 1000 - 1;
    }
  },
  async okx(startS, endS, f = fetch) {
    const out: Print[] = []; let after = endS * 1000;
    for (;;) {
      const page = parseOkxHistory(await getJson(f, `https://www.okx.com/api/v5/public/funding-rate-history?instId=HBAR-USDT-SWAP&after=${after}&limit=100`));
      out.push(...page.filter((p) => p.ts >= startS));
      if (page.length < 100 || page[0]!.ts < startS) return dedupe(out);
      after = page[0]!.ts * 1000;
    }
  },
  async hyperliquid(startS, endS, f = fetch) {
    const out: Print[] = []; let from = startS * 1000;
    for (;;) {
      const page = parseHyperliquidHistory(await getJson(f, "https://api.hyperliquid.xyz/info", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "fundingHistory", coin: "HBAR", startTime: from, endTime: endS * 1000 }),
      }));
      out.push(...page);
      if (page.length < 500) return dedupe(out);
      from = page.at(-1)!.ts * 1000 + 1;
    }
  },
};
function dedupe(xs: Print[]): Print[] {
  const m = new Map(xs.map((p) => [p.ts, p]));
  return asc([...m.values()]);
}
```

If C2 recorded a different HBAR symbol for a venue (for example `HBAR-USDT-SWAP` vs `HBAR-USD-SWAP`), change it here and note it in the C2 row.

- [ ] **Step 5: Write the failing data test** (`replay/test/data.test.ts`)

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readVenueCsv, writeVenueCsv } from "../src/data";

describe("venue CSV", () => {
  it("round-trips exactly", () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fx-")), "binance.csv");
    const rows = [{ ts: 1, rate: -0.000123456789, intervalH: 8 }, { ts: 2, rate: 0.0001, intervalH: 4 }];
    writeVenueCsv(p, rows);
    expect(fs.readFileSync(p, "utf8").split("\n")[0]).toBe("ts_s,rate,interval_h");
    expect(readVenueCsv(p)).toEqual(rows);
  });
});
```

- [ ] **Step 6: Implement `replay/src/data.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import type { Headline, VenueRow, VenueSeries } from "./types";

export const REPLAY_DIR = path.resolve(import.meta.dirname, "..");
export const DATA_DIR = path.join(REPLAY_DIR, "data");
export const RESULTS_DIR = path.join(REPLAY_DIR, "results");

export function writeVenueCsv(p: string, rows: readonly VenueRow[]): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, ["ts_s,rate,interval_h", ...rows.map((r) => `${r.ts},${r.rate},${r.intervalH}`)].join("\n") + "\n");
}
export function readVenueCsv(p: string): VenueRow[] {
  return fs.readFileSync(p, "utf8").trim().split("\n").slice(1).map((l) => {
    const [ts, rate, h] = l.split(",");
    return { ts: Number(ts), rate: Number(rate), intervalH: Number(h) };
  });
}
/** Every `replay/data/<venue>.csv`, sorted by venue id so input order (and the hash) is stable. */
export function loadVenues(dir = DATA_DIR): VenueSeries[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".csv")).sort()
    .map((f) => ({ id: f.replace(/\.csv$/, ""), rows: readVenueCsv(path.join(dir, f)) }));
}
export function loadHeadlines(p = path.join(DATA_DIR, "headlines.json")): Headline[] {
  if (!fs.existsSync(p)) return [];
  return (JSON.parse(fs.readFileSync(p, "utf8")) as { ts: string; text: string; url: string }[])
    .map((h) => ({ ts: Math.floor(Date.parse(h.ts) / 1000), text: h.text, url: h.url }))
    .sort((a, b) => a.ts - b.ts);
}
```

- [ ] **Step 7: Implement `replay/src/fetch/cli.ts`**

```ts
import path from "node:path";
import { DATA_DIR, writeVenueCsv } from "../data";
import { FETCHERS, inferIntervals } from "./venues";

const DAY = 86_400;
const iso = (s: string) => Math.floor(Date.parse(s) / 1000);
// Warmup from 2025-07-01 gives the OU fit ~270 8h points before the window. The tail covers the last swap's maturity.
const START = iso("2025-07-01T00:00:00Z");
const END = iso("2025-10-21T00:00:00Z");
const DEFAULT_H: Record<string, number> = { binance: 8, bybit: 8, okx: 8, hyperliquid: 1 };

const mode = process.argv.includes("--seed") ? "seed" : "window";
const now = Math.floor(Date.now() / 1000);
const [from, to, dir] = mode === "seed" ? [now - 180 * DAY, now, path.join(DATA_DIR, "seed")] : [START, END, DATA_DIR];

for (const [id, fetcher] of Object.entries(FETCHERS)) {
  try {
    const prints = await fetcher(from, to);
    if (prints.length === 0) { console.log(`${id}: no data in range, skipped`); continue; }
    writeVenueCsv(path.join(dir, `${id}.csv`), inferIntervals(prints, DEFAULT_H[id]));
    console.log(`${id}: ${prints.length} prints ${new Date(prints[0]!.ts * 1000).toISOString()} → ${new Date(prints.at(-1)!.ts * 1000).toISOString()}`);
  } catch (e) {
    console.log(`${id}: FAILED ${String(e).slice(0, 160)}`);
  }
}
if (mode === "seed") console.log("next: pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts");
```

- [ ] **Step 8: Run the tests, then fetch the window data**

Run: `pnpm --filter @fixpoint/replay test`
Expected: PASS.

Run: `pnpm --filter @fixpoint/replay fetch-data`
Expected: one line per venue. At least 3 venues must cover 2025-07-01 → 2025-10-21. OKX usually reports `no data in range` because its history is short. If fewer than 3 venues cover the range, C3 has failed: switch every fetcher symbol to BTC (D3), rerun, and record the change in `docs/04-cruxes.md` and `replay/README.md`.

- [ ] **Step 9: Commit (data included: the replay must run offline)**

```bash
git add replay/src/types.ts replay/src/fetch replay/src/data.ts replay/test/venues.test.ts replay/test/data.test.ts replay/data/*.csv
git commit -m "replay: venue funding history fetchers, CSV store, Oct-2025 window data"
```

### Task 2: Benchmark series (the live rule over history) and seed history (D22)

**Files:**
- Create: `replay/src/series.ts`, `replay/src/seed-cli.ts`
- Test: `replay/test/series.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { buildBenchmarkSeries, readingAt } from "../src/series";
import type { VenueSeries } from "../src/types";

const P = { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const H = 28_800;
const eightH = (id: string, rate: number, n = 6): VenueSeries => ({ id, rows: Array.from({ length: n }, (_, k) => ({ ts: (k + 1) * H, rate, intervalH: 8 })) });
const hourly = (id: string, rate: number, n = 48): VenueSeries => ({ id, rows: Array.from({ length: n }, (_, k) => ({ ts: (k + 1) * 3600, rate, intervalH: 1 })) });

describe("readingAt", () => {
  it("averages prints in (t − window, t]", () => {
    const v: VenueSeries = { id: "h", rows: [{ ts: 3600, rate: 1, intervalH: 1 }, { ts: 7200, rate: 3, intervalH: 1 }, { ts: 10_800, rate: 5, intervalH: 1 }] };
    expect(readingAt(v, 10_800, 7200)).toEqual({ id: "h", ratePerInterval: 4, intervalH: 1, asOfS: 10_800 });
    expect(readingAt(v, 100, 50)).toBeNull();
  });
});

describe("buildBenchmarkSeries", () => {
  it("hourly and 8h venues at the same APR agree; 3 venues → OK", () => {
    const s = buildBenchmarkSeries([eightH("a", 0.0001), eightH("b", 0.0001), hourly("c", 0.0000125)], [2 * H, 3 * H], P);
    expect(s.map((g) => g.status)).toEqual(["OK", "OK"]);
    expect(s[0]!.apr).toBeCloseTo(0.1095, 9);
  });
  it("2 venues → DEGRADED, no rate", () => {
    const s = buildBenchmarkSeries([eightH("a", 0.0001), eightH("b", 0.0001)], [2 * H], P);
    expect(s[0]).toMatchObject({ status: "DEGRADED", apr: null });
  });
  it("a big move goes JUMP_PENDING (no rate) then JUMP_CONFIRMED (rate)", () => {
    const v = (id: string) => ({ id, rows: [1, 2, 3, 4].map((k) => ({ ts: k * H, rate: k < 3 ? 0.0001 : -0.001, intervalH: 8 })) });
    const s = buildBenchmarkSeries([v("a"), v("b"), v("c")], [2 * H, 3 * H, 4 * H], P);
    expect(s.map((g) => g.status)).toEqual(["OK", "JUMP_PENDING", "JUMP_CONFIRMED"]);
    expect(s[1]!.apr).toBeNull();
    expect(s[2]!.apr).toBeCloseTo(-1.095, 9);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/replay test`
Expected: FAIL.

- [ ] **Step 3: Implement `replay/src/series.ts`**

```ts
import { computeBenchmark, type BenchmarkParams, type VenueReading } from "@fixpoint/quant";
import type { GridPoint, VenueSeries } from "./types";

const r9 = (x: number) => Math.round(x * 1e9) / 1e9; // same rounding as the live benchmark (W3 decide)

export function readingAt(v: VenueSeries, t: number, windowS: number): VenueReading | null {
  let sum = 0, n = 0, last = -1;
  for (let k = 0; k < v.rows.length; k++) {
    const r = v.rows[k]!;
    if (r.ts > t) break;
    if (r.ts > t - windowS) { sum += r.rate; n++; last = k; }
  }
  if (n === 0) return null;
  const lr = v.rows[last]!;
  return { id: v.id, ratePerInterval: sum / n, intervalH: lr.intervalH, asOfS: lr.ts };
}

/** The live benchmark rule (D14), run over a grid. `apr` is non-null only where the live agent would have posted. */
export function buildBenchmarkSeries(venues: readonly VenueSeries[], grid: readonly number[], params: BenchmarkParams, windowS = 28_800): GridPoint[] {
  let lastPosted: number | null = null;
  let pendingJump: number | null = null;
  return grid.map((ts, i) => {
    const readings = venues.map((v) => readingAt(v, ts, windowS)).filter((x): x is VenueReading => x !== null);
    const r = computeBenchmark({ readings, nowS: ts, lastPosted, pendingJump, params });
    const apr = r.post && r.aprBenchmark !== null ? r9(r.aprBenchmark) : null;
    if (apr !== null) lastPosted = apr;
    pendingJump = r.pendingJump;
    return { i, ts, apr, status: r.status, venues: r.venues };
  });
}

export function makeGrid(startS: number, endS: number, step: number): number[] {
  const out: number[] = [];
  for (let t = Math.ceil(startS / step) * step; t <= endS; t += step) out.push(t);
  return out;
}
```

If the "JUMP_PENDING then JUMP_CONFIRMED" case fails because `computeBenchmark` confirms on a different step, the W2 rule is the truth: fix the test to match W2's documented behaviour. Do not change quant.

- [ ] **Step 4: Implement `replay/src/seed-cli.ts`** (D22: writes `replay/data/seed-history.json` for the live MM and hedger)

```ts
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, loadVenues } from "./data";
import { REPLAY_CONFIG } from "./config";
import { buildBenchmarkSeries, makeGrid } from "./series";

const venues = loadVenues(path.join(DATA_DIR, "seed"));
if (venues.length < 3) { console.error(`seed: need >= 3 venues, have ${venues.length}`); process.exit(1); }
const first = Math.max(...venues.map((v) => v.rows[0]!.ts));
const last = Math.min(...venues.map((v) => v.rows.at(-1)!.ts));
const series = buildBenchmarkSeries(venues, makeGrid(first, last, 28_800), REPLAY_CONFIG.bench);
const apr = series.flatMap((g) => (g.apr === null ? [] : [g.apr]));
const out = { from: new Date(first * 1000).toISOString(), to: new Date(last * 1000).toISOString(), periodHours: 8, venues: venues.map((v) => v.id), apr };
fs.writeFileSync(path.join(DATA_DIR, "seed-history.json"), JSON.stringify(out) + "\n");
console.log(`seed-history: ${apr.length} points (${out.from} → ${out.to}) from ${out.venues.join(",")}`);
```

(`REPLAY_CONFIG` arrives in Task 5. Until then, write this file but run it only after Task 5.)

- [ ] **Step 5: Run the test to verify it passes, then commit**

Run: `pnpm --filter @fixpoint/replay test`
Expected: PASS.

```bash
git add replay/src/series.ts replay/src/seed-cli.ts replay/test/series.test.ts
git commit -m "replay: live benchmark rule over history; seed-history builder (D22)"
```

---

## Chunk 2: Market model and engine

### Task 3: Book (in-memory contract), passive MM, takers

**Files:**
- Create: `replay/src/book.ts`, `replay/src/passive.ts`, `replay/src/takers.ts`
- Test: `replay/test/market.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { mulberry32 } from "@fixpoint/quant";
import { Book } from "../src/book";
import { passiveQuotes } from "../src/passive";
import { drawTakers, takerChoice } from "../src/takers";

const DT = 28_800 / 31_536_000;

describe("Book (contract settlement maths)", () => {
  it("MM payer loses (K − F) × dt × notional when the taker receives fixed", () => {
    const b = new Book();
    b.open({ side: 0, notional: 10_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(1, 0.05, DT);
    expect(b.cash).toBeCloseTo(-10_000 * 0.05 * DT, 12);
    expect(b.inventory()).toBe(10_000);
    expect(b.notionalPeriods()).toBe(20_000);
  });
  it("MM receiver gains when the taker pays fixed; matures after tenor; null rate pays nothing but counts", () => {
    const b = new Book();
    b.open({ side: 1, notional: 1_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(0, 0.5, DT);       // before start: nothing
    b.settle(1, null, DT);      // no rate: nothing, period consumed
    b.settle(2, 0.0, DT);
    expect(b.cash).toBeCloseTo(1_000 * 0.1 * DT, 12);
    expect(b.live()).toHaveLength(0);
  });
  it("caps: an open that breaks inventory is refused", () => {
    const b = new Book();
    expect(b.canOpen(0, 60_000, 9, { maxInventory: 50_000, maxDv01: 1e9 }, 28_800)).toBe(false);
    expect(b.canOpen(0, 40_000, 9, { maxInventory: 50_000, maxDv01: 1e9 }, 28_800)).toBe(true);
  });
});

describe("passiveQuotes", () => {
  it("is theo ± fixed half spread, symmetric, no skew from inventory", () => {
    const hist = Array.from({ length: 200 }, (_, i) => 0.1 + 0.01 * Math.sin(i));
    const flat = passiveQuotes(hist, { nPeriods: 9, lookback: 540, halfSpread: 0.02, size: 10_000, inventory: 0, inventoryPeriods: 0, caps: { maxInventory: 1e9, maxDv01: 1e9 }, periodSeconds: 28_800 });
    const long = passiveQuotes(hist, { nPeriods: 9, lookback: 540, halfSpread: 0.02, size: 10_000, inventory: 50_000, inventoryPeriods: 450_000, caps: { maxInventory: 1e9, maxDv01: 1e9 }, periodSeconds: 28_800 });
    expect(flat.payer!.fixedApr - flat.receiver!.fixedApr).toBeCloseTo(0.04, 12);
    expect(long.receiver!.fixedApr).toBe(flat.receiver!.fixedApr);
  });
});

describe("takers", () => {
  it("draw the same stream for the same seed (both MMs face identical flow)", () => {
    const p = { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 };
    expect(drawTakers(mulberry32(1), p)).toEqual(drawTakers(mulberry32(1), p));
  });
  it("informed takers pick the side with positive realized edge; null periods pay nothing", () => {
    const q = { receiver: { fixedApr: 0.08, maxNotional: 1 }, payer: { fixedApr: 0.12, maxNotional: 1 } };
    const inf = { informed: true, trade: true, side: 0 as const };
    expect(takerChoice(inf, q, [0.3, 0.3, null])).toBe(1);   // float ≫ ask → pay fixed
    expect(takerChoice(inf, q, [-0.5, 0.0, null])).toBe(0);  // float ≪ bid → receive fixed
    expect(takerChoice(inf, q, [0.1, 0.1])).toBeNull();      // inside the spread → no trade
  });
  it("noise takers trade their drawn side if that quote exists", () => {
    const q = { receiver: null, payer: { fixedApr: 0.12, maxNotional: 1 } };
    expect(takerChoice({ informed: false, trade: true, side: 1 }, q, [])).toBe(1);
    expect(takerChoice({ informed: false, trade: true, side: 0 }, q, [])).toBeNull();
    expect(takerChoice({ informed: false, trade: false, side: 1 }, q, [])).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/replay test`
Expected: FAIL.

- [ ] **Step 3: Implement `replay/src/book.ts`**

```ts
export interface Swap { side: 0 | 1; notional: number; K: number; start: number; tenor: number } // side = what the TAKER got
const YEAR = 31_536_000;

/** One MM's view of FundingSwap: settlement cash, inventory, DV01 caps. MM is payer when the taker took RECEIVER (0). */
export class Book {
  private swaps: Swap[] = [];
  cash = 0;
  fills = 0;
  volume = 0;

  live(): readonly Swap[] { return this.swaps; }
  /** Contract mmInventory: MM net payer notional. */
  inventory(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? w.notional : -w.notional), 0); }
  /** Contract mmNotionalPeriods: signed Σ notional × tenor. */
  notionalPeriods(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? 1 : -1) * w.notional * w.tenor, 0); }

  canOpen(side: 0 | 1, notional: number, tenor: number, caps: { maxInventory: number; maxDv01: number }, periodSeconds: number): boolean {
    const sgn = side === 0 ? 1 : -1;
    const inv = this.inventory() + sgn * notional;
    const np = this.notionalPeriods() + sgn * notional * tenor;
    return Math.abs(inv) <= caps.maxInventory && (Math.abs(np) * periodSeconds) / YEAR / 1e4 <= caps.maxDv01;
  }
  open(s: Swap): void { this.swaps.push(s); this.fills++; this.volume += s.notional; }

  /** Pay period i at rate F (null = no posted rate: nothing paid), then drop swaps whose last period is i. */
  settle(i: number, F: number | null, dt: number): void {
    for (const w of this.swaps) {
      if (F === null || i < w.start || i >= w.start + w.tenor) continue;
      const receiverPnl = w.notional * (w.K - F) * dt;
      this.cash += w.side === 0 ? -receiverPnl : receiverPnl;
    }
    this.swaps = this.swaps.filter((w) => i < w.start + w.tenor - 1);
  }
}
```

- [ ] **Step 4: Implement `replay/src/passive.ts`**

```ts
import { swapTheo, type QuoteSide } from "@fixpoint/quant";

const YEAR = 31_536_000;
export interface PassiveParams {
  nPeriods: number; lookback: number; halfSpread: number; size: number;
  inventory: number; inventoryPeriods: number; caps: { maxInventory: number; maxDv01: number }; periodSeconds: number;
}

/** The Voltz-style LP: theo ± fixed spread, no inventory skew, no LLM, no pause. Same caps as the contract. */
export function passiveQuotes(history: readonly number[], p: PassiveParams): { theo: number; receiver: QuoteSide | null; payer: QuoteSide | null } {
  const theo = swapTheo(history.slice(-p.lookback), p.nPeriods, p.lookback);
  const dv = (np: number) => (Math.abs(np) * p.periodSeconds) / YEAR / 1e4;
  const ok = (sgn: number) => Math.abs(p.inventory + sgn * p.size) <= p.caps.maxInventory && dv(p.inventoryPeriods + sgn * p.size * p.nPeriods) <= p.caps.maxDv01;
  return {
    theo,
    receiver: ok(1) ? { fixedApr: theo - p.halfSpread, maxNotional: p.size } : null,
    payer: ok(-1) ? { fixedApr: theo + p.halfSpread, maxNotional: p.size } : null,
  };
}
```

- [ ] **Step 5: Implement `replay/src/takers.ts`**

```ts
import type { QuoteSide } from "@fixpoint/quant";
import type { TakerParams } from "./types";

export interface Draw { informed: boolean; trade: boolean; side: 0 | 1 }

/** Always consumes exactly 3 draws per taker, so the stream stays aligned whatever the quotes are. */
export function drawTakers(rng: () => number, p: TakerParams): Draw[] {
  return Array.from({ length: p.perPeriod }, () => {
    const a = rng(), b = rng(), c = rng();
    return { informed: a < p.pInformed, trade: b < p.pNoiseTrade, side: c < 0.5 ? 0 : 1 };
  });
}

/**
 * Informed: knows the swap's realized floating legs and takes the side with positive edge (spec §5.7, "knows the next move").
 * Noise: trades its drawn side with probability pNoiseTrade.
 */
export function takerChoice(d: Draw, q: { receiver: QuoteSide | null; payer: QuoteSide | null }, future: readonly (number | null)[]): 0 | 1 | null {
  if (!d.informed) {
    if (!d.trade) return null;
    return (d.side === 0 ? q.receiver : q.payer) ? d.side : null;
  }
  const paid = future.filter((f): f is number => f !== null);
  if (q.payer && paid.reduce((s, f) => s + (f - q.payer!.fixedApr), 0) > 0) return 1;
  if (q.receiver && paid.reduce((s, f) => s + (q.receiver!.fixedApr - f), 0) > 0) return 0;
  return null;
}
```

- [ ] **Step 6: Run the test to verify it passes, then commit**

Run: `pnpm --filter @fixpoint/replay test`
Expected: PASS.

```bash
git add replay/src/book.ts replay/src/passive.ts replay/src/takers.ts replay/test/market.test.ts
git commit -m "replay: in-memory contract book, passive LP, seeded informed/noise takers"
```

### Task 4: Engine (Fixpoint = the live `decideMm`)

**Files:**
- Create: `replay/src/engine.ts`, `replay/src/tape.ts`
- Test: `replay/test/engine.test.ts`, `replay/test/golden.hash`

- [ ] **Step 1: Write the failing test**

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { MmPerceptionRaw } from "@fixpoint/quant";
import { runReplay } from "../src/engine";
import { tapePerceiver, TapeMismatchError } from "../src/tape";
import type { ReplayConfig, VenueSeries } from "../src/types";

const H = 28_800;
const T0 = 1_750_000_000 - (1_750_000_000 % H);
// Synthetic: 3 venues, calm sine, a crash to −150% APR at k=230..235, then recovery.
const rateAt = (k: number) => (k >= 230 && k < 236 ? -1.5 : 0.1 + 0.05 * Math.sin(k / 9)) / 1095;
const venue = (id: string, wobble: number): VenueSeries => ({ id, rows: Array.from({ length: 290 }, (_, k) => ({ ts: T0 + k * H, rate: rateAt(k) * (1 + wobble), intervalH: 8 })) });
const VENUES = [venue("a", 0), venue("b", 0.01), venue("c", -0.01)];
const CFG: ReplayConfig = {
  warmupStartS: T0, windowStartS: T0 + 200 * H, windowEndS: T0 + 270 * H, periodSeconds: H, nPeriods: 9,
  bench: { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
  quote: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: H, lookback: 540 },
  caps: { maxInventory: 100_000, maxDv01: 1_000 }, passiveHalfSpread: 0.02,
  takers: { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 }, takerSeed: 20251010,
  minPauseSeconds: H, headlineWindowS: 86_400, model: "test",
};
const panicNearCrash = async (ts: number): Promise<MmPerceptionRaw | null> =>
  ts >= T0 + 229 * H && ts < T0 + 240 * H ? { regime: "panic", spreadMultiplier: 3, sizeMultiplier: 0.2, pause: ts < T0 + 232 * H, reason: "crash" } : { regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "calm" };

describe("runReplay", () => {
  it("is deterministic (same inputs → same hash)", async () => {
    const a = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    const b = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it("matches the golden hash (UPDATE_GOLDEN=1 rewrites it after an intended change)", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    const p = path.join(import.meta.dirname, "golden.hash");
    if (process.env.UPDATE_GOLDEN === "1" || !fs.existsSync(p)) fs.writeFileSync(p, r.hash + "\n");
    expect(r.hash).toBe(fs.readFileSync(p, "utf8").trim());
  });
  it("records both MMs per period; no trades in no-rate periods; all swaps run off", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    expect(r.periods.length).toBeGreaterThan(70);
    for (const p of r.periods.filter((x) => x.apr === null)) { expect(p.passive.fills).toBe(0); expect(p.agent.fills).toBe(0); }
    expect(r.periods.some((p) => p.agent.decision === "PAUSE")).toBe(true);
    expect(r.summary.passive.openAtEnd).toBe(0);
    expect(r.summary.agent.openAtEnd).toBe(0);
  });
  it("an LLM asking to tighten cannot make the agent quote tighter than calm", async () => {
    const tighten = async () => ({ regime: "calm" as const, spreadMultiplier: 0.01, sizeMultiplier: 10, pause: false, reason: "tighten" });
    const calm = async () => ({ regime: "calm" as const, spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "calm" });
    const a = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, tighten);
    const b = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, calm);
    expect(a.summary.agent).toEqual(b.summary.agent);
  });
});

describe("tapePerceiver", () => {
  it("replays recorded raw output only when the prompt input hash matches", async () => {
    const raw = { regime: "calm" as const, spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "r" };
    const { sha256Hex } = await import("@fixpoint/shared");
    const tape = { model: "m", recordedAt: "x", entries: { "100": { inputHash: sha256Hex("hello"), raw, error: null } } };
    const p = tapePerceiver(tape, { allowMissing: false });
    expect(await p(100, "hello")).toEqual(raw);
    await expect(p(100, "changed")).rejects.toBeInstanceOf(TapeMismatchError);
    await expect(p(200, "x")).rejects.toThrow(/no tape entry/);
    expect(await tapePerceiver(tape, { allowMissing: true })(200, "x")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/replay test`
Expected: FAIL.

- [ ] **Step 3: Implement `replay/src/tape.ts`**

```ts
import type { MmPerceptionRaw } from "@fixpoint/quant";
import { sha256Hex } from "@fixpoint/shared";

export interface TapeEntry { inputHash: string; raw: MmPerceptionRaw | null; error: string | null }
export interface Tape { model: string; recordedAt: string; entries: Record<string, TapeEntry> }
export type Perceiver = (ts: number, input: string) => Promise<MmPerceptionRaw | null>;
export class TapeMismatchError extends Error {}

/** Replays recorded LLM output. A changed prompt input means the tape is stale: stop rather than replay a mismatched answer. */
export function tapePerceiver(tape: Tape, o: { allowMissing: boolean }): Perceiver {
  return async (ts, input) => {
    const e = tape.entries[String(ts)];
    if (!e) { if (o.allowMissing) return null; throw new Error(`no tape entry for ${new Date(ts * 1000).toISOString()} (re-record: pnpm --filter @fixpoint/replay record-tape)`); }
    if (e.inputHash !== sha256Hex(input)) throw new TapeMismatchError(`tape input mismatch at ${new Date(ts * 1000).toISOString()}: re-record the tape`);
    return e.raw;
  };
}
```

- [ ] **Step 4: Implement `replay/src/engine.ts`**

```ts
import { mulberry32 } from "@fixpoint/quant";
import { buildPerceptionInput, decideMm, recentHeadlines } from "@fixpoint/market-maker";
import { fusdToUnits, sha256Hex, unitsToFusd, wadToApr } from "@fixpoint/shared";
import { Book } from "./book";
import { passiveQuotes } from "./passive";
import { buildBenchmarkSeries, makeGrid } from "./series";
import { drawTakers, takerChoice } from "./takers";
import type { Perceiver } from "./tape";
import type { Headline, ReplayConfig, VenueSeries } from "./types";

const YEAR = 31_536_000;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const nz = (x: number | null | undefined) => (x === null || x === undefined ? null : r6(x));

export interface SideRow { bid: number | null; ask: number | null; inv: number; pnl: number; fills: number }
export interface PeriodRow {
  i: number; ts: number; apr: number | null; status: string;
  passive: SideRow;
  agent: SideRow & { decision: string; regime: string | null; spreadMult: number | null; sizeMult: number | null; clamped: string | null };
}
export interface MmSummary { pnl: number; maxDrawdown: number; fills: number; volume: number; openAtEnd: number }
export interface ReplayResult {
  meta: { windowStart: string; windowEnd: string; periodSeconds: number; nPeriods: number; venues: string[]; dataHash: string; cfg: ReplayConfig };
  periods: PeriodRow[];
  summary: { passive: MmSummary; agent: MmSummary; agentMinusPassive: number };
  hash: string;
}

export async function runReplay(input: { venues: VenueSeries[]; headlines: Headline[]; cfg: ReplayConfig }, perceive: Perceiver): Promise<ReplayResult> {
  const { venues, headlines, cfg } = input;
  const P = cfg.periodSeconds, n = cfg.nPeriods, dt = P / YEAR;
  const tailEnd = cfg.windowEndS + (n + 1) * P;
  const series = buildBenchmarkSeries(venues, makeGrid(cfg.warmupStartS, tailEnd, P), cfg.bench, P);
  const rates = series.map((g) => g.apr);
  const heads = headlines.map((h) => ({ atS: h.ts, text: h.text }));

  const passive = new Book(), agent = new Book();
  const rngP = mulberry32(cfg.takerSeed), rngA = mulberry32(cfg.takerSeed);
  const history: number[] = [];
  let paused = false, pausedSince: number | null = null;
  const rows: PeriodRow[] = [];

  for (const g of series) {
    passive.settle(g.i, g.apr, dt);
    agent.settle(g.i, g.apr, dt);
    if (g.apr !== null) history.push(g.apr);
    if (g.ts < cfg.windowStartS) continue;
    const quoting = g.ts < cfg.windowEndS;
    const fresh = g.apr !== null;

    // Passive LP
    const pq = quoting && fresh
      ? passiveQuotes(history, { nPeriods: n, lookback: cfg.quote.lookback, halfSpread: cfg.passiveHalfSpread, size: cfg.quote.baseSize,
          inventory: passive.inventory(), inventoryPeriods: passive.notionalPeriods(), caps: cfg.caps, periodSeconds: P })
      : { receiver: null, payer: null };

    // Fixpoint MM: the live agent's perception input and decideMm, unchanged.
    let aq: { receiver: { fixedApr: number; maxNotional: number } | null; payer: { fixedApr: number; maxNotional: number } | null } = { receiver: null, payer: null };
    let agentInfo: Pick<PeriodRow["agent"], "decision" | "regime" | "spreadMult" | "sizeMult" | "clamped"> = { decision: "-", regime: null, spreadMult: null, sizeMult: null, clamped: null };
    if (quoting) {
      const inv = agent.inventory();
      const facts = {
        recentRates: history.slice(-24), status: g.status, q: inv / cfg.caps.maxInventory,
        venues: g.venues.map((v) => ({ id: v.id, apr: v.apr, outlier: v.outlier, stale: v.stale })),
        headlines: recentHeadlines(heads, g.ts, cfg.headlineWindowS, 5),
      };
      const raw = await perceive(g.ts, buildPerceptionInput(facts));
      const d = decideMm({
        history, nowS: g.ts, lastPeriod: g.i, fresh,
        inventoryUnits: fusdToUnits(inv), notionalPeriodsUnits: fusdToUnits(agent.notionalPeriods()),
        maxInventoryUnits: fusdToUnits(cfg.caps.maxInventory), maxDv01Units: fusdToUnits(cfg.caps.maxDv01),
        chainPaused: paused, pausedSinceS: pausedSince, minPauseSeconds: cfg.minPauseSeconds, nPeriods: n, quoteTtlS: P,
        mmAddress: "0x" + "00".repeat(20), nonceBase: BigInt(g.i) * 10n, model: cfg.model, params: cfg.quote,
      }, raw);
      if (d.pauseAction === "pause") { paused = true; pausedSince = g.ts; }
      if (d.pauseAction === "unpause") { paused = false; pausedSince = null; }
      for (const q of d.quotes) {
        const side = { fixedApr: wadToApr(q.fixedAprWad), maxNotional: unitsToFusd(q.maxNotional) };
        if (q.side === 0) aq.receiver = side; else aq.payer = side;
      }
      const llm = d.decision.llm;
      agentInfo = { decision: d.decision.decision, regime: llm?.regime ?? null, spreadMult: (llm?.applied.spreadMultiplier as number) ?? null, sizeMult: (llm?.applied.sizeMultiplier as number) ?? null, clamped: (d.decision.quant.clamped as string | null) ?? null };
    }

    // Same taker stream against both books; each quote fills at most once (nonce).
    const future = Array.from({ length: n }, (_, k) => rates[g.i + 1 + k] ?? null);
    const fill = (book: Book, rng: () => number, q: typeof aq) => {
      const live = { ...q };
      let fills = 0;
      for (const d of drawTakers(rng, cfg.takers)) {
        const side = takerChoice(d, live, future);
        if (side === null) continue;
        const quote = side === 0 ? live.receiver! : live.payer!;
        const notional = Math.min(quote.maxNotional, cfg.takers.notional);
        if (!book.canOpen(side, notional, n, cfg.caps, P)) continue; // contract InventoryCap / Dv01Cap revert
        book.open({ side, notional, K: quote.fixedApr, start: g.i + 1, tenor: n });
        fills++;
        if (side === 0) live.receiver = null; else live.payer = null;
      }
      return fills;
    };
    const pf = fill(passive, rngP, pq);
    const af = fill(agent, rngA, aq);

    rows.push({
      i: g.i, ts: g.ts, apr: g.apr, status: g.status,
      passive: { bid: nz(pq.receiver?.fixedApr), ask: nz(pq.payer?.fixedApr), inv: r6(passive.inventory()), pnl: r6(passive.cash), fills: pf },
      agent: { bid: nz(aq.receiver?.fixedApr), ask: nz(aq.payer?.fixedApr), inv: r6(agent.inventory()), pnl: r6(agent.cash), fills: af, ...agentInfo },
    });
  }

  const summarize = (b: Book, key: "passive" | "agent"): MmSummary => {
    let peak = 0, mdd = 0;
    for (const r of rows) { peak = Math.max(peak, r[key].pnl); mdd = Math.max(mdd, peak - r[key].pnl); }
    return { pnl: r6(b.cash), maxDrawdown: r6(mdd), fills: b.fills, volume: b.volume, openAtEnd: b.live().length };
  };
  const summary = { passive: summarize(passive, "passive"), agent: summarize(agent, "agent"), agentMinusPassive: r6(agent.cash - passive.cash) };
  const meta = {
    windowStart: new Date(cfg.windowStartS * 1000).toISOString(), windowEnd: new Date(cfg.windowEndS * 1000).toISOString(),
    periodSeconds: P, nPeriods: n, venues: venues.map((v) => v.id), dataHash: sha256Hex(venues), cfg,
  };
  return { meta, periods: rows, summary, hash: sha256Hex({ meta, periods: rows, summary }) };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter @fixpoint/replay test`
Expected: PASS. The first run writes `replay/test/golden.hash`. Run the suite a second time and confirm it still passes, which proves determinism across processes.

If "LLM asking to tighten cannot make the agent quote tighter" fails, that is a rule-1 bug in quant or `decideMm`. Stop and report it; do not edit the test.

- [ ] **Step 6: Commit**

```bash
git add replay/src/engine.ts replay/src/tape.ts replay/test/engine.test.ts replay/test/golden.hash
git commit -m "replay: deterministic engine running the live decideMm vs passive LP; tape with input-hash guard"
```

### Task 5: Config and the `pnpm replay` CLI

**Files:**
- Create: `replay/src/config.ts`, `replay/src/cli.ts`

- [ ] **Step 1: Implement `replay/src/config.ts`**

```ts
import type { ReplayConfig } from "./types";

const iso = (s: string) => Math.floor(Date.parse(s) / 1000);
const H8 = 28_800;

/**
 * Live defaults (W0 config, W1 deploy) for every shared knob, so the replay judges the same policy that runs on testnet.
 * Caps: maxInventory = live CAP_MAX_INVENTORY (500k). DV01 per fUSD scales with period length, so the live cap
 * (50_000 units = 0.05 fUSD/bp at 300 s periods) is scaled by 28800/300 = 96 → 4.8 fUSD/bp: the same book in tenor terms.
 */
export const REPLAY_CONFIG: ReplayConfig = {
  warmupStartS: iso("2025-07-01T00:00:00Z"),
  windowStartS: iso("2025-10-03T00:00:00Z"),
  windowEndS: iso("2025-10-17T00:00:00Z"),
  periodSeconds: H8,
  nPeriods: 9,
  bench: { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
  quote: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: H8, lookback: 540 },
  caps: { maxInventory: 500_000, maxDv01: 4.8 },
  passiveHalfSpread: 0.02,
  takers: { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 },
  takerSeed: 20_251_010,
  minPauseSeconds: H8,
  headlineWindowS: 86_400,
  model: "claude-sonnet-5-5",
};
```

- [ ] **Step 2: Implement `replay/src/cli.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { REPLAY_CONFIG } from "./config";
import { loadHeadlines, loadVenues, REPLAY_DIR, RESULTS_DIR } from "./data";
import { runReplay } from "./engine";
import { tapePerceiver, type Tape } from "./tape";

const check = process.argv.includes("--check");
const tapePath = path.join(REPLAY_DIR, "llm-tape.json");
if (!fs.existsSync(tapePath)) { console.error("missing replay/llm-tape.json: run `pnpm --filter @fixpoint/replay record-tape` once"); process.exit(1); }
const tape = JSON.parse(fs.readFileSync(tapePath, "utf8")) as Tape;
const venues = loadVenues();
if (venues.length < 3) { console.error(`need >= 3 venue CSVs in replay/data, found ${venues.length}`); process.exit(1); }

const r = await runReplay({ venues, headlines: loadHeadlines(), cfg: { ...REPLAY_CONFIG, model: tape.model } }, tapePerceiver(tape, { allowMissing: false }));
fs.mkdirSync(RESULTS_DIR, { recursive: true });
fs.writeFileSync(path.join(RESULTS_DIR, "oct2025.json"), JSON.stringify(r) + "\n");

const fmt = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
console.log(`Oct-2025 replay  ${r.meta.windowStart} → ${r.meta.windowEnd}  venues ${r.meta.venues.join(",")}`);
console.log(`                      PnL (fUSD)   max drawdown   fills   volume`);
for (const k of ["passive", "agent"] as const) {
  const s = r.summary[k];
  console.log(`${k.padEnd(12)} ${fmt(s.pnl).padStart(16)} ${fmt(s.maxDrawdown).padStart(14)} ${String(s.fills).padStart(7)} ${fmt(s.volume).padStart(8)}`);
}
console.log(`agent − passive: ${fmt(r.summary.agentMinusPassive)} fUSD`);
console.log(`hash ${r.hash}`);

const hashFile = path.join(RESULTS_DIR, "oct2025.hash");
if (check) {
  const want = fs.readFileSync(hashFile, "utf8").trim();
  if (want !== r.hash) { console.error(`FAIL: hash ${r.hash} != committed ${want}`); process.exit(1); }
  console.log("PASS: matches committed hash");
} else {
  fs.writeFileSync(hashFile, r.hash + "\n");
}
```

- [ ] **Step 3: Typecheck and commit**

Run: `pnpm --filter @fixpoint/replay typecheck`
Expected: no errors.

```bash
git add replay/src/config.ts replay/src/cli.ts
git commit -m "replay: config at live defaults and the pnpm replay CLI (--check compares the committed hash)"
```

- [ ] **Step 4: Build the seed history for the live agents** (D22, unblocks the W4/W5 live runs)

Run: `pnpm --filter @fixpoint/replay fetch-data --seed && pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts`
Expected: `seed-history: ~540 points (...)`.

```bash
git add replay/data/seed replay/data/seed-history.json
git commit -m "replay: 180-day 8h benchmark seed history for the live agents (D22)"
```

---

## Chunk 3: The LLM tape and the real run

### Task 6: Headlines and tape recording (needs W4 Task 3 and an Anthropic credential)

**Files:**
- Create: `replay/data/headlines.json`, `replay/scripts/record-tape.ts`

- [ ] **Step 1: Curate `replay/data/headlines.json`.** List real HBAR and crypto-market headlines from 2025-10-01 to 2025-10-17, including the 2025-10-10 tariff announcement and the liquidation cascade that followed. Use this format:

```json
[
  { "ts": "2025-10-10T20:50:00Z", "text": "<the headline as published>", "url": "https://<source article>" }
]
```

Each entry must be a real published headline with a working URL and the publication time. Do not write or paraphrase entries. A reviewer will open every URL. Use 8–20 entries. Fewer is fine; an invented one is not.

- [ ] **Step 2: Implement `replay/scripts/record-tape.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { perceive } from "@fixpoint/market-maker";
import { loadEnvFiles, sha256Hex } from "@fixpoint/shared";
import { REPLAY_CONFIG } from "../src/config";
import { loadHeadlines, loadVenues, REPLAY_DIR } from "../src/data";
import { runReplay } from "../src/engine";
import type { Tape } from "../src/tape";

loadEnvFiles();
const model = process.env.LLM_MODEL ?? REPLAY_CONFIG.model;
const tape: Tape = { model, recordedAt: new Date().toISOString(), entries: {} };
let calls = 0;

// Runs the engine once with the real model. The agent's inventory (and so the next prompt) depends on earlier
// answers, so recording has to follow the same sequential path that replay will take.
await runReplay({ venues: loadVenues(), headlines: loadHeadlines(), cfg: { ...REPLAY_CONFIG, model } }, async (ts, input) => {
  const r = await perceive(input, { model, timeoutMs: 30_000 });
  tape.entries[String(ts)] = { inputHash: sha256Hex(input), raw: r.raw, error: r.error };
  if (++calls % 5 === 0) process.stdout.write(`${calls} `);
  return r.raw;
});
fs.writeFileSync(path.join(REPLAY_DIR, "llm-tape.json"), JSON.stringify(tape, null, 1) + "\n");
const errors = Object.values(tape.entries).filter((e) => e.error).length;
console.log(`\ntape: ${calls} entries, ${errors} errors (errors replay as the cautious default, exactly as live), model ${model}`);
```

- [ ] **Step 3: Record**

Credentials: `ant auth login   # or set ANTHROPIC_API_KEY`

Run: `pnpm --filter @fixpoint/replay record-tape`
Expected: about 42 calls (14 days × 3 periods), then `tape: 42 entries, 0 errors`. A few errors are acceptable and disclosed. If more than 10% fail, find out why (credentials, model id) before going on.

- [ ] **Step 4: Run the replay and check reproducibility**

Run: `pnpm replay && pnpm replay -- --check`
Expected: the summary table, then `hash 0x…`, then `PASS: matches committed hash`.

Read the numbers. The thesis is that the agent loses less than passive around 2025-10-10. Whatever the result, report it honestly. If the agent does worse, do **not** tune parameters to flip it. Record the result and the "why" in `docs/04-cruxes.md`, and tell the coordinator.

- [ ] **Step 5: Write `replay/README.md`.** Cover:
- what is replayed;
- the replay conventions block from the top of this file;
- the data sources and venues used (from C3);
- the tape disclosure: one recorded real run, the model id, `recordedAt`, and the input-hash guard;
- how to reproduce: `pnpm replay -- --check`;
- the summary table and hash.

- [ ] **Step 6: Commit**

```bash
git add replay/data/headlines.json replay/scripts/record-tape.ts replay/llm-tape.json replay/results replay/README.md docs/04-cruxes.md
git commit -m "replay: recorded LLM tape, Oct-2025 results and hash, README disclosure"
```

Tell W7 and W8: "`replay/results/oct2025.json` is ready", with its hash and the passive and agent PnL.
