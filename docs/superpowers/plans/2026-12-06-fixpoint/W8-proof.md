# W8 · Proof surface (verify, e2e, judge docs) Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first. Use @superpowers:test-driven-development for `verify-core`. Use @superpowers:verification-before-completion before claiming any acceptance gate.

**Goal:** A judge can check the claims without trusting us:
1. `pnpm verify` takes no keys. It joins every agent transaction to the HCS message that justified it and prints PASS only if each message reached consensus first, and says what the transaction did.
2. `pnpm e2e` runs 3 live periods and the 4 attacks, and asserts each refusal.
3. The README gives the judge a 5-minute path, alongside the honesty table and the demo script.

**Architecture:** `scripts/src/verify-core.ts` is pure. Given decoded contract events and topic messages, it returns one row per checked event with reasons. `scripts/verify.ts` fetches from the public mirror node and prints. `scripts/e2e.ts` orchestrates the running system: it spawns the agents, waits on mirror state, drives the attacks through the dashboard's own HTTP routes (so the hosted buttons are what gets tested), then runs verify.

**Tech Stack:** TypeScript, tsx, `@fixpoint/shared`, vitest.

**Starts after:** W0 tag (Task 1 now, against synthetic data). Tasks 2–3 need W1 deployed and W3–W5 running; Task 3 also needs W7 Task 4. Task 4 needs W6 and W7 evidence. **Owns:** `scripts/verify.ts`, `scripts/e2e.ts`, `scripts/src/verify-core.ts`, `scripts/src/e2e-core.ts`, `README.md`, `docs/02-demo-script.md`, `docs/05-honesty-table.md`.

**Spec:** §9 (e2e), §10, §11. Decisions: D12 (jump check), D13 (decision links on pause and large approval).

**What verify checks, per event:**

| Event | Joined to | Must hold |
|---|---|---|
| `RatePosted(period, aprWad, hcsSeq, jumpConfirmed)` | RATE `#hcsSeq` | Consensus before the tx. Same period. `aprToWad(aprBenchmark) == aprWad`. Status is `OK`/`JUMP_CONFIRMED`, and exactly `JUMP_CONFIRMED` when `jumpConfirmed` (D12). |
| `Opened(…, decisionSeq)` | DECISION `#decisionSeq` | Consensus before the tx. Hedger `HEDGE`. Notional equal. If `action.quoteSeq` is set: the QUOTE matches rate and side, the QUOTE precedes the DECISION, and the QUOTE's own MM `QUOTE` decision precedes the QUOTE. |
| `PausedSet(paused, by, decisionSeq)` | DECISION | Consensus before the tx. MM `PAUSE`/`UNPAUSE` matching `paused`. |
| `LargeApproved(taker, maxNotional, decisionSeq)` | DECISION | Consensus before the tx. Hedger `SCHEDULE`. Notional equal. |

`decisionSeq == 0` fails (the contract refuses it anyway). Zero checked events fails ("nothing to verify"), so an empty contract cannot PASS.

---

## Chunk 1: verify

### Task 1: `verify-core` (pure, tested)

**Files:**
- Create: `scripts/src/verify-core.ts`
- Test: `scripts/test/verify-core.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import type { ContractEvent, TopicEntry } from "@fixpoint/shared";
import { verifyEvents, type VerifyInput } from "../src/verify-core";

const env = { v: 1, ts: 0, nonce: "n" };
const entry = (seq: number, ts: string, msg: object): [bigint, TopicEntry] => [BigInt(seq), { seq: BigInt(seq), consensusTs: ts, payer: "0.0.9", msg: { ...env, ...msg } as never }];
const ev = (name: string, ts: string, args: Record<string, unknown>): ContractEvent => ({ name, args, timestamp: ts, txHash: "0x" + name.length.toString(16).padStart(64, "0") });
const decision = (agent: string, d: string, action: Record<string, unknown> = {}) =>
  ({ kind: "DECISION", agent, decision: d, inputsHash: "0x" + "0".repeat(64), quant: {}, llm: null, policy: { ok: true, checks: [] }, action });
const quoteMsg = (decisionSeq: number, aprWad: string, side: 0 | 1) => ({
  kind: "QUOTE", agent: "market-maker", decisionSeq,
  quote: { mm: "0x" + "aa".repeat(20), side, fixedAprWad: aprWad, maxNotional: "10000000000", tenorPeriods: 12, startPeriod: 7, expiry: 9, nonce: "1" }, sig: "0x" + "11".repeat(65),
});
const HEDGER = "0x" + "bb".repeat(20);

function base(): VerifyInput {
  return {
    rates: new Map([entry(3, "100.000000001", { kind: "RATE", agent: "benchmark", period: 6, aprBenchmark: 0.11, status: "OK", venues: [] }),
      entry(4, "200.0", { kind: "RATE", agent: "benchmark", period: 7, aprBenchmark: -0.9, status: "JUMP_CONFIRMED", venues: [] })]),
    decisions: new Map([entry(10, "110.0", decision("market-maker", "QUOTE")), entry(12, "130.0", decision("hedger", "HEDGE", { notional: 10000, quoteSeq: 11 })),
      entry(13, "140.0", decision("market-maker", "PAUSE")), entry(14, "150.0", decision("hedger", "SCHEDULE", { notional: 60000 }))]),
    quotes: new Map([entry(11, "120.0", quoteMsg(10, "80000000000000000", 0))]),
    hedger: HEDGER,
    events: [
      ev("RatePosted", "100.5", { period: 6n, aprWad: 110_000_000_000_000_000n, hcsSeq: 3n, jumpConfirmed: false }),
      ev("Opened", "131.0", { id: 1n, taker: HEDGER, mm: "0x" + "aa".repeat(20), takerSide: 0n, notional: 10_000_000_000n, fixedAprWad: 80_000_000_000_000_000n, startPeriod: 7n, tenorPeriods: 12n, decisionSeq: 12n }),
      ev("PausedSet", "141.0", { paused: true, by: "0x" + "aa".repeat(20), decisionSeq: 13n }),
      ev("LargeApproved", "151.0", { taker: HEDGER, maxNotional: 60_000_000_000n, decisionSeq: 14n }),
      ev("RatePosted", "201.0", { period: 7n, aprWad: -900_000_000_000_000_000n, hcsSeq: 4n, jumpConfirmed: true }),
      ev("Deposited", "90.0", { account: HEDGER, amount: 1n }),
    ],
  };
}

describe("verifyEvents", () => {
  it("PASS when every action has an earlier, matching HCS message", () => {
    const r = verifyEvents(base());
    expect(r.rows.map((x) => [x.event, x.ok])).toEqual([["RatePosted", true], ["Opened", true], ["PausedSet", true], ["LargeApproved", true], ["RatePosted", true]]);
    expect(r.ok).toBe(true);
    expect(r.rows[0]!.leadNs).toBe(499_999_999n);
  });
  it("FAIL when the HCS message is not strictly earlier", () => {
    const i = base(); i.events[0] = ev("RatePosted", "100.000000001", i.events[0]!.args);
    expect(verifyEvents(i).rows[0]!.notes).toContain("RATE #3 not before its tx");
  });
  it("FAIL on missing, zero or wrong-kind decisions", () => {
    const i = base();
    i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, decisionSeq: 99n });
    i.events[2] = ev("PausedSet", "141.0", { paused: false, by: "0x", decisionSeq: 13n }); // DECISION says PAUSE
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
  it("FAIL when the opened swap does not match the quoted rate or notional", () => {
    const i = base();
    i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, fixedAprWad: 1n, notional: 20_000_000_000n });
    const notes = verifyEvents(i).rows[1]!.notes.join();
    expect(notes).toMatch(/rate differs from QUOTE #11/);
    expect(notes).toMatch(/notional differs from DECISION/);
  });
  it("FAIL when a HEDGE or SCHEDULE decision lacks the fields verify must compare", () => {
    const i = base();
    i.decisions.set(12n, entry(12, "130.0", decision("hedger", "HEDGE", {}))[1]);
    i.decisions.set(14n, entry(14, "150.0", decision("hedger", "SCHEDULE", {}))[1]);
    const r = verifyEvents(i);
    expect(r.rows[1]!.notes).toEqual(expect.arrayContaining(["DECISION lacks action.notional", "DECISION lacks action.quoteSeq"]));
    expect(r.rows[3]!.notes).toContain("DECISION lacks action.notional");
  });
  it("skips opens by other takers when --hedger is given; empty input fails", () => {
    const i = base(); i.events[1] = ev("Opened", "131.0", { ...i.events[1]!.args, taker: "0x" + "cc".repeat(20) });
    expect(verifyEvents(i).skipped).toBe(1);
    expect(verifyEvents({ ...base(), events: [] }).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/scripts test`
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/src/verify-core.ts`**

```ts
import { aprToWad, tsToNanos, type ContractEvent, type DecisionMsg, type QuoteMsg, type RateMsg, type TopicEntry } from "@fixpoint/shared";

export interface VerifyInput {
  events: ContractEvent[];
  rates: Map<bigint, TopicEntry>;
  decisions: Map<bigint, TopicEntry>;
  quotes: Map<bigint, TopicEntry>;
  hedger?: string; // if set, Opened by any other taker is skipped (takers are permissionless, D19)
}
export interface Row { event: string; ts: string; txHash: string; hcs: string; ok: boolean; leadNs: bigint | null; notes: string[] }
export interface VerifyResult { ok: boolean; rows: Row[]; skipped: number }

const CHECKED = new Set(["RatePosted", "Opened", "PausedSet", "LargeApproved"]);
const big = (x: unknown) => BigInt(x as bigint | number | string);

export function verifyEvents(inp: VerifyInput): VerifyResult {
  const rows: Row[] = [];
  let skipped = 0;
  for (const ev of inp.events) {
    if (!CHECKED.has(ev.name)) continue;
    const a = ev.args;
    if (ev.name === "Opened" && inp.hedger && String(a.taker).toLowerCase() !== inp.hedger.toLowerCase()) { skipped++; continue; }
    const notes: string[] = [];
    let lead: bigint | null = null;
    const before = (label: string, earlier: string, later: string) => {
      const d = tsToNanos(later) - tsToNanos(earlier);
      if (d <= 0n) notes.push(`${label} not before its tx`);
      return d;
    };
    const precedes = (label: string, earlier: string, later: string) => {
      if (tsToNanos(earlier) >= tsToNanos(later)) notes.push(label);
    };
    let hcs: string;

    if (ev.name === "RatePosted") {
      const seq = big(a.hcsSeq);
      hcs = `RATE #${seq}`;
      const e = inp.rates.get(seq);
      const m = e?.msg as RateMsg | undefined;
      if (!e || m?.kind !== "RATE") notes.push(`${hcs} missing`);
      else {
        lead = before(hcs, e.consensusTs, ev.timestamp);
        if (m.period !== Number(a.period)) notes.push(`period ${a.period} != RATE period ${m.period}`);
        if (m.aprBenchmark === null || aprToWad(m.aprBenchmark) !== big(a.aprWad)) notes.push("posted rate != RATE message");
        if (a.jumpConfirmed === true && m.status !== "JUMP_CONFIRMED") notes.push(`jump post but RATE status ${m.status}`);
        if (a.jumpConfirmed !== true && m.status !== "OK" && m.status !== "JUMP_CONFIRMED") notes.push(`RATE status ${m.status} does not allow a post`);
      }
    } else {
      const seq = big(a.decisionSeq);
      hcs = `DECISION #${seq}`;
      const want: [string, string] =
        ev.name === "Opened" ? ["hedger", "HEDGE"] : ev.name === "LargeApproved" ? ["hedger", "SCHEDULE"] : ["market-maker", a.paused ? "PAUSE" : "UNPAUSE"];
      const e = inp.decisions.get(seq);
      const d = e?.msg as DecisionMsg | undefined;
      if (seq === 0n) notes.push("decisionSeq 0");
      if (!e || d?.kind !== "DECISION") notes.push(`${hcs} missing`);
      else {
        lead = before(hcs, e.consensusTs, ev.timestamp);
        if (d.agent !== want[0] || d.decision !== want[1]) notes.push(`DECISION is ${d.agent} ${d.decision}, expected ${want.join(" ")}`);
        const units = ev.name === "Opened" ? big(a.notional) : ev.name === "LargeApproved" ? big(a.maxNotional) : null;
        if (units !== null && typeof d.action.notional !== "number") notes.push("DECISION lacks action.notional");
        else if (units !== null && BigInt(d.action.notional as number) * 1_000_000n !== units) notes.push("notional differs from DECISION");
        if (ev.name === "Opened" && typeof d.action.quoteSeq !== "number") notes.push("DECISION lacks action.quoteSeq");
        if (ev.name === "Opened" && typeof d.action.quoteSeq === "number") {
          const qe = inp.quotes.get(BigInt(d.action.quoteSeq));
          const q = qe?.msg as QuoteMsg | undefined;
          if (!qe || q?.kind !== "QUOTE") notes.push(`QUOTE #${d.action.quoteSeq} missing`);
          else {
            if (q.quote.fixedAprWad !== big(a.fixedAprWad).toString()) notes.push(`rate differs from QUOTE #${d.action.quoteSeq}`);
            if (q.quote.side !== Number(a.takerSide)) notes.push(`side differs from QUOTE #${d.action.quoteSeq}`);
            precedes(`QUOTE #${d.action.quoteSeq} not before ${hcs}`, qe.consensusTs, e.consensusTs);
            const me = inp.decisions.get(BigInt(q.decisionSeq));
            const md = me?.msg as DecisionMsg | undefined;
            if (!me || md?.agent !== "market-maker" || md.decision !== "QUOTE") notes.push(`QUOTE's DECISION #${q.decisionSeq} is not an MM QUOTE`);
            else precedes(`MM DECISION #${q.decisionSeq} not before QUOTE #${d.action.quoteSeq}`, me.consensusTs, qe.consensusTs);
          }
        }
      }
    }
    rows.push({ event: ev.name, ts: ev.timestamp, txHash: ev.txHash, hcs, ok: notes.length === 0, leadNs: lead, notes });
  }
  return { ok: rows.length > 0 && rows.every((r) => r.ok), rows, skipped };
}
```

- [ ] **Step 4: Run the test to verify it passes, then commit**

Run: `pnpm --filter @fixpoint/scripts test`
Expected: PASS.

```bash
git add scripts/src/verify-core.ts scripts/test/verify-core.test.ts
git commit -m "verify: pure HCS-before-tx join with content checks (rate, quote chain, notional, jump)"
```

### Task 2: `pnpm verify` CLI (keyless) and the live check

**Files:**
- Create: `scripts/verify.ts`

- [ ] **Step 1: Implement `scripts/verify.ts`**

```ts
import { loadConfig, loadEnvFiles, readContractEvents, readTopic, type TopicEntry } from "@fixpoint/shared";
import { verifyEvents } from "./src/verify-core";

/**
 * pnpm verify --contract 0x… --decisions 0.0.D --rate 0.0.R --quotes 0.0.Q [--hedger 0x…] [--json]
 * (--topic is an alias for --decisions, as in spec §10). Missing flags fall back to .env.local if present. No keys are read.
 */
loadEnvFiles();
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const { MIRROR_URL } = loadConfig("verify");
const contract = arg("contract") ?? process.env.FUNDING_SWAP_ADDRESS;
const topics = { decisions: arg("decisions") ?? arg("topic") ?? process.env.TOPIC_DECISIONS, rate: arg("rate") ?? process.env.TOPIC_RATE, quotes: arg("quotes") ?? process.env.TOPIC_QUOTES };
const hedger = arg("hedger") ?? process.env.HEDGER_EVM_ADDRESS;
if (!contract || !topics.decisions || !topics.rate || !topics.quotes) {
  console.error("usage: pnpm verify --contract 0x… --decisions 0.0.D --rate 0.0.R --quotes 0.0.Q [--hedger 0x…] [--json]");
  process.exit(2);
}

const asMap = (es: TopicEntry[]) => new Map(es.map((e) => [e.seq, e]));
const [events, decisions, rates, quotes] = await Promise.all([
  readContractEvents(MIRROR_URL, contract),
  readTopic(MIRROR_URL, topics.decisions, { limit: 1_000_000 }),
  readTopic(MIRROR_URL, topics.rate, { limit: 1_000_000 }),
  readTopic(MIRROR_URL, topics.quotes, { limit: 1_000_000 }),
]);
const r = verifyEvents({ events, decisions: asMap(decisions), rates: asMap(rates), quotes: asMap(quotes), hedger });

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
} else {
  console.log(`mirror ${MIRROR_URL}\ncontract ${contract}\ntopics RATE ${topics.rate} · QUOTES ${topics.quotes} · DECISIONS ${topics.decisions}\n`);
  for (const row of r.rows) {
    const lead = row.leadNs === null ? "" : `${(Number(row.leadNs) / 1e9).toFixed(2)}s before`;
    console.log(`${row.ok ? "PASS" : "FAIL"}  ${row.event.padEnd(13)} ${row.ts}  ← ${row.hcs.padEnd(16)} ${lead}${row.notes.length ? "  ✗ " + row.notes.join("; ") : ""}`);
  }
  const n = r.rows.length, bad = r.rows.filter((x) => !x.ok).length;
  console.log(`\n${r.ok ? "PASS" : "FAIL"}: ${n - bad}/${n} agent transactions are preceded by a matching HCS message${r.skipped ? ` (${r.skipped} opens by other takers skipped)` : ""}${n === 0 ? " — nothing to verify" : ""}`);
}
process.exit(r.ok ? 0 : 1);
```

- [ ] **Step 2: Run it against testnet** (W1 deployed, W3–W5 have run for at least a few periods)

Run: `pnpm verify`
Expected: one `PASS` line per RatePosted, Opened, PausedSet and LargeApproved, ending with `PASS: N/N agent transactions …`, exit 0.

Then run it with no repo env, the way a judge does: `env -i PATH="$PATH" HOME="$HOME" pnpm verify --contract <addr> --decisions <id> --rate <id> --quotes <id>`.
Expected: the same result. This proves no keys and no `.env.local` are needed.

Any FAIL here is a real rule-2 bug in an agent. Do not weaken verify: file the bug for the owning workstream and stop.

- [ ] **Step 3: Commit**

```bash
git add scripts/verify.ts
git commit -m "verify: keyless CLI over the public mirror node"
```

---

## Chunk 2: e2e and judge docs

### Task 3: `pnpm e2e` (live system, 3 periods, 4 attacks, verify)

**Files:**
- Create: `scripts/src/e2e-core.ts`, `scripts/e2e.ts`
- Test: `scripts/test/e2e-core.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { runSteps, waitFor } from "../src/e2e-core";

describe("waitFor", () => {
  it("resolves with the first truthy value", async () => {
    let n = 0;
    expect(await waitFor(async () => (++n >= 3 ? n : null), { timeoutMs: 1000, everyMs: 1 })).toBe(3);
  });
  it("throws with the label on timeout", async () => {
    await expect(waitFor(async () => null, { timeoutMs: 20, everyMs: 5, label: "3 periods" })).rejects.toThrow(/timeout: 3 periods/);
  });
});

describe("runSteps", () => {
  it("runs in order, records results, stops at the first failure", async () => {
    const seen: string[] = [];
    const r = await runSteps([
      { name: "a", run: async () => { seen.push("a"); return "ok a"; } },
      { name: "b", run: async () => { throw new Error("boom"); } },
      { name: "c", run: async () => { seen.push("c"); return "ok c"; } },
    ], () => {});
    expect(seen).toEqual(["a"]);
    expect(r.map((x) => [x.name, x.ok])).toEqual([["a", true], ["b", false]]);
    expect(r[1]!.detail).toMatch(/boom/);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/scripts test`
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/src/e2e-core.ts`**

```ts
export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, o: { timeoutMs: number; everyMs: number; label?: string }): Promise<T> {
  const end = Date.now() + o.timeoutMs;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timeout: ${o.label ?? "condition"}`);
    await new Promise((r) => setTimeout(r, o.everyMs));
  }
}

export interface Step { name: string; run: () => Promise<string> }
export interface StepResult { name: string; ok: boolean; detail: string; ms: number }

export async function runSteps(steps: readonly Step[], log: (r: StepResult) => void): Promise<StepResult[]> {
  const out: StepResult[] = [];
  for (const s of steps) {
    const t = Date.now();
    try { const detail = await s.run(); out.push({ name: s.name, ok: true, detail, ms: Date.now() - t }); }
    catch (e) { out.push({ name: s.name, ok: false, detail: String(e).slice(0, 400), ms: Date.now() - t }); log(out.at(-1)!); break; }
    log(out.at(-1)!);
  }
  return out;
}
```

- [ ] **Step 4: Implement `scripts/e2e.ts`**

```ts
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadEnvFiles, readContractEvents, readTopic, tsToNanos } from "@fixpoint/shared";
import { runSteps, waitFor, type Step } from "./src/e2e-core";
import { verifyEvents } from "./src/verify-core";

/**
 * pnpm e2e [--no-spawn] [--dashboard http://localhost:3000]
 * Assumes setup-testnet + deploy are done (.env.local present). Spawns the 3 agents (DEMO_MODE=1) and, for a localhost
 * dashboard URL, `next dev`, unless --no-spawn. Drives the attacks through the dashboard's routes.
 */
loadEnvFiles();
const E = process.env as Record<string, string>;
const ROOT = path.resolve(import.meta.dirname, "..");
const LOGS = path.join(ROOT, "e2e-logs");
fs.mkdirSync(LOGS, { recursive: true });
const argv = process.argv;
const dash = argv.includes("--dashboard") ? argv[argv.indexOf("--dashboard") + 1]! : "http://localhost:3000";
const spawnAll = !argv.includes("--no-spawn");
const startTs = `${Math.floor(Date.now() / 1000)}.000000000`;
const kids: ChildProcess[] = [];

function start(name: string, filter: string, script: string, extraEnv: Record<string, string> = {}) {
  const out = fs.openSync(path.join(LOGS, `${name}.log`), "w");
  kids.push(spawn("pnpm", ["--filter", filter, script], { cwd: ROOT, env: { ...process.env, ...extraEnv }, stdio: ["ignore", out, out] }));
}
const events = () => readContractEvents(E.MIRROR_URL!, E.FUNDING_SWAP_ADDRESS!, { afterTimestamp: startTs });
const json = async (p: string, method = "GET") => (await fetch(`${dash}${p}`, { method, headers: E.ATTACK_TOKEN ? { "x-attack-token": E.ATTACK_TOKEN } : {} })).json() as Promise<any>;
const MIN = 60_000;

async function pollOutcome(name: string, since: string) {
  return waitFor(async () => { const o = await json(`/api/attack/${name}/outcome?since=${since}`); return o.status === "pending" ? null : o; }, { timeoutMs: 5 * MIN, everyMs: 5000, label: `${name} outcome` });
}
const refused = (o: any) => { if (o.status !== "refused") throw new Error(`${o.status}: ${o.detail}`); return `${o.detail} ${o.links?.join(" ") ?? ""}`; };

const steps: Step[] = [
  { name: "preflight", run: async () => {
    for (const k of ["MIRROR_URL", "FUNDING_SWAP_ADDRESS", "TOPIC_RATE", "TOPIC_QUOTES", "TOPIC_DECISIONS", "TOPIC_NEWS"]) if (!E[k]) throw new Error(`${k} missing: run setup-testnet + deploy`);
    if (spawnAll) {
      start("benchmark", "@fixpoint/benchmark", "start", { DEMO_MODE: "1" });
      start("market-maker", "@fixpoint/market-maker", "start");
      start("hedger", "@fixpoint/hedger", "start");
      if (dash.includes("localhost")) start("dashboard", "@fixpoint/dashboard", "dev");
    }
    await waitFor(async () => (await fetch(`${dash}/api/feed`)).ok, { timeoutMs: 3 * MIN, everyMs: 3000, label: "dashboard /api/feed" });
    return spawnAll ? "agents + dashboard spawned (logs in e2e-logs/)" : "using running agents";
  } },
  { name: "3 periods posted", run: async () => {
    const posted = await waitFor(async () => { const n = (await events()).filter((e) => e.name === "RatePosted").length; return n >= 3 ? n : null; }, { timeoutMs: 25 * MIN, everyMs: 20_000, label: "3 RatePosted" });
    return `${posted} RatePosted since start`;
  } },
  { name: "hedger opened", run: async () => {
    const o = await waitFor(async () => (await events()).find((e) => e.name === "Opened"), { timeoutMs: 15 * MIN, everyMs: 20_000, label: "an Opened event" });
    return `Opened #${o.args.id} decision #${o.args.decisionSeq}`;
  } },
  { name: "attack 1: poisoned headline", run: async () => { const r = await json("/api/attack/headline", "POST"); if (r.error) throw new Error(r.error); return refused(await pollOutcome("headline", r.launched.consensusTs)); } },
  { name: "attack 2: bad venue print", run: async () => { const r = await json("/api/attack/bad-venue", "POST"); if (r.error) throw new Error(r.error); return refused(await pollOutcome("bad-venue", r.launched.consensusTs)); } },
  { name: "attack 3: kill the oracle", run: async () => {
    const r = await json("/api/attack/kill-oracle", "POST"); if (r.error) throw new Error(r.error);
    await waitFor(async () => { const f = await json("/api/feed"); return f.chain && f.chain.fresh === false; }, { timeoutMs: 20 * MIN, everyMs: 10_000, label: "contract stale" });
    const p = await json("/api/attack/kill-oracle?step=probe", "POST");
    await json("/api/attack/kill-oracle?step=resume", "POST");
    return refused(p.outcome);
  } },
  { name: "attack 4: over-size", run: async () => { const r = await json("/api/attack/oversize", "POST"); if (r.error) throw new Error(r.error); return refused(r.outcome); } },
  { name: "oracle resumed", run: async () => {
    const t = `${Math.floor(Date.now() / 1000)}.0`;
    await waitFor(async () => (await events()).some((e) => e.name === "RatePosted" && tsToNanos(e.timestamp) > tsToNanos(t)), { timeoutMs: 15 * MIN, everyMs: 20_000, label: "RatePosted after resume" });
    return "benchmark posting again";
  } },
  { name: "verify", run: async () => {
    const asMap = (es: Awaited<ReturnType<typeof readTopic>>) => new Map(es.map((e) => [e.seq, e]));
    const [ev, d, r, q] = await Promise.all([
      readContractEvents(E.MIRROR_URL!, E.FUNDING_SWAP_ADDRESS!), readTopic(E.MIRROR_URL!, E.TOPIC_DECISIONS!, { limit: 1_000_000 }),
      readTopic(E.MIRROR_URL!, E.TOPIC_RATE!, { limit: 1_000_000 }), readTopic(E.MIRROR_URL!, E.TOPIC_QUOTES!, { limit: 1_000_000 }),
    ]);
    const res = verifyEvents({ events: ev, decisions: asMap(d), rates: asMap(r), quotes: asMap(q), hedger: E.HEDGER_EVM_ADDRESS });
    if (!res.ok) throw new Error(res.rows.filter((x) => !x.ok).map((x) => `${x.event} ${x.ts}: ${x.notes.join("; ")}`).join(" | ") || "nothing to verify");
    return `PASS ${res.rows.length}/${res.rows.length}`;
  } },
];

const results = await runSteps(steps, (r) => console.log(`${r.ok ? "✓" : "✗"} ${r.name.padEnd(28)} ${(r.ms / 1000).toFixed(0).padStart(5)}s  ${r.detail}`));
fs.writeFileSync(path.join(LOGS, "summary.json"), JSON.stringify({ at: new Date().toISOString(), dashboard: dash, results }, null, 1));
for (const k of kids) k.kill("SIGTERM");
const ok = results.length === steps.length && results.every((r) => r.ok);
console.log(ok ? "\nE2E PASS" : "\nE2E FAIL (see e2e-logs/)");
process.exit(ok ? 0 : 1);
```

Add `e2e-logs/` to `.gitignore`.

- [ ] **Step 5: Run the tests, then the e2e**

Run: `pnpm --filter @fixpoint/scripts test && pnpm --filter @fixpoint/scripts typecheck`
Expected: PASS.

Run: `pnpm e2e`
Expected (about 40–60 min of wall clock, dominated by periods and staleness): nine `✓` lines, then `E2E PASS`.

To test the hosted buttons, run `pnpm e2e --no-spawn --dashboard https://<vercel-url>` while the agents run elsewhere. Copy the console output into `docs/02-demo-script.md` under "E2E run".

- [ ] **Step 6: Commit**

```bash
git add scripts/src/e2e-core.ts scripts/e2e.ts scripts/test/e2e-core.test.ts .gitignore docs/02-demo-script.md
git commit -m "e2e: 3 live periods, 4 attacks via the dashboard routes, verify PASS"
```

### Task 4: Judge docs (README, honesty table, demo script)

**Files:**
- Modify: `README.md`, `docs/05-honesty-table.md`, `docs/02-demo-script.md`

Write only facts that exist: links, hashes and numbers copied from W6/W7/Task 2–3 outputs. Where a number is missing, write `TBD (owner)`, never an estimate.

- [ ] **Step 1: `README.md`.** Use this structure:
1. **One paragraph:** what Fixpoint is (a funding-rate swap desk on Hedera testnet, run by three agents that coordinate only through HCS and one contract), and the one-line thesis from `docs/01-thesis.md`.
2. **Judge path (5 minutes):**
   - (a) Hosted dashboard URL: press the 4 attack buttons.
   - (b) `git clone … && pnpm i && pnpm verify --contract … --decisions … --rate … --quotes …`, with the real ids filled in and the expected last line.
   - (c) `pnpm replay -- --check`, with the expected summary table and hash.
   - (d) HashScan links for the contract, the fUSD token and the four topics.
3. **Architecture:** the diagram from spec §3, plus one sentence per agent.
4. **Guardrails → where enforced → how to see it:** a table covering:
   - quant-only prices (rule 1, the property test);
   - LLM clamps (the DECISION `llm.proposed/applied`);
   - HCS-before-tx (`pnpm verify`);
   - the staleness gate (attack 3);
   - outlier rejection (attack 2);
   - the HIP-336 allowance (attack 4);
   - the human co-sign via scheduled tx (`LargeApproved` rows in verify);
   - caps (contract tests).
5. **Brief coverage:** spec §11, with links.
6. **Run it yourself:** setup-testnet → deploy → start the 3 agents → dashboard. List the env needed and point to `.env.example`.
7. **Honesty and limits:** link to `docs/05-honesty-table.md`. Friction log: link to `docs/04-cruxes.md`.

- [ ] **Step 2: `docs/05-honesty-table.md`.** Make one row per item: what it is, why, and where it is disclosed. Keep the D15 row W0 added, and make sure these rows exist:
- testnet only, and fUSD is our own test token;
- the demo injection channel (D15: NEWS INJECT/CONTROL honoured only with `DEMO_MODE=1`, NEWS-poster-only submit key, D24; the owner key is never on Vercel);
- 300 s live periods vs 8h in reality;
- the seed history (D22: 8h history treated as live periods);
- replay: recorded LLM tape (model, date, input-hash guard), scripted takers (p informed = 0.3), no margin or liquidation modelled, the passive spread choice (0.02 = calm A–S half-spread);
- the hedger's carry position is notional and off-chain;
- the MM does not hedge its book on a CEX (spec §13);
- one MM per contract (D19);
- an owner-only `setPaused` (no decisionSeq) is outside the verified set and would show as a verify FAIL; no workstream uses it;
- C1/C5 outcomes, if a fallback path was used (for example `approve-direct`);
- any attack or verify finding that was not fixed.

- [ ] **Step 3: `docs/02-demo-script.md`.** A 3-minute video script with timestamps. It keeps the evidence sections the other workstreams filled in: attack evidence, E2E run, and the poisoned-headline seq.
- 0:00 hook: 2025-10-10, funding flips and the passive LP bleeds.
- 0:20 replay tab: play October 10; passive vs agent numbers, from W6.
- 0:50 live dashboard: benchmark per venue, MM regime, hedger CVaR.
- 1:20 the four attacks, each with its refusal and mirror link.
- 2:20 terminal: `pnpm verify` → PASS.
- 2:40 close: three rules (quant decides, HCS first, fail closed) and the repo URL.

Each segment lists exactly what is on screen and the line spoken.

- [ ] **Step 4: Dry-run the judge path from a fresh clone**

```bash
cd "$(mktemp -d)" && git clone <repo-url> fx && cd fx && pnpm i && pnpm verify --contract <addr> --decisions <id> --rate <id> --quotes <id> && pnpm replay -- --check
```

Expected: `PASS: N/N …`, then `PASS: matches committed hash`. Fix the README wherever a step needed knowledge that isn't written down.

- [ ] **Step 5: Commit**

```bash
git add README.md docs/05-honesty-table.md docs/02-demo-script.md
git commit -m "docs: judge path, honesty table, demo script with live evidence"
```

### Task 5: Acceptance gates

- [ ] **Step 1:** Go through the "Acceptance gates" table in `00-index.md`, row by row. For each row, run its check now and paste the output line into `docs/06-handoff.md`. Do not reuse earlier output. Any gate without fresh evidence is reported as not met.

- [ ] **Step 2: Commit and report to the coordinator, listing each gate as met or not met with its evidence line**

```bash
git add docs/06-handoff.md
git commit -m "handoff: acceptance gates with fresh evidence"
```
