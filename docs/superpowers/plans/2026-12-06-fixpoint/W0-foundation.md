# W0 · Foundation and frozen interfaces Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first (rules, conventions, ownership, decisions D12–D23).

**Goal:** Freeze every interface the parallel workstreams build against, then tag `interfaces-v1`. That covers the units, the HCS message schemas, EIP-712, config, the HCS and mirror helpers, the LLM helper, `IFundingSwap.sol` and its ABI, the quant signatures, the package skeletons, and the testnet setup script.

**Architecture:** `packages/shared` is a dependency-light TS library imported by every agent, the replay, the dashboard and the scripts. `packages/quant` gets its frozen types and stub modules here, and W2 fills them. `contracts/` gets the Hardhat skeleton and the frozen interface, and W1 implements it.

**Tech Stack:** TypeScript, zod 4, `@hashgraph/sdk`, ethers 6, `@anthropic-ai/sdk`, Hardhat 2, vitest.

**Prerequisite:** Chunk 0 of `00-index.md` is done and the crux results are recorded. Apply any crux fallback where a task below says so.

**Owns:** `packages/shared/**`, `packages/quant/src/{types,index}.ts`, `contracts/contracts/IFundingSwap.sol`, `contracts/{package.json,hardhat.config.ts,tsconfig.json}`, `scripts/setup-testnet.ts`, `scripts/src/env-file.ts`, root config, `docs/03-decisions.md`, `docs/08-interface-requests.md`, and the skeleton `package.json` of every workspace.

---

## Chunk 1: Decisions, package skeletons, units, schemas

### Task 1: Record decisions D12–D23 before code

**Files:**
- Modify: `docs/03-decisions.md`, `docs/05-honesty-table.md`
- Create: `docs/08-interface-requests.md`

- [ ] **Step 1: Append D12–D23 to `docs/03-decisions.md`.** Copy each entry from the "Design refinements" section of `00-index.md` in the file's format: `## Dn · title`, then `- **Why:**` and `- **Gave up:**` lines. Use these "gave up" texts: D12 "posting a rate that skips the jump check without an on-chain proof (verify checks it after the fact)"; D13 "a pure HCS-only approval"; D14 "agents owning their own maths"; D15 "an out-of-band injection API"; D16 "Foundry's speed"; D17 "numpy's RNG"; D18 "a single-hop deposit"; D19 "multiple MMs (v2)"; D20 "retries (a retry would delay a cautious default)"; D21 "a mean-based tie-break"; D22 "a pure live history (disclosed)"; D23 "a hedge-sizing function in the frozen quant surface".

- [ ] **Step 2: Add these rows to `docs/05-honesty-table.md`**

```markdown
| Attack buttons "bad venue" and "kill oracle" | **Simulated input** | Sent as NEWS-topic INJECT/CONTROL messages that the benchmark honours only in DEMO_MODE (D15); the on-chain refusals they trigger are real |
| Live-demo rate history | **Seeded** | 180 days of 8h benchmark history are prepended to the 300 s live series (D22) |
```

- [ ] **Step 3: Create `docs/08-interface-requests.md`**

```markdown
# 08 · Interface change requests

Only W0 edits frozen interfaces (`packages/shared`, `IFundingSwap.sol`, `packages/quant/src/{types,index}.ts`). To request a change, append an entry. W0 applies it, bumps the tag (`interfaces-v2`, …) and notes the result here.

| Date | From | File | Change requested | Why | Status |
|---|---|---|---|---|---|
```

- [ ] **Step 4: Commit**

```bash
git add docs/03-decisions.md docs/05-honesty-table.md docs/08-interface-requests.md
git commit -m "docs: record plan decisions D12-D23 and interface request log"
```

### Task 2: Workspace package skeletons (all deps installed once)

Installing every known dependency now keeps later workstreams from fighting over `pnpm-lock.yaml`.

**Files:**
- Create: `packages/shared/{package.json,tsconfig.json,vitest.config.ts,src/index.ts}`
- Create: `packages/quant/{package.json,tsconfig.json,vitest.config.ts}`
- Create: `agents/{benchmark,market-maker,hedger}/{package.json,tsconfig.json}`
- Create: `replay/{package.json,tsconfig.json}`, `apps/dashboard/package.json`

- [ ] **Step 1: Create the TS library `package.json` files.** Use this template, replacing `<name>`, `<deps>` and `<scripts>` per the table below:

```json
{
  "name": "@fixpoint/<name>",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "test": "vitest run --passWithNoTests", "typecheck": "tsc -p tsconfig.json" }
}
```

| Package dir | name | extra scripts |
|---|---|---|
| `packages/shared` | `shared` | none |
| `packages/quant` | `quant` | `"parity:fixtures": "../../../nautilus_lab/.venv/bin/python parity/make_fixtures.py"` |
| `agents/benchmark` | `benchmark` | `"start": "tsx src/main.ts"` |
| `agents/market-maker` | `market-maker` | `"start": "tsx src/main.ts"` |
| `agents/hedger` | `hedger` | `"start": "tsx src/main.ts"`, `"approve": "tsx src/approve.ts"`, `"approve-direct": "tsx src/approve-direct.ts"` |
| `replay` | `replay` | `"replay": "tsx src/cli.ts"`, `"fetch-data": "tsx src/fetch/cli.ts"`, `"record-tape": "tsx scripts/record-tape.ts"` |

Every one of these packages gets `tsconfig.json`:

```json
{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts", "test/**/*.ts", "scripts/**/*.ts"] }
```

`replay/tsconfig.json` uses `"extends": "../tsconfig.base.json"`.

- [ ] **Step 2: Create `packages/shared/src/index.ts`** with a placeholder `export {};` (later tasks fill it in).

- [ ] **Step 3: Install dependencies**

```bash
pnpm --filter @fixpoint/shared add zod@^4 @hashgraph/sdk ethers@^6 @anthropic-ai/sdk dotenv
pnpm --filter @fixpoint/quant add -D vitest
pnpm --filter @fixpoint/benchmark --filter @fixpoint/market-maker --filter @fixpoint/hedger --filter @fixpoint/replay add @fixpoint/shared@workspace:* @fixpoint/quant@workspace:*
pnpm --filter @fixpoint/benchmark --filter @fixpoint/market-maker --filter @fixpoint/hedger add @hashgraph/sdk ethers@^6 zod@^4
pnpm --filter @fixpoint/market-maker --filter @fixpoint/hedger add @anthropic-ai/sdk
pnpm --filter @fixpoint/hedger add long
pnpm --filter @fixpoint/replay add @fixpoint/market-maker@workspace:* zod@^4
pnpm --filter @fixpoint/scripts add @fixpoint/shared@workspace:* @fixpoint/quant@workspace:*
pnpm -r add -D vitest tsx typescript @types/node
```

Expected: the install succeeds and `pnpm -r ls --depth -1` lists all workspaces. (`apps/dashboard` is created by W7 with `create-next-app`. Do not create it here.)

- [ ] **Step 4: Run the empty test suite**

Run: `pnpm test`
Expected: every package exits 0 (`--passWithNoTests`).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: workspace package skeletons with all known dependencies"
```

### Task 3: `units.ts`, the only place units convert

**Files:**
- Create: `packages/shared/src/units.ts`
- Test: `packages/shared/test/units.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { aprToWad, currentPeriod, fusdToUnits, periodPaymentUnits, toApr, tsToNanos, unitsToFusd, wadToApr, WAD } from "../src/units";

describe("units (spec §4)", () => {
  it("normalises per-interval funding to APR", () => {
    expect(toApr(0.0001, 8)).toBeCloseTo(0.1095, 12);
    expect(toApr(0.0000125, 1)).toBeCloseTo(0.1095, 12);
    expect(toApr(0.00005, 4)).toBeCloseTo(0.1095, 12);
    expect(() => toApr(0.0001, 0)).toThrow();
  });
  it("round-trips APR <-> WAD at 1e-9 APR precision, including negatives", () => {
    expect(aprToWad(0.1095)).toBe(109_500_000_000_000_000n);
    expect(aprToWad(-3)).toBe(-3n * WAD);
    expect(wadToApr(aprToWad(-0.123456789))).toBeCloseTo(-0.123456789, 12);
    expect(() => aprToWad(Number.NaN)).toThrow();
  });
  it("converts fUSD to 6-decimal base units", () => {
    expect(fusdToUnits(1.5)).toBe(1_500_000n);
    expect(unitsToFusd(2_000_001n)).toBe(2.000001);
  });
  it("computes the period payment with Solidity truncation toward zero", () => {
    const n = fusdToUnits(1_000_000);
    expect(periodPaymentUnits(n, aprToWad(0.10), aprToWad(0.05), 300)).toBe(475_646n);
    expect(periodPaymentUnits(n, aprToWad(0.05), aprToWad(0.10), 300)).toBe(-475_646n);
    expect(periodPaymentUnits(n, aprToWad(0.10), aprToWad(-0.20), 300)).toBe(2_853_881n);
  });
  it("derives the period index from unix seconds", () => {
    expect(currentPeriod(1_765_000_123, 300)).toBe(5_883_333);
  });
  it("orders HCS consensus timestamps exactly", () => {
    expect(tsToNanos("1765000000.000000001")).toBe(1_765_000_000_000_000_001n);
    expect(tsToNanos("1765000000.5")).toBe(1_765_000_000_500_000_000n);
    expect(tsToNanos("1765000000")).toBe(1_765_000_000_000_000_000n);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL with "Failed to resolve import ../src/units".

- [ ] **Step 3: Implement `packages/shared/src/units.ts`**

```ts
/** Spec §4 units. Every conversion between off-chain numbers and on-chain integers goes through here. */
export const WAD = 10n ** 18n;
export const FUSD_DECIMALS = 6;
export const YEAR_SECONDS = 31_536_000;
export const HOURS_PER_YEAR = 8760;

/** apr = rate_per_interval × (8760 / interval_hours) */
export function toApr(ratePerInterval: number, intervalH: number): number {
  if (!(intervalH > 0) || !Number.isFinite(ratePerInterval)) throw new Error(`bad funding input ${ratePerInterval}/${intervalH}h`);
  return ratePerInterval * (HOURS_PER_YEAR / intervalH);
}

/** APR decimal → WAD int, rounded to 1e-9 APR so the result is deterministic. */
export function aprToWad(apr: number): bigint {
  if (!Number.isFinite(apr)) throw new Error(`non-finite APR ${apr}`);
  return BigInt(Math.round(apr * 1e9)) * 10n ** 9n;
}

export function wadToApr(wad: bigint): number {
  return Number(wad) / 1e18;
}

export function fusdToUnits(fusd: number): bigint {
  if (!Number.isFinite(fusd)) throw new Error(`non-finite fUSD ${fusd}`);
  return BigInt(Math.round(fusd * 10 ** FUSD_DECIMALS));
}

export function unitsToFusd(units: bigint): number {
  return Number(units) / 10 ** FUSD_DECIMALS;
}

/** notional × (K − F) × periodSeconds / YEAR, truncated toward zero exactly as FundingSwap.settle does. Positive = receiver gains. */
export function periodPaymentUnits(notionalUnits: bigint, fixedWad: bigint, floatWad: bigint, periodSeconds: number): bigint {
  return (notionalUnits * (fixedWad - floatWad) * BigInt(periodSeconds)) / (BigInt(YEAR_SECONDS) * WAD);
}

export function currentPeriod(nowS: number, periodSeconds: number): number {
  return Math.floor(nowS / periodSeconds);
}

/** HCS / mirror consensus timestamp "seconds.nanos" → integer nanoseconds. */
export function tsToNanos(ts: string): bigint {
  const [s, n = ""] = ts.split(".");
  if (!/^\d+$/.test(s ?? "") || !/^\d*$/.test(n)) throw new Error(`bad timestamp ${ts}`);
  return BigInt(s!) * 1_000_000_000n + BigInt((n + "000000000").slice(0, 9));
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/units.ts packages/shared/test/units.test.ts
git commit -m "shared: spec §4 unit conversions with Solidity-exact payment maths"
```

### Task 4: HCS message schemas (spec §6, D15)

**Files:**
- Create: `packages/shared/src/schemas.ts`, `packages/shared/src/hash.ts`
- Test: `packages/shared/test/schemas.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { DecisionMsgSchema, HcsMessageSchema, MmPerceptionSchema, NewsMsgSchema, RateMsgSchema } from "../src/schemas";
import { canonicalJson, sha256Hex } from "../src/hash";

const env = { v: 1 as const, ts: 1765000000000, nonce: "a1b2c3d4" };

describe("HCS schemas v1", () => {
  it("accepts a RATE message and rejects an unknown status", () => {
    const m = { ...env, kind: "RATE", agent: "benchmark", period: 5883333, aprBenchmark: 0.11, status: "OK",
      venues: [{ id: "binance", apr: 0.11, intervalH: 8, ageS: 3, outlier: false, stale: false }] };
    expect(RateMsgSchema.parse(m).status).toBe("OK");
    expect(() => RateMsgSchema.parse({ ...m, status: "MAYBE" })).toThrow();
  });
  it("allows a null benchmark only for non-OK statuses", () => {
    const m = { ...env, kind: "RATE", agent: "benchmark", period: 1, aprBenchmark: null, status: "DEGRADED", venues: [] };
    expect(RateMsgSchema.safeParse(m).success).toBe(true);
    expect(RateMsgSchema.safeParse({ ...m, status: "OK" }).success).toBe(false);
  });
  it("discriminates the union by kind", () => {
    const d = { ...env, kind: "DECISION", agent: "market-maker", decision: "QUOTE", inputsHash: "0x" + "ab".repeat(32),
      quant: { theo: 0.1 }, llm: null, policy: { ok: true, checks: [{ name: "inventory", ok: true }] }, action: { quotes: 2 } };
    expect(HcsMessageSchema.parse(d).kind).toBe("DECISION");
    expect(DecisionMsgSchema.safeParse({ ...d, agent: "benchmark" }).success).toBe(false);
  });
  it("parses the three NEWS types", () => {
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "HEADLINE", headline: "x", source: "demo" }).type).toBe("HEADLINE");
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "INJECT", venue: "binance", apr: -3, ttlS: 600, source: "demo" }).type).toBe("INJECT");
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900, source: "demo" }).type).toBe("CONTROL");
  });
  it("accepts any numbers from the LLM; clamping happens in quant, not here", () => {
    expect(MmPerceptionSchema.parse({ regime: "calm", spreadMultiplier: 0.1, sizeMultiplier: 9, pause: false, reason: "r" }).spreadMultiplier).toBe(0.1);
  });
  it("hashes canonically (key order independent)", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe('{"a":[2,{"c":0,"d":1}],"b":1}');
    expect(sha256Hex({ b: 1, a: 2 })).toBe(sha256Hex({ a: 2, b: 1 }));
    expect(sha256Hex({ a: 1 })).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL (cannot resolve `../src/schemas`).

- [ ] **Step 3: Implement `packages/shared/src/hash.ts`**

```ts
import { createHash } from "node:crypto";

/** JSON with sorted object keys, recursively; bigint as decimal string. Used for inputsHash and replay hashes. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}
function sortDeep(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]));
  }
  return v;
}
export function sha256Hex(value: unknown): `0x${string}` {
  return `0x${createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}
```

- [ ] **Step 4: Implement `packages/shared/src/schemas.ts`**

```ts
import { z } from "zod";

/** Spec §6 v1. Every message ≤ 1024 bytes (enforced by encodeMessage in hcs.ts). */
const Envelope = {
  v: z.literal(1),
  ts: z.number().int().nonnegative(), // unix ms, the agent's wall clock (ordering proofs use the consensus timestamp, not this)
  nonce: z.string().min(1).max(16),
};

export const RateStatus = z.enum(["OK", "DEGRADED", "JUMP_PENDING", "JUMP_CONFIRMED"]);
export const VenueEntrySchema = z.object({
  id: z.string().max(16),
  apr: z.number(),
  intervalH: z.number().positive(),
  ageS: z.number().nonnegative(),
  outlier: z.boolean(),
  stale: z.boolean(),
});
export const RateMsgSchema = z
  .object({
    ...Envelope,
    kind: z.literal("RATE"),
    agent: z.literal("benchmark"),
    period: z.number().int().nonnegative(),
    aprBenchmark: z.number().nullable(),
    venues: z.array(VenueEntrySchema).max(8),
    status: RateStatus,
  })
  .refine((m) => m.status === "DEGRADED" || m.aprBenchmark !== null, { message: "aprBenchmark required unless DEGRADED" });

const decStr = z.string().regex(/^-?\d+$/);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const QuoteWireSchema = z.object({
  mm: addr,
  side: z.union([z.literal(0), z.literal(1)]), // side the TAKER gets: 0 = RECEIVER, 1 = PAYER
  fixedAprWad: decStr,
  maxNotional: decStr,
  tenorPeriods: z.number().int().positive(),
  startPeriod: z.number().int().nonnegative(),
  expiry: z.number().int().positive(),
  nonce: decStr,
});
export const QuoteMsgSchema = z.object({
  ...Envelope,
  kind: z.literal("QUOTE"),
  agent: z.literal("market-maker"),
  decisionSeq: z.number().int().positive(),
  quote: QuoteWireSchema,
  sig: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
});

export const Regime = z.enum(["calm", "stressed", "panic"]);
export const LlmRecordSchema = z.object({
  model: z.string().max(40),
  regime: Regime,
  fallback: z.boolean(),
  proposed: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])),
  applied: z.record(z.string(), z.union([z.number(), z.boolean()])),
  reason: z.string().max(240),
});
export const DecisionKind = z.enum(["QUOTE", "PAUSE", "UNPAUSE", "HEDGE", "SKIP", "SCHEDULE"]);
export const DecisionMsgSchema = z.object({
  ...Envelope,
  kind: z.literal("DECISION"),
  agent: z.enum(["market-maker", "hedger"]),
  decision: DecisionKind,
  inputsHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  quant: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
  llm: LlmRecordSchema.nullable(),
  policy: z.object({ ok: z.boolean(), checks: z.array(z.object({ name: z.string().max(24), ok: z.boolean(), detail: z.string().max(80).optional() })).max(8) }),
  action: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
});

const NewsBase = { ...Envelope, kind: z.literal("NEWS"), agent: z.literal("dashboard"), source: z.literal("demo") };
export const NewsMsgSchema = z.discriminatedUnion("type", [
  z.object({ ...NewsBase, type: z.literal("HEADLINE"), headline: z.string().min(1).max(280) }),
  z.object({ ...NewsBase, type: z.literal("INJECT"), venue: z.string().max(16), apr: z.number(), ttlS: z.number().int().positive().max(3600) }),
  z.object({ ...NewsBase, type: z.literal("CONTROL"), target: z.literal("benchmark"), action: z.enum(["halt", "resume"]), ttlS: z.number().int().positive().max(3600) }),
]);

export const HcsMessageSchema = z.union([RateMsgSchema, QuoteMsgSchema, DecisionMsgSchema, NewsMsgSchema]);

/** LLM structured outputs. No numeric bounds: the model may say anything, and quant clamps it (rule 1). */
export const MmPerceptionSchema = z.object({
  regime: Regime,
  spreadMultiplier: z.number(),
  sizeMultiplier: z.number(),
  pause: z.boolean(),
  reason: z.string(),
});
export const HedgerPerceptionSchema = z.object({ regime: Regime, cvarLimit: z.number(), reason: z.string() });

export type RateMsg = z.infer<typeof RateMsgSchema>;
export type QuoteWire = z.infer<typeof QuoteWireSchema>;
export type QuoteMsg = z.infer<typeof QuoteMsgSchema>;
export type DecisionMsg = z.infer<typeof DecisionMsgSchema>;
export type LlmRecord = z.infer<typeof LlmRecordSchema>;
export type NewsMsg = z.infer<typeof NewsMsgSchema>;
export type HcsMessage = z.infer<typeof HcsMessageSchema>;
export type MmPerception = z.infer<typeof MmPerceptionSchema>;
export type HedgerPerception = z.infer<typeof HedgerPerceptionSchema>;
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS. If zod 4's `z.record` arity differs, follow the compiler error and keep the shape identical.

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/schemas.ts packages/shared/src/hash.ts packages/shared/test/schemas.test.ts
git commit -m "shared: HCS v1 zod schemas (RATE, QUOTE, DECISION, NEWS) and canonical hashing"
```

### Task 5: EIP-712 quote type

**Files:**
- Create: `packages/shared/src/eip712.ts`
- Test: `packages/shared/test/eip712.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { QUOTE_TYPES, quoteDomain, quoteFromWire, quoteToWire, recoverQuoteSigner, type Quote } from "../src/eip712";

const q: Quote = { mm: "0x" + "11".repeat(20), side: 0, fixedAprWad: 95_000_000_000_000_000n, maxNotional: 10_000_000_000n,
  tenorPeriods: 12n, startPeriod: 100n, expiry: 1_765_000_060n, nonce: 7n };

describe("EIP-712 quote", () => {
  it("has the frozen type string", () => {
    expect(ethers.TypedDataEncoder.from(QUOTE_TYPES).encodeType("Quote")).toBe(
      "Quote(address mm,uint8 side,int256 fixedAprWad,uint256 maxNotional,uint64 tenorPeriods,uint64 startPeriod,uint64 expiry,uint256 nonce)");
  });
  it("round-trips through wire form", () => {
    expect(quoteFromWire(quoteToWire(q))).toEqual(q);
  });
  it("recovers the signer", async () => {
    const w = ethers.Wallet.createRandom();
    const domain = quoteDomain(296, "0x" + "22".repeat(20));
    const quote = { ...q, mm: w.address };
    const sig = await w.signTypedData(domain, QUOTE_TYPES, quote);
    expect(recoverQuoteSigner(domain, quote, sig)).toBe(w.address);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL (cannot resolve `../src/eip712`).

- [ ] **Step 3: Implement `packages/shared/src/eip712.ts`**

```ts
import { ethers } from "ethers";
import type { QuoteWire } from "./schemas";

/** Must match FundingSwap.QUOTE_TYPEHASH and its EIP712("Fixpoint","1") constructor. */
export const QUOTE_TYPES = {
  Quote: [
    { name: "mm", type: "address" },
    { name: "side", type: "uint8" },
    { name: "fixedAprWad", type: "int256" },
    { name: "maxNotional", type: "uint256" },
    { name: "tenorPeriods", type: "uint64" },
    { name: "startPeriod", type: "uint64" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
} as const satisfies Record<string, ethers.TypedDataField[]>;

export const SIDE_RECEIVER = 0 as const; // taker receives fixed (hedger), MM pays fixed
export const SIDE_PAYER = 1 as const;

export interface Quote {
  mm: string;
  side: 0 | 1;
  fixedAprWad: bigint;
  maxNotional: bigint;
  tenorPeriods: bigint;
  startPeriod: bigint;
  expiry: bigint;
  nonce: bigint;
}

export function quoteDomain(chainId: number | bigint, verifyingContract: string): ethers.TypedDataDomain {
  return { name: "Fixpoint", version: "1", chainId, verifyingContract };
}

export function quoteToWire(q: Quote): QuoteWire {
  return { mm: q.mm, side: q.side, fixedAprWad: q.fixedAprWad.toString(), maxNotional: q.maxNotional.toString(),
    tenorPeriods: Number(q.tenorPeriods), startPeriod: Number(q.startPeriod), expiry: Number(q.expiry), nonce: q.nonce.toString() };
}

export function quoteFromWire(w: QuoteWire): Quote {
  return { mm: w.mm, side: w.side, fixedAprWad: BigInt(w.fixedAprWad), maxNotional: BigInt(w.maxNotional),
    tenorPeriods: BigInt(w.tenorPeriods), startPeriod: BigInt(w.startPeriod), expiry: BigInt(w.expiry), nonce: BigInt(w.nonce) };
}

export async function signQuote(wallet: ethers.Signer, domain: ethers.TypedDataDomain, q: Quote): Promise<string> {
  return wallet.signTypedData(domain, QUOTE_TYPES, q);
}

export function recoverQuoteSigner(domain: ethers.TypedDataDomain, q: Quote, sig: string): string {
  return ethers.verifyTypedData(domain, QUOTE_TYPES, q, sig);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/eip712.ts packages/shared/test/eip712.test.ts
git commit -m "shared: frozen EIP-712 quote type and domain"
```

---

## Chunk 2: Config, HCS, mirror, LLM helpers

### Task 6: `config.ts`, zod-validated env per role

**Files:**
- Create: `packages/shared/src/config.ts`
- Modify: `.env.example`
- Test: `packages/shared/test/config.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";

const base = {
  HEDERA_NETWORK: "testnet", MIRROR_URL: "https://testnet.mirrornode.hedera.com", JSON_RPC_URL: "https://testnet.hashio.io/api",
  TOPIC_RATE: "0.0.1001", TOPIC_QUOTES: "0.0.1002", TOPIC_DECISIONS: "0.0.1003", TOPIC_NEWS: "0.0.1004",
  FUNDING_SWAP_ADDRESS: "0x" + "ab".repeat(20), FUSD_TOKEN_ID: "0.0.2000", FUSD_EVM_ADDRESS: "0x" + "cd".repeat(20),
};

describe("loadConfig", () => {
  it("applies defaults and parses the benchmark role", () => {
    const c = loadConfig("benchmark", { ...base, BENCHMARK_ID: "0.0.5", BENCHMARK_KEY: "ab".repeat(32), VENUES: "binance,bybit,okx,hyperliquid" });
    expect(c.PERIOD_SECONDS).toBe(300);
    expect(c.VENUES).toEqual(["binance", "bybit", "okx", "hyperliquid"]);
    expect(c.MIN_VENUES).toBe(3);
    expect(c.DEMO_MODE).toBe(false);
  });
  it("stops startup on a missing or invalid value", () => {
    expect(() => loadConfig("benchmark", { ...base, VENUES: "binance" })).toThrow(ConfigError);
    expect(() => loadConfig("mm", { ...base, MM_ID: "nope", MM_KEY: "ab".repeat(32) })).toThrow(/MM_ID/);
  });
  it("rejects MIN_VENUES below 3 (fail closed is not configurable away)", () => {
    expect(() => loadConfig("benchmark", { ...base, BENCHMARK_ID: "0.0.5", BENCHMARK_KEY: "ab".repeat(32), VENUES: "a,b,c", MIN_VENUES: "2" })).toThrow(/MIN_VENUES/);
  });
  it("loads the operator role without contract or topic values", () => {
    expect(loadConfig("operator", { OPERATOR_ID: "0.0.9", OPERATOR_KEY: "ab".repeat(32) }).OPERATOR_ID).toBe("0.0.9");
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/shared/src/config.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

export class ConfigError extends Error {}

const hederaId = z.string().regex(/^0\.0\.\d+$/, "expected 0.0.N");
const hexKey = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, "expected 32-byte hex key");
const evmAddr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected 0x address");
const n = (d: number) => z.coerce.number().finite().default(d);
const csv = z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const bool = z.enum(["0", "1", "true", "false"]).default("0").transform((s) => s === "1" || s === "true");

const Base = z.object({
  HEDERA_NETWORK: z.literal("testnet"),
  MIRROR_URL: z.string().url(),
  JSON_RPC_URL: z.string().url(),
  CHAIN_ID: n(296),
  TOPIC_RATE: hederaId, TOPIC_QUOTES: hederaId, TOPIC_DECISIONS: hederaId, TOPIC_NEWS: hederaId,
  FUNDING_SWAP_ADDRESS: evmAddr,
  FUSD_TOKEN_ID: hederaId,
  FUSD_EVM_ADDRESS: evmAddr,
  PERIOD_SECONDS: n(300),
  N_PERIODS: n(12),
  MAX_DATA_AGE_S: n(120),
  DEMO_MODE: bool,
});

const Llm = { ANTHROPIC_API_KEY: z.string().optional(), LLM_MODEL: z.string().default("claude-sonnet-5-5"), LLM_TIMEOUT_MS: n(8000) };
const History = { HISTORY_LOOKBACK: n(540), SEED_HISTORY_FILE: z.string().default("replay/data/seed-history.json") };

const Schemas = {
  operator: z.object({ OPERATOR_ID: hederaId, OPERATOR_KEY: hexKey }),
  benchmark: Base.extend({
    BENCHMARK_ID: hederaId, BENCHMARK_KEY: hexKey,
    VENUES: csv.pipe(z.array(z.string()).min(3, "need >= 3 venues")).prefault("binance,bybit,okx,hyperliquid"),
    RATE_POLL_SECONDS: n(60), VENUE_STALE_SECONDS: n(900),
    MIN_VENUES: z.coerce.number().int().min(3, "MIN_VENUES must be >= 3").default(3),
    OUTLIER_MAD: n(5), MAD_FLOOR_APR: n(0.01), MAX_JUMP_APR: n(0.5), JUMP_CONFIRM_TOL_APR: n(0.1),
  }),
  mm: Base.extend({
    MM_ID: hederaId, MM_KEY: hexKey, ...Llm, ...History,
    MM_TICK_SECONDS: n(30), QUOTE_TTL_SECONDS: n(60),
    AS_GAMMA: n(0.5), AS_K: n(50), MIN_HALF_SPREAD_APR: n(0.01), BASE_QUOTE_SIZE: n(10_000), INV_BUFFER: n(0.1),
    MIN_PAUSE_SECONDS: n(600), NEWS_RSS_URLS: csv.prefault("") /* zod 4: prefault runs the transform; default("") would not */,
  }),
  hedger: Base.extend({
    HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HUMAN_APPROVER_ID: hederaId, ...Llm, ...History,
    HEDGER_TICK_SECONDS: n(60), CARRY_NOTIONAL: n(100_000), CVAR_LIMIT_APR: n(0), HEDGE_PATHS: n(2000), HEDGE_SEED: n(7), HEDGE_BLOCK: n(4),
    MIN_TRADE: n(1000), LARGE_TRADE_THRESHOLD: n(50_000), TARGET_MARGIN: n(20_000),
  }),
  approver: Base.extend({ HUMAN_APPROVER_ID: hederaId, HUMAN_APPROVER_KEY: hexKey }),
  dashboard: Base.extend({ OPERATOR_ID: hederaId, OPERATOR_KEY: hexKey, HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HEDGER_EVM_ADDRESS: evmAddr }),
  verify: z.object({ MIRROR_URL: z.string().url().default("https://testnet.mirrornode.hedera.com") }),
} as const;

export type Role = keyof typeof Schemas;
export type Config<R extends Role> = z.infer<(typeof Schemas)[R]>;

/** Walk up from cwd to the repo root (the dir holding pnpm-workspace.yaml) and load .env.local, then .env. */
export function loadEnvFiles(start = process.cwd()): void {
  let dir = start;
  while (!fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
    const up = path.dirname(dir);
    if (up === dir) return;
    dir = up;
  }
  dotenv.config({ path: [path.join(dir, ".env.local"), path.join(dir, ".env")], quiet: true });
}

export function loadConfig<R extends Role>(role: R, env: Record<string, string | undefined> = process.env): Config<R> {
  const res = Schemas[role].safeParse(env);
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new ConfigError(`invalid config for ${role}: ${msg}`);
  }
  return res.data as Config<R>;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS.

- [ ] **Step 5: Replace `.env.example`** with every key the schemas read, grouped by role. Add `TREASURY_KEY`, `FUSD_EVM_ADDRESS`, `HEDGER_EVM_ADDRESS`, `CHAIN_ID=296`, `DEMO_MODE=1`, `LLM_MODEL=claude-sonnet-5-5`, plus every `n(...)` default written out, so a reader sees every knob. Keep the "never commit real values" header.

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/config.ts packages/shared/test/config.test.ts .env.example
git commit -m "shared: zod config per role; fail startup on missing values"
```

### Task 7: HCS submit/read, mirror contract events, Hedera/EVM clients

**Files:**
- Create: `packages/shared/src/hcs.ts`, `packages/shared/src/mirror-contract.ts`, `packages/shared/src/chain.ts`, `packages/shared/src/rates.ts`
- Test: `packages/shared/test/hcs.test.ts`, `packages/shared/test/rates.test.ts`

- [ ] **Step 1: Write the failing tests**

`packages/shared/test/hcs.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { decodeMessage, encodeMessage, fitDecision, MessageTooLarge, readTopic } from "../src/hcs";
import type { DecisionMsg } from "../src/schemas";

const dec: DecisionMsg = { v: 1, ts: 1, nonce: "n", kind: "DECISION", agent: "market-maker", decision: "QUOTE",
  inputsHash: "0x" + "0".repeat(64), quant: { theo: 0.1 }, llm: { model: "m", regime: "calm", fallback: false, proposed: {}, applied: {}, reason: "x".repeat(240) },
  policy: { ok: true, checks: [] }, action: {} };

describe("hcs codec", () => {
  it("encodes, validates and decodes", () => {
    const b64 = Buffer.from(encodeMessage(dec)).toString("base64");
    expect(decodeMessage(b64)).toEqual(dec);
    expect(decodeMessage(Buffer.from("not json").toString("base64"))).toBeNull();
  });
  it("refuses messages over 1024 bytes and trims decisions to fit", () => {
    const big = { ...dec, quant: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, 0.123456789])) };
    expect(() => encodeMessage(big)).toThrow(MessageTooLarge);
    const fat = { ...dec, quant: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, 0.123456789])) };
    const fitted = fitDecision(fat);
    expect(encodeMessage(fitted).length).toBeLessThanOrEqual(1024);
    expect(fitted.llm!.reason.length).toBeLessThan(240);
  });
});

describe("readTopic", () => {
  it("follows pagination and parses entries in sequence order", async () => {
    const msg = (seq: number) => ({ sequence_number: seq, consensus_timestamp: `17650000${seq}.000000001`, payer_account_id: "0.0.5",
      message: Buffer.from(encodeMessage({ ...dec, nonce: `n${seq}` })).toString("base64") });
    const fetchFn = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [msg(1), msg(2)], links: { next: "/api/v1/topics/0.0.1/messages?page=2" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [msg(3)], links: { next: null } }) });
    const out = await readTopic("https://m", "0.0.1", { fetchFn: fetchFn as unknown as typeof fetch });
    expect(out.map((e) => e.seq)).toEqual([1n, 2n, 3n]);
    expect(out[2]!.msg?.kind).toBe("DECISION");
    expect(fetchFn.mock.calls[1]![0]).toBe("https://m/api/v1/topics/0.0.1/messages?page=2");
  });
});
```

`packages/shared/test/rates.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { periodSeries } from "../src/rates";
import type { RateMsg } from "../src/schemas";

const r = (period: number, apr: number | null, status: RateMsg["status"], ts = "1.0"): { msg: RateMsg; consensusTs: string } =>
  ({ consensusTs: ts, msg: { v: 1, ts: 0, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: apr, venues: [], status } });

describe("periodSeries", () => {
  it("takes the first OK/JUMP_CONFIRMED message per period, ascending, skipping missing periods", () => {
    const s = periodSeries([r(3, 0.1, "OK"), r(3, 0.2, "OK"), r(1, 0.05, "OK"), r(2, null, "DEGRADED"), r(4, 0.9, "JUMP_PENDING"), r(4, 0.9, "JUMP_CONFIRMED")]);
    expect(s).toEqual([{ period: 1, apr: 0.05 }, { period: 3, apr: 0.1 }, { period: 4, apr: 0.9 }]);
  });
});
```

- [ ] **Step 2: Run them and verify they fail**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/shared/src/hcs.ts`**

```ts
import { randomBytes } from "node:crypto";
import { Client, TopicId, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { HcsMessageSchema, type DecisionMsg, type HcsMessage } from "./schemas";

export const MAX_MESSAGE_BYTES = 1024;
export class MessageTooLarge extends Error {}

export function makeNonce(): string {
  return randomBytes(4).toString("hex");
}

export function encodeMessage(msg: HcsMessage): Uint8Array {
  const parsed = HcsMessageSchema.parse(msg);
  const bytes = new TextEncoder().encode(JSON.stringify(parsed));
  if (bytes.length > MAX_MESSAGE_BYTES) throw new MessageTooLarge(`${bytes.length} bytes > ${MAX_MESSAGE_BYTES}`);
  return bytes;
}

export function decodeMessage(base64: string): HcsMessage | null {
  try {
    const res = HcsMessageSchema.safeParse(JSON.parse(Buffer.from(base64, "base64").toString("utf8")));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

/** Shrink a DECISION to ≤1024 bytes by cutting llm.reason, then check details. Throws if it still does not fit. */
export function fitDecision(msg: DecisionMsg): DecisionMsg {
  let m = msg;
  for (const len of [240, 160, 100, 60, 20]) {
    m = { ...m, llm: m.llm ? { ...m.llm, reason: m.llm.reason.slice(0, len) } : null };
    try { encodeMessage(m); return m; } catch (e) { if (!(e instanceof MessageTooLarge)) throw e; }
  }
  m = { ...m, policy: { ...m.policy, checks: m.policy.checks.map(({ name, ok }) => ({ name, ok })) } };
  encodeMessage(m);
  return m;
}

export interface Submitted { seq: bigint; topicId: string }

/** Rule 2: callers await this and act only once it resolves with a sequence number. Any throw means no action. */
export async function submitMessage(client: Client, topicId: string, msg: HcsMessage): Promise<Submitted> {
  const bytes = encodeMessage(msg);
  const resp = await new TopicMessageSubmitTransaction().setTopicId(TopicId.fromString(topicId)).setMessage(bytes).execute(client);
  const receipt = await resp.getReceipt(client);
  if (receipt.topicSequenceNumber == null) throw new Error("HCS receipt without sequence number");
  return { seq: BigInt(receipt.topicSequenceNumber.toString()), topicId };
}

export interface TopicEntry { seq: bigint; consensusTs: string; payer: string; msg: HcsMessage | null }
interface MirrorMsg { sequence_number: number; consensus_timestamp: string; payer_account_id: string; message: string }

function toEntry(m: MirrorMsg): TopicEntry {
  return { seq: BigInt(m.sequence_number), consensusTs: m.consensus_timestamp, payer: m.payer_account_id, msg: decodeMessage(m.message) };
}

export interface ReadOpts { afterSeq?: bigint; limit?: number; fetchFn?: typeof fetch }

/** Read a topic ascending by sequence number, following links.next, up to opts.limit entries (default 10 000). */
export async function readTopic(mirrorUrl: string, topicId: string, opts: ReadOpts = {}): Promise<TopicEntry[]> {
  const f = opts.fetchFn ?? fetch;
  const max = opts.limit ?? 10_000;
  const q = opts.afterSeq != null ? `&sequencenumber=gt:${opts.afterSeq}` : "";
  let url: string | null = `${mirrorUrl}/api/v1/topics/${topicId}/messages?order=asc&limit=100${q}`;
  const out: TopicEntry[] = [];
  while (url && out.length < max) {
    const res = await f(url);
    if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
    const body = (await res.json()) as { messages: MirrorMsg[]; links: { next: string | null } };
    out.push(...body.messages.map(toEntry));
    url = body.links.next ? `${mirrorUrl}${body.links.next}` : null;
  }
  return out.slice(0, max);
}

/** The newest n entries, returned ascending. */
export async function readLatest(mirrorUrl: string, topicId: string, n: number, fetchFn: typeof fetch = fetch): Promise<TopicEntry[]> {
  const res = await fetchFn(`${mirrorUrl}/api/v1/topics/${topicId}/messages?order=desc&limit=${Math.min(n, 100)}`);
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  const body = (await res.json()) as { messages: MirrorMsg[] };
  return body.messages.map(toEntry).reverse();
}

export async function getMessage(mirrorUrl: string, topicId: string, seq: bigint, fetchFn: typeof fetch = fetch): Promise<TopicEntry | null> {
  const res = await fetchFn(`${mirrorUrl}/api/v1/topics/${topicId}/messages/${seq}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  return toEntry((await res.json()) as MirrorMsg);
}
```

- [ ] **Step 4: Implement `packages/shared/src/rates.ts`**

```ts
import type { RateMsg } from "./schemas";

export interface PeriodRate { period: number; apr: number }

/** The benchmark posts the first OK/JUMP_CONFIRMED reading in each period. Rebuild that series from RATE messages. */
export function periodSeries(entries: readonly { msg: RateMsg; consensusTs: string }[]): PeriodRate[] {
  const first = new Map<number, number>();
  for (const { msg } of entries) {
    if ((msg.status === "OK" || msg.status === "JUMP_CONFIRMED") && msg.aprBenchmark !== null && !first.has(msg.period)) {
      first.set(msg.period, msg.aprBenchmark);
    }
  }
  return [...first.entries()].sort((a, b) => a[0] - b[0]).map(([period, apr]) => ({ period, apr }));
}
```

- [ ] **Step 5: Implement `packages/shared/src/chain.ts`.** It only builds clients and has no logic to test.

```ts
import { AccountId, Client, PrivateKey, TokenId, TransactionId, TransferTransaction } from "@hashgraph/sdk";
import { ethers } from "ethers";
import abi from "./abi/IFundingSwap.json";

export const FUNDING_SWAP_ABI = abi as ethers.InterfaceAbi;
export const fundingSwapInterface = new ethers.Interface(FUNDING_SWAP_ABI);

export function hederaClient(accountId: string, keyHex: string): Client {
  const c = Client.forTestnet();
  c.setOperator(AccountId.fromString(accountId), PrivateKey.fromStringECDSA(keyHex.replace(/^0x/, "")));
  return c;
}

export function evmWallet(keyHex: string, rpcUrl: string): ethers.Wallet {
  return new ethers.Wallet("0x" + keyHex.replace(/^0x/, ""), new ethers.JsonRpcProvider(rpcUrl, 296, { staticNetwork: true }));
}

export function fundingSwap(address: string, runner: ethers.ContractRunner): ethers.Contract {
  return new ethers.Contract(address, FUNDING_SWAP_ABI, runner);
}

/** Hedera JSON-RPC estimates are unreliable, so every write sets gas explicitly. */
export const GAS = { open: 2_500_000n, postRate: 400_000n, settle: 6_000_000n, small: 300_000n } as const;

/** Decode a revert from a thrown ethers error into a custom-error name such as "StaleRate". */
export function revertName(err: unknown): string {
  const data = (err as { data?: string; info?: { error?: { data?: string } } })?.data ?? (err as any)?.info?.error?.data;
  if (typeof data === "string" && data.startsWith("0x")) {
    try { return fundingSwapInterface.parseError(data)?.name ?? "UnknownRevert"; } catch { /* fallthrough */ }
  }
  return (err as Error)?.message?.match(/reverted with custom error '(\w+)/)?.[1] ?? "UnknownRevert";
}

/** D18: the hedger, as spender, pulls fUSD from the treasury under its HIP-336 allowance. The network rejects anything above it. */
export async function pullFromTreasury(hedgerClient: Client, tokenId: string, treasuryId: string, hedgerId: string, units: bigint): Promise<string> {
  const tx = await new TransferTransaction()
    .addApprovedTokenTransfer(TokenId.fromString(tokenId), AccountId.fromString(treasuryId), -Number(units))
    .addTokenTransfer(TokenId.fromString(tokenId), AccountId.fromString(hedgerId), Number(units))
    .setTransactionId(TransactionId.generate(AccountId.fromString(hedgerId)))
    .execute(hedgerClient);
  const receipt = await tx.getReceipt(hedgerClient);
  return receipt.status.toString();
}
```

`chain.ts` imports `./abi/IFundingSwap.json`, which Task 9 creates. Keep the import line, and until then create a placeholder `packages/shared/src/abi/IFundingSwap.json` containing `[]`.

- [ ] **Step 6: Implement `packages/shared/src/mirror-contract.ts`**

```ts
import { fundingSwapInterface } from "./chain";

export interface ContractEvent { name: string; args: Record<string, unknown>; timestamp: string; txHash: string }
interface MirrorLog { timestamp: string; topics: string[]; data: string; transaction_hash: string }

/** All FundingSwap events from the mirror node, ascending, decoded with the frozen ABI (crux C8). */
export async function readContractEvents(mirrorUrl: string, address: string, opts: { afterTimestamp?: string; fetchFn?: typeof fetch } = {}): Promise<ContractEvent[]> {
  const f = opts.fetchFn ?? fetch;
  const ts = opts.afterTimestamp ? `&timestamp=gt:${opts.afterTimestamp}` : "";
  let url: string | null = `${mirrorUrl}/api/v1/contracts/${address}/results/logs?order=asc&limit=100${ts}`;
  const out: ContractEvent[] = [];
  while (url) {
    const res = await f(url);
    if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
    const body = (await res.json()) as { logs: MirrorLog[]; links: { next: string | null } };
    for (const l of body.logs) {
      const parsed = fundingSwapInterface.parseLog({ topics: l.topics, data: l.data });
      if (!parsed) continue;
      const args: Record<string, unknown> = {};
      parsed.fragment.inputs.forEach((inp, i) => { args[inp.name] = parsed.args[i]; });
      out.push({ name: parsed.name, args, timestamp: l.timestamp, txHash: l.transaction_hash });
    }
    url = body.links.next ? `${mirrorUrl}${body.links.next}` : null;
  }
  return out;
}
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/shared/src packages/shared/test
git commit -m "shared: HCS submit/read with 1024-byte guard, mirror event decoding, chain helpers"
```

### Task 8: LLM structured-output helper (D20)

**Files:**
- Create: `packages/shared/src/llm.ts`
- Test: `packages/shared/test/llm.test.ts`

- [ ] **Step 1: Write the failing test.** It injects a fake client and makes no network call.

```ts
import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { askStructured } from "../src/llm";
import { MmPerceptionSchema } from "../src/schemas";

const fake = (impl: () => Promise<unknown>) => ({ messages: { parse: impl } }) as unknown as Anthropic;
const good = { regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "ok" };

describe("askStructured", () => {
  const base = { model: "claude-sonnet-5-5", system: "s", user: "u", schema: MmPerceptionSchema, timeoutMs: 100 };
  it("returns the parsed value", async () => {
    const r = await askStructured({ ...base, client: fake(async () => ({ stop_reason: "end_turn", parsed_output: good })) });
    expect(r).toEqual({ ok: true, value: good });
  });
  it("maps refusal, schema failure and thrown errors to ok:false", async () => {
    expect((await askStructured({ ...base, client: fake(async () => ({ stop_reason: "refusal", parsed_output: null })) })).ok).toBe(false);
    expect((await askStructured({ ...base, client: fake(async () => ({ stop_reason: "end_turn", parsed_output: { regime: "?" } })) })).ok).toBe(false);
    const r = await askStructured({ ...base, client: fake(async () => { throw new Error("timeout"); }) });
    expect(r).toEqual({ ok: false, error: "Error: timeout" });
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/shared test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/shared/src/llm.ts`**

```ts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

export type LlmResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * One structured-output call. Never throws. Any failure (timeout, API error, refusal, truncation, schema mismatch)
 * returns ok:false so the caller applies its cautious default (rule 3, D20).
 */
export async function askStructured<S extends z.ZodType>(opts: {
  client?: Anthropic; model: string; system: string; user: string; schema: S; timeoutMs: number;
}): Promise<LlmResult<z.infer<S>>> {
  const client = opts.client ?? new Anthropic();
  try {
    const res = await client.messages.parse(
      {
        model: opts.model,
        max_tokens: 4000,
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
        output_config: { effort: "low", format: zodOutputFormat(opts.schema) },
      },
      { timeout: opts.timeoutMs, maxRetries: 0 },
    );
    if (res.stop_reason !== "end_turn") return { ok: false, error: `stop_reason ${res.stop_reason}` };
    const parsed = opts.schema.safeParse(res.parsed_output);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: "schema mismatch" };
  } catch (e) {
    if (e instanceof Anthropic.APIError) return { ok: false, error: `api ${e.status}` };
    return { ok: false, error: String(e) };
  }
}
```

If the installed SDK types reject `output_config.effort` next to `format`, keep `format` only and record it in the friction log.

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS.

- [ ] **Step 5: Fill in `packages/shared/src/index.ts`**

```ts
export * from "./units";
export * from "./schemas";
export * from "./hash";
export * from "./eip712";
export * from "./config";
export * from "./hcs";
export * from "./rates";
export * from "./chain";
export * from "./mirror-contract";
export * from "./llm";
```

- [ ] **Step 6: Typecheck and commit**

Run: `pnpm --filter @fixpoint/shared typecheck && pnpm --filter @fixpoint/shared test`
Expected: no type errors and all tests pass.

```bash
git add packages/shared
git commit -m "shared: structured-output LLM helper that never throws"
```

---

## Chunk 3: Contract interface, quant signatures, testnet setup, freeze

### Task 9: Hardhat skeleton, `IFundingSwap.sol` and the exported ABI

**Files:**
- Create: `contracts/package.json`, `contracts/hardhat.config.ts`, `contracts/tsconfig.json`, `contracts/contracts/IFundingSwap.sol`, `contracts/scripts/export-abi.ts`
- Create (generated): `packages/shared/src/abi/IFundingSwap.json`

- [ ] **Step 1: Create `contracts/package.json`.** It is CommonJS, so it has no `"type"` field.

```json
{
  "name": "@fixpoint/contracts",
  "private": true,
  "scripts": {
    "build": "hardhat compile",
    "test": "hardhat test",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "export-abi": "hardhat compile && ts-node scripts/export-abi.ts",
    "deploy:testnet": "hardhat run scripts/deploy.ts --network hederaTestnet"
  }
}
```

- [ ] **Step 2: Install Hardhat**

```bash
pnpm --filter @fixpoint/contracts add -D hardhat@^2.22 @nomicfoundation/hardhat-toolbox@^5 ts-node typescript @types/node @types/mocha chai@^4 @types/chai ethers@^6 dotenv
pnpm --filter @fixpoint/contracts add @openzeppelin/contracts@^5.1
```

`contracts/` is CommonJS (Hardhat 2), so it cannot import the ESM workspace packages. Its tests restate the EIP-712 type string, and `IFundingSwap.sol`'s `QUOTE_TYPEHASH` test pins it to the same string that `packages/shared/test/eip712.test.ts` pins.

- [ ] **Step 3: Create `contracts/hardhat.config.ts` and `contracts/tsconfig.json`**

```ts
import type { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config({ path: ["../.env.local", "../.env"] });

const key = process.env.OPERATOR_KEY?.replace(/^0x/, "");
const config: HardhatUserConfig = {
  solidity: { version: "0.8.24", settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 } } },
  networks: {
    hederaTestnet: { url: process.env.JSON_RPC_URL ?? "https://testnet.hashio.io/api", chainId: 296, accounts: key ? [`0x${key}`] : [] },
  },
  mocha: { timeout: 60_000 },
};
export default config;
```

```json
{
  "compilerOptions": { "target": "ES2022", "module": "commonjs", "moduleResolution": "node", "strict": true, "esModuleInterop": true, "resolveJsonModule": true, "skipLibCheck": true },
  "include": ["hardhat.config.ts", "scripts/**/*.ts", "test/**/*.ts", "typechain-types/**/*.ts"]
}
```

- [ ] **Step 4: Create `contracts/contracts/IFundingSwap.sol` (FROZEN)**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Fixpoint FundingSwap interface (frozen by W0; spec §5.3 + decisions D12, D13, D19)
/// Units: rates are APR in WAD (1e18 = 100%, signed). Notional and margin are fUSD base units (6 decimals).
/// side = the side the TAKER gets: 0 = RECEIVER (receives fixed, pays floating), 1 = PAYER.
interface IFundingSwap {
    struct Quote {
        address mm;
        uint8 side;
        int256 fixedAprWad;
        uint256 maxNotional;
        uint64 tenorPeriods;
        uint64 startPeriod;
        uint64 expiry;
        uint256 nonce;
    }

    struct Caps {
        uint256 maxInventoryNotional; // |MM net payer notional| limit, fUSD units
        uint256 maxDv01;              // MM DV01 limit, fUSD units per 1bp
        int256 maxJumpWad;            // largest |Δrate| allowed by postRate
        uint64 staleAfter;            // seconds after the last post before the rate counts as stale
        uint256 stressMoveWad;        // IM = notional × remainingYears × stressMoveWad
        uint256 largeNotional;        // opens above this need approveLarge
    }

    struct Rate {
        int256 aprWad;
        uint64 postedAt;
        uint64 hcsSeq;
        bool set;
    }

    struct Swap {
        address receiver;
        address payer;
        uint256 notional;
        int256 fixedAprWad;
        uint64 startPeriod;
        uint64 endPeriod; // exclusive
        bool live;
    }

    event RatePosted(uint64 indexed period, int256 aprWad, uint64 hcsSeq, bool jumpConfirmed);
    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);
    event Opened(uint256 indexed id, address indexed taker, address indexed mm, uint8 takerSide, uint256 notional, int256 fixedAprWad, uint64 startPeriod, uint64 tenorPeriods, uint64 decisionSeq);
    event Settled(uint64 indexed period, uint256 indexed id, int256 receiverPnl);
    event Matured(uint256 indexed id);
    event Liquidated(uint256 indexed id, address indexed account, uint64 period);
    event PausedSet(bool paused, address indexed by, uint64 decisionSeq);
    event NonceCancelled(uint256 nonce);
    event LargeApproved(address indexed taker, uint256 maxNotional, uint64 decisionSeq);
    event CapsSet(Caps caps);

    error NotOwner();
    error NotBenchmark();
    error NotMmOrOwner();
    error NotApprover();
    error MissingDecision();
    error WrongPeriod(uint64 expected, uint64 got);
    error JumpTooLarge(int256 delta, int256 maxJump);
    error NoRate();
    error StaleRate();
    error MmPaused();
    error WrongMm();
    error BadSide();
    error QuoteExpired();
    error NonceUsed();
    error ExceedsQuoteSize();
    error WrongStartPeriod();
    error BadSignature();
    error LargeNotApproved(uint64 decisionSeq);
    error TooManySwaps();
    error InventoryCap();
    error Dv01Cap();
    error InsufficientMargin(address account);
    error AssociateFailed(int64 responseCode);

    // benchmark
    function postRate(uint64 period, int256 aprWad, uint64 hcsSeq) external;
    function postRateJump(uint64 period, int256 aprWad, uint64 hcsSeq) external;
    // anyone
    function deposit(uint256 amount) external;
    function withdraw(uint256 amount) external;
    function open(Quote calldata q, bytes calldata mmSig, uint256 notional, uint64 decisionSeq) external returns (uint256 id);
    function settle(uint64 period) external;
    // MM / owner
    function cancelNonce(uint256 nonce) external;
    function setPaused(bool paused_, uint64 decisionSeq) external;
    // human
    function approveLarge(address taker, uint256 maxNotional, uint64 decisionSeq) external;
    function setCaps(Caps calldata c) external;
    function associateCollateral() external;

    // views
    function owner() external view returns (address);
    function collateral() external view returns (address);
    function benchmark() external view returns (address);
    function mm() external view returns (address);
    function approver() external view returns (address);
    function periodSeconds() external view returns (uint64);
    function getCaps() external view returns (Caps memory);
    function paused() external view returns (bool);
    function lastPeriod() external view returns (uint64);
    function lastSettled() external view returns (uint64);
    function getRate(uint64 period) external view returns (Rate memory);
    function isFresh() external view returns (bool);
    function margin(address account) external view returns (uint256);
    function requiredIM(address account) external view returns (uint256);
    function mmInventory() external view returns (int256);
    function mmNotionalPeriods() external view returns (int256);
    function mmDv01() external view returns (uint256);
    function getSwap(uint256 id) external view returns (Swap memory);
    function liveSwapIds() external view returns (uint256[] memory);
    function nonceUsed(uint256 nonce) external view returns (bool);
    function largeAllowance(address taker) external view returns (uint256);
    function hashQuote(Quote calldata q) external view returns (bytes32);
    function domainSeparator() external view returns (bytes32);
}
```

- [ ] **Step 5: Create `contracts/scripts/export-abi.ts`**

```ts
import fs from "node:fs";
import path from "node:path";

const artifact = JSON.parse(fs.readFileSync(path.join(__dirname, "../artifacts/contracts/IFundingSwap.sol/IFundingSwap.json"), "utf8"));
const out = path.join(__dirname, "../../packages/shared/src/abi/IFundingSwap.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(artifact.abi, null, 2) + "\n");
console.log(`wrote ${artifact.abi.length} ABI entries to ${out}`);
```

- [ ] **Step 6: Compile and export**

Run: `pnpm --filter @fixpoint/contracts export-abi`
Expected: `Compiled 1 Solidity file successfully` followed by `wrote N ABI entries`, where N ≥ 50.

- [ ] **Step 7: Add an ABI shape test in `packages/shared/test/abi.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "../src/chain";

describe("frozen ABI", () => {
  it("exposes the decision-linked entry points and events", () => {
    for (const sig of ["postRate(uint64,int256,uint64)", "postRateJump(uint64,int256,uint64)", "setPaused(bool,uint64)",
      "approveLarge(address,uint256,uint64)", "open((address,uint8,int256,uint256,uint64,uint64,uint64,uint256),bytes,uint256,uint64)"]) {
      expect(fundingSwapInterface.getFunction(sig)).not.toBeNull();
    }
    for (const ev of ["RatePosted", "Opened", "PausedSet", "LargeApproved", "Settled"]) expect(fundingSwapInterface.getEvent(ev)).not.toBeNull();
    expect(fundingSwapInterface.getError("StaleRate")).not.toBeNull();
  });
});
```

Run: `pnpm --filter @fixpoint/shared test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add contracts packages/shared/src/abi packages/shared/test/abi.test.ts pnpm-lock.yaml
git commit -m "contracts: frozen IFundingSwap interface; shared: exported ABI"
```

### Task 10: Quant frozen types and stub modules

**Files:**
- Create: `packages/quant/src/types.ts`, `packages/quant/src/index.ts` (both W0-owned)
- Create (stubs, W2 fills): `packages/quant/src/{prng,ou,risk,sim,hedge,mm,benchmark}.ts`
- Test: `packages/quant/test/signatures.test.ts`

- [ ] **Step 1: Create `packages/quant/src/types.ts`**

```ts
/** Frozen by W0. Units: rates are APR decimals per period; sizes are whole fUSD. No I/O, no clock. */
export class InsufficientHistoryError extends Error {
  constructor(public readonly need: number, public readonly got: number) {
    super(`need >= ${need} points, got ${got}`);
    this.name = "InsufficientHistoryError";
  }
}

export interface OuFit { mu: number; b: number; sigma: number }
export interface OuFitFull extends OuFit { a: number; resid: number[] }

export interface SimParams { history: readonly number[]; n: number; paths: number; seed: number; block?: number; lookback?: number }

export interface HedgeRatioParams { sums: readonly number[]; K: number; n: number; cvarLimit: number; ratios?: readonly number[]; q?: number }
export interface HedgeRatioRow { ratio: number; mean: number; cvar: number; feasible: boolean }
export interface HedgeRatioResult { ratio: number; feasible: boolean; table: HedgeRatioRow[] }

export type Regime = "calm" | "stressed" | "panic";
export interface Clamp { field: string; proposed: number | boolean | null; applied: number | boolean }
export interface MmPerceptionRaw { regime: Regime; spreadMultiplier: number; sizeMultiplier: number; pause: boolean; reason: string }
export interface MmPerceptionApplied extends MmPerceptionRaw { fallback: boolean; clamps: Clamp[] }
export interface HedgerPerceptionRaw { regime: Regime; cvarLimit: number; reason: string }
export interface HedgerPerceptionApplied extends HedgerPerceptionRaw { fallback: boolean; clamps: Clamp[] }

export interface AsParams { theo: number; q: number; gamma: number; sigma: number; tau: number; k: number }
export interface AsResult { reservation: number; halfSpread: number }

export interface QuoteParams { gamma: number; k: number; minHalfSpread: number; baseSize: number; invBuffer: number; periodSeconds: number; lookback: number }
export interface MmCaps { maxInventory: number; maxDv01: number } // whole fUSD; DV01 in fUSD per bp
export interface QuoteInput {
  history: readonly number[];
  nPeriods: number;
  inventory: number;        // MM net payer notional, whole fUSD (contract mmInventory / 1e6)
  inventoryPeriods: number; // signed Σ notional × tenor (contract mmNotionalPeriods / 1e6)
  caps: MmCaps;
  params: QuoteParams;
  perception: MmPerceptionApplied;
}
export interface QuoteSide { fixedApr: number; maxNotional: number }
export interface PolicyCheck { name: string; ok: boolean; detail?: string }
export interface QuoteBook {
  theo: number; sigma: number; q: number; reservation: number; halfSpread: number;
  receiver: QuoteSide | null; // taker RECEIVES fixed at this rate (MM becomes payer)
  payer: QuoteSide | null;    // taker PAYS fixed at this rate (MM becomes receiver)
  paused: boolean;
  checks: PolicyCheck[];
}

export interface VenueReading { id: string; ratePerInterval: number; intervalH: number; asOfS: number }
export interface BenchmarkParams { venueStaleSeconds: number; minVenues: number; outlierMad: number; madFloorApr: number; maxJumpApr: number; jumpConfirmTolApr: number }
export interface BenchmarkInput { readings: readonly VenueReading[]; nowS: number; lastPosted: number | null; pendingJump: number | null; params: BenchmarkParams }
export type BenchmarkStatus = "OK" | "DEGRADED" | "JUMP_PENDING" | "JUMP_CONFIRMED";
export interface VenueView { id: string; apr: number; intervalH: number; ageS: number; outlier: boolean; stale: boolean }
export interface BenchmarkResult { status: BenchmarkStatus; aprBenchmark: number | null; venues: VenueView[]; post: boolean; pendingJump: number | null }
```

- [ ] **Step 2: Create the stub modules.** Each body is `throw new Error("not implemented: W2")`, with these exact signatures:

`prng.ts`: `export function mulberry32(seed: number): () => number`
`ou.ts`: `ouFitFull(rates: readonly number[]): OuFitFull`, `ouFit(rates: readonly number[]): OuFit`, `ouForecastAvg(f0: number, mu: number, b: number, n: number): number`, `swapTheo(history: readonly number[], n: number, lookback = 540): number`
`risk.ts`: `rollingSum(x: readonly number[], n: number): number[]`, `cvarUpper(x: readonly number[], q: number): number`, `cvarLower(x: readonly number[], q = 0.95): number`, `premium(claims: readonly number[], loading = 0.15, q = 0.99): number`, `quantileUpper(x: readonly number[], q: number): number`, `stressMove(history: readonly number[], n: number, horizon: number, q = 0.99): number`
`sim.ts`: `simulateFloatingSums(p: SimParams): number[]`
`hedge.ts`: `chooseHedgeRatio(p: HedgeRatioParams): HedgeRatioResult`, `applyHedgerPerception(baseLimit: number, raw: HedgerPerceptionRaw | null): HedgerPerceptionApplied`
`mm.ts`: `avellanedaStoikov(p: AsParams): AsResult`, `applyPerception(raw: MmPerceptionRaw | null): MmPerceptionApplied`, `buildQuotes(input: QuoteInput): QuoteBook`
`benchmark.ts`: `median(xs: readonly number[]): number`, `computeBenchmark(input: BenchmarkInput): BenchmarkResult`

For example, `ou.ts` starts as:

```ts
import type { OuFit, OuFitFull } from "./types";
export function ouFitFull(rates: readonly number[]): OuFitFull { throw new Error("not implemented: W2"); }
export function ouFit(rates: readonly number[]): OuFit { throw new Error("not implemented: W2"); }
export function ouForecastAvg(f0: number, mu: number, b: number, n: number): number { throw new Error("not implemented: W2"); }
export function swapTheo(history: readonly number[], n: number, lookback = 540): number { throw new Error("not implemented: W2"); }
```

- [ ] **Step 3: Create `packages/quant/src/index.ts`**

```ts
export * from "./types";
export * from "./prng";
export * from "./ou";
export * from "./risk";
export * from "./sim";
export * from "./hedge";
export * from "./mm";
export * from "./benchmark";
```

- [ ] **Step 4: Write `packages/quant/test/signatures.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import * as q from "../src/index";

describe("frozen quant surface", () => {
  it("exports every function in spec §5.2 + D14", () => {
    for (const name of ["mulberry32", "ouFit", "ouFitFull", "ouForecastAvg", "swapTheo", "rollingSum", "cvarUpper", "cvarLower", "premium",
      "quantileUpper", "stressMove", "simulateFloatingSums", "chooseHedgeRatio", "applyHedgerPerception", "avellanedaStoikov",
      "applyPerception", "buildQuotes", "median", "computeBenchmark"]) {
      expect(typeof (q as Record<string, unknown>)[name]).toBe("function");
    }
  });
});
```

Run: `pnpm --filter @fixpoint/quant test && pnpm --filter @fixpoint/quant typecheck`
Expected: PASS, with no type errors (unused-parameter warnings are fine).

- [ ] **Step 5: Commit**

```bash
git add packages/quant
git commit -m "quant: frozen types and function signatures (stubs for W2)"
```

### Task 11: `setup-testnet.ts` (accounts, fUSD, allowances, topics)

**Files:**
- Create: `scripts/src/env-file.ts`, `scripts/setup-testnet.ts`
- Test: `scripts/test/env-file.test.ts`

- [ ] **Step 1: Write the failing test for the env merger**

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeEnvFile, readEnvFile } from "../src/env-file";

describe("env-file", () => {
  it("replaces existing keys, appends new ones, keeps comments", () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fx-")), ".env.local");
    fs.writeFileSync(p, "# head\nA=1\nB=2\n");
    mergeEnvFile(p, { B: "3", C: "4" });
    expect(fs.readFileSync(p, "utf8")).toBe("# head\nA=1\nB=3\nC=4\n");
    expect(readEnvFile(p)).toEqual({ A: "1", B: "3", C: "4" });
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/scripts test`
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/src/env-file.ts`**

```ts
import fs from "node:fs";

export function readEnvFile(p: string): Record<string, string> {
  if (!fs.existsSync(p)) return {};
  return Object.fromEntries(
    fs.readFileSync(p, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

export function mergeEnvFile(p: string, updates: Record<string, string>): void {
  const lines = fs.existsSync(p) ? fs.readFileSync(p, "utf8").replace(/\n$/, "").split("\n") : [];
  const seen = new Set<string>();
  const out = lines.map((l) => {
    const k = l.match(/^([A-Z0-9_]+)=/)?.[1];
    if (k && k in updates) { seen.add(k); return `${k}=${updates[k]}`; }
    return l;
  });
  for (const [k, v] of Object.entries(updates)) if (!seen.has(k)) out.push(`${k}=${v}`);
  fs.writeFileSync(p, out.join("\n") + "\n");
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/scripts test`
Expected: PASS.

- [ ] **Step 5: Implement `scripts/setup-testnet.ts`.** It is idempotent: it skips any piece whose key is already in `.env.local`.

```ts
import path from "node:path";
import {
  AccountAllowanceApproveTransaction, AccountCreateTransaction, AccountId, Client, Hbar, KeyList, PrivateKey, TokenAssociateTransaction,
  TokenCreateTransaction, TokenId, TokenSupplyType, TokenType, TopicCreateTransaction, TransferTransaction,
} from "@hashgraph/sdk";
import { loadConfig, loadEnvFiles } from "@fixpoint/shared";
import { mergeEnvFile, readEnvFile } from "./src/env-file";

loadEnvFiles();
const ENV_LOCAL = path.join(import.meta.dirname, "..", ".env.local");
const op = loadConfig("operator");
const client = Client.forTestnet().setOperator(AccountId.fromString(op.OPERATOR_ID), PrivateKey.fromStringECDSA(op.OPERATOR_KEY.replace(/^0x/, "")));
const have = readEnvFile(ENV_LOCAL);
const put = (u: Record<string, string>) => { mergeEnvFile(ENV_LOCAL, u); Object.assign(have, u); };

const FUSD = 10n ** 6n;
const MM_FUNDING = 1_000_000n * FUSD;
const HEDGER_ALLOWANCE = 200_000n * FUSD;

async function account(role: string, hbar: number) {
  if (have[`${role}_ID`]) return { id: AccountId.fromString(have[`${role}_ID`]!), key: PrivateKey.fromStringECDSA(have[`${role}_KEY`]!) };
  const key = PrivateKey.generateECDSA();
  const rx = await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(hbar)).execute(client)).getReceipt(client);
  const id = rx.accountId!;
  put({ [`${role}_ID`]: id.toString(), [`${role}_KEY`]: key.toStringRaw(), [`${role}_EVM_ADDRESS`]: "0x" + key.publicKey.toEvmAddress() });
  console.log(`${role}: ${id} 0x${key.publicKey.toEvmAddress()}`);
  return { id, key };
}

async function main() {
  const treasury = await account("TREASURY", 20);
  const bench = await account("BENCHMARK", 50);
  const mm = await account("MM", 100);
  const hedger = await account("HEDGER", 100);
  const human = await account("HUMAN_APPROVER", 20);

  if (!have.FUSD_TOKEN_ID) {
    const tx = await new TokenCreateTransaction()
      .setTokenName("Fixpoint test USD").setTokenSymbol("fUSD").setDecimals(6)
      .setInitialSupply(Number(10_000_000n * FUSD)).setTreasuryAccountId(treasury.id)
      .setTokenType(TokenType.FungibleCommon).setSupplyType(TokenSupplyType.Infinite)
      .setSupplyKey(treasury.key).setAdminKey(treasury.key).freezeWith(client).sign(treasury.key);
    const tokenId = (await (await tx.execute(client)).getReceipt(client)).tokenId!;
    put({ FUSD_TOKEN_ID: tokenId.toString(), FUSD_EVM_ADDRESS: "0x" + tokenId.toSolidityAddress() });
    console.log(`fUSD: ${tokenId}`);

    for (const a of [mm, hedger]) {
      const assoc = await new TokenAssociateTransaction().setAccountId(a.id).setTokenIds([tokenId]).freezeWith(client).sign(a.key);
      await (await assoc.execute(client)).getReceipt(client);
    }
    const fund = await new TransferTransaction()
      .addTokenTransfer(tokenId, treasury.id, -Number(MM_FUNDING)).addTokenTransfer(tokenId, mm.id, Number(MM_FUNDING))
      .freezeWith(client).sign(treasury.key);
    await (await fund.execute(client)).getReceipt(client);
    const allow = await new AccountAllowanceApproveTransaction()
      .approveTokenAllowance(tokenId, treasury.id, hedger.id, Number(HEDGER_ALLOWANCE)).freezeWith(client).sign(treasury.key);
    await (await allow.execute(client)).getReceipt(client);
    console.log(`MM funded ${MM_FUNDING / FUSD} fUSD; hedger allowance ${HEDGER_ALLOWANCE / FUSD} fUSD (HIP-336)`);
  }

  const topics: [string, string, KeyList | PrivateKey][] = [
    ["TOPIC_RATE", "fixpoint RATE", bench.key],
    ["TOPIC_QUOTES", "fixpoint QUOTES", mm.key],
    ["TOPIC_DECISIONS", "fixpoint DECISIONS", new KeyList([mm.key.publicKey, hedger.key.publicKey], 1) as unknown as KeyList],
    ["TOPIC_NEWS", "fixpoint NEWS (demo)", PrivateKey.fromStringECDSA(op.OPERATOR_KEY.replace(/^0x/, ""))],
  ];
  for (const [envKey, memo, submit] of topics) {
    if (have[envKey]) continue;
    const submitKey = submit instanceof PrivateKey ? submit.publicKey : submit;
    const id = (await (await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(submitKey).execute(client)).getReceipt(client)).topicId!;
    put({ [envKey]: id.toString() });
    console.log(`${envKey}: ${id} (submit key restricted)`);
  }

  put({ HEDERA_NETWORK: "testnet", MIRROR_URL: "https://testnet.mirrornode.hedera.com", JSON_RPC_URL: "https://testnet.hashio.io/api", CHAIN_ID: "296" });
  console.log(`wrote ${ENV_LOCAL}. Next: pnpm --filter @fixpoint/contracts deploy:testnet (W1)`);
  void TokenId; void human;
}
main().catch((e) => { console.error(e); process.exit(1); });
```

If C1 failed (Chunk 0), replace the token block with a note that W1's deploy script deploys `MockFUSD` as the collateral, and skip the HIP-336 allowance (D8 fallback).

- [ ] **Step 6: Run it on testnet**

Run: `pnpm --filter @fixpoint/scripts setup-testnet`
Expected: five account lines, the `fUSD` token id, the funding and allowance line, and four `TOPIC_*` lines. Run it a second time and expect only the final line (idempotent). Check one account on `https://hashscan.io/testnet/account/<id>`.

- [ ] **Step 7: Commit.** `.env.local` is gitignored. Check with `git status` that it is not staged.

```bash
git add scripts/setup-testnet.ts scripts/src/env-file.ts scripts/test/env-file.test.ts
git commit -m "scripts: idempotent testnet setup (accounts, fUSD, HIP-336 allowance, restricted topics)"
```

### Task 12: Freeze

- [ ] **Step 1: Run the full check**

Run: `pnpm test && pnpm typecheck`
Expected: all green (quant has only the signature test, contracts have no tests yet, and hardhat exits 0 with "0 passing").

- [ ] **Step 2: Tag and announce**

```bash
git tag interfaces-v1
```

Tell the coordinator: "`interfaces-v1` is tagged. W1, W2, W6 and W7 can start now, and W3–W5 can start their shells." From here on, W0 only applies entries from `docs/08-interface-requests.md`, and each change bumps the tag.
