import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HedgerPerceptionRaw } from "@fixpoint/quant";
import {
  evmWallet, fitDecision, fundingSwap, fusdToUnits, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, quoteDomain,
  readLatest, readTopic, revertName, submitMessage, tsToNanos, type DecisionMsg, type TopicEntry,
} from "@fixpoint/shared";
import { decideHedge, type HedgeDecision, type HedgeState } from "./decide";
import { topUpMargin } from "./fund";
import { perceiveHedger } from "./perceive";
import type { BestQuote } from "./quotes";
import { scheduleLargeApproval } from "./schedule";
import { buildHedgeState, trimRates, type ChainReads, type SwapView } from "./state";

export interface HedgerDeps {
  gather: () => Promise<{ state: HedgeState; input: string }>;
  perceive: (input: string) => Promise<{ raw: HedgerPerceptionRaw | null; error: string | null }>;
  decide: (s: HedgeState, raw: HedgerPerceptionRaw | null) => HedgeDecision;
  submitDecision: (d: HedgeDecision["decision"]) => Promise<bigint>;
  open: (best: BestQuote, notionalUnits: bigint, decisionSeq: bigint) => Promise<string>;
  schedule: (notionalUnits: bigint, decisionSeq: bigint) => Promise<string>;
  log: (event: string, data?: Record<string, unknown>) => void;
}
export const SCHEDULE_WAIT_S = 1800;

/**
 * Minor 1: after a restart, resume the co-sign wait from the newest SCHEDULE DECISION this hedger account paid for
 * (payer check: only the hedger's own messages count). Returns the unix second until which no new schedule is made, or 0.
 */
export function pendingScheduleFrom(entries: readonly TopicEntry[], hedgerId: string, nowS: number): number {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.payer !== hedgerId || e.msg?.kind !== "DECISION" || e.msg.agent !== "hedger" || e.msg.decision !== "SCHEDULE") continue;
    const until = Number(tsToNanos(e.consensusTs) / 1_000_000_000n) + SCHEDULE_WAIT_S;
    return until > nowS ? until : 0;
  }
  return 0;
}

/**
 * Envelope + fitDecision + submit. fitDecision throws when the DECISION cannot be made valid or small enough;
 * that throw propagates, and tick treats it exactly like an HCS failure: no action (rule 2).
 */
export function makeSubmitDecision(submit: (msg: DecisionMsg) => Promise<{ seq: bigint }>): HedgerDeps["submitDecision"] {
  return async (body) => (await submit(fitDecision({ v: 1, ts: Date.now(), nonce: makeNonce(), ...body }))).seq;
}

/**
 * The open action: margin top-up (D18), then open(…, decisionSeq). Called only after a HEDGE DECISION is on HCS, which is
 * the only link the funding has (D13 amendment). A failed top-up is logged and the open still goes ahead: the contract
 * checks initial margin and reverts InsufficientMargin if it is short, so this cannot fail open.
 */
export function makeOpen(topUp: () => Promise<bigint>, send: HedgerDeps["open"], log: HedgerDeps["log"]): HedgerDeps["open"] {
  return async (best, units, seq) => {
    try { const added = await topUp(); if (added > 0n) log("margin_topped_up", { units: added, decisionSeq: seq }); }
    catch (e) { log("topup_failed", { error: String(e).slice(0, 200), decisionSeq: seq }); }
    return send(best, units, seq);
  };
}

/** replay/data/seed-history.json (D22): a bare array or { apr: [...] }. Anything malformed → no seed (logged by the caller). */
export function parseSeedHistory(raw: unknown): number[] {
  const arr = Array.isArray(raw) ? raw : (raw as { apr?: unknown } | null)?.apr;
  return Array.isArray(arr) && arr.every((x) => typeof x === "number" && Number.isFinite(x)) ? (arr as number[]) : [];
}

export async function tick(d: HedgerDeps, s: { pendingScheduleUntil: number }, nowS = Math.floor(Date.now() / 1000)): Promise<void> {
  const { state, input } = await d.gather();
  const p = await d.perceive(input);
  if (p.error) d.log("llm_fallback", { error: p.error });
  const dec = d.decide(state, p.raw);
  if (dec.action?.type === "schedule" && nowS < s.pendingScheduleUntil) { d.log("awaiting_cosign"); return; }
  // Rule 2: the DECISION goes to HCS first; only its sequence number unlocks an action.
  let seq: bigint;
  try { seq = await d.submitDecision(dec.decision); }
  catch (e) { d.log("hcs_failed_no_action", { error: String(e) }); return; }
  if (!(seq > 0n)) { d.log("hcs_failed_no_action", { error: `bad sequence number ${seq}` }); return; } // contract reverts MissingDecision on 0
  d.log("decision", { seq, decision: dec.decision.decision, quant: dec.decision.quant });
  if (dec.action?.type === "open") {
    try { d.log("opened", { tx: await d.open(dec.action.best, dec.action.notionalUnits, seq), decisionSeq: seq }); }
    catch (e) { d.log("open_reverted", { reason: revertName(e), error: String(e).slice(0, 200) }); }
  } else if (dec.action?.type === "schedule") {
    try { const id = await d.schedule(dec.action.notionalUnits, seq); s.pendingScheduleUntil = nowS + SCHEDULE_WAIT_S; d.log("scheduled", { scheduleId: id, decisionSeq: seq, approve: `pnpm --filter @fixpoint/hedger approve ${id}` }); }
    catch (e) { d.log("schedule_failed", { error: String(e) }); }
  }
}

const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), agent: "hedger", event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

async function main() {
  loadEnvFiles();
  const cfg = loadConfig("hedger");
  const client = hederaClient(cfg.HEDGER_ID, cfg.HEDGER_KEY);
  const stop = () => { client.close(); process.exit(0); }; // the SDK keeps gRPC channels open (crux log, Task 0.4)
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const wallet = evmWallet(cfg.HEDGER_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID);
  const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, wallet);
  const domain = quoteDomain(cfg.CHAIN_ID, cfg.FUNDING_SWAP_ADDRESS);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const seedFile = path.resolve(repoRoot, cfg.SEED_HISTORY_FILE);
  const seed = fs.existsSync(seedFile) ? parseSeedHistory(JSON.parse(fs.readFileSync(seedFile, "utf8"))) : [];
  if (!seed.length) log("seed_missing", { seedFile });
  // No margin top-up here: funding carries no decisionSeq, so it runs only inside open, after a HEDGE DECISION (D13 amendment).
  log("start", { seedPoints: seed.length, hedger: wallet.address });
  let rateCache: TopicEntry[] = [];
  let lastRateSeq: bigint | undefined;

  const deps: HedgerDeps = {
    gather: async () => {
      const nowS = Math.floor(Date.now() / 1000);
      // RATE tail kept in memory, trimmed to HISTORY_LOOKBACK periods; only new messages are fetched each tick.
      const fetched = await readTopic(cfg.MIRROR_URL, cfg.TOPIC_RATE, lastRateSeq === undefined ? {} : { afterSeq: lastRateSeq });
      if (fetched.length) lastRateSeq = fetched.at(-1)!.seq;
      rateCache = trimRates([...rateCache, ...fetched], cfg.HISTORY_LOOKBACK);
      const quotes = await readLatest(cfg.MIRROR_URL, cfg.TOPIC_QUOTES, 50); // newest quotes; readTopic would return the oldest
      const [isFresh, lastPeriod, mm, paused, live, allowance, caps] = await Promise.all([
        swap.isFresh!(), swap.lastPeriod!(), swap.mm!(), swap.paused!(), swap.liveSwapIds!(), swap.largeAllowance!(wallet.address), swap.getCaps!(),
      ]);
      const swaps: SwapView[] = [];
      for (const id of live as bigint[]) {
        const sw = await swap.getSwap!(id);
        swaps.push({ receiver: String(sw.receiver), payer: String(sw.payer), notional: BigInt(sw.notional), live: Boolean(sw.live) });
      }
      const chain: ChainReads = {
        isFresh: Boolean(isFresh), lastPeriod: BigInt(lastPeriod), mm: String(mm), paused: Boolean(paused), swaps,
        largeAllowance: BigInt(allowance), largeNotional: BigInt(caps.largeNotional),
        isNonceUsed: async (n) => Boolean(await swap.nonceUsed!(n)),
      };
      return buildHedgeState({ rates: rateCache, quotes, chain, cfg, seed, nowS, domain, hedgerAddress: wallet.address });
    },
    perceive: (input) => perceiveHedger(input, { apiKey: cfg.GEMINI_API_KEY, model: cfg.LLM_MODEL, timeoutMs: cfg.LLM_TIMEOUT_MS }),
    decide: decideHedge,
    submitDecision: makeSubmitDecision((msg) => submitMessage(client, cfg.TOPIC_DECISIONS, msg)),
    open: makeOpen(
      () => topUpMargin(cfg, client, wallet, swap, fusdToUnits(cfg.TARGET_MARGIN)),
      async (best, units, seq) => {
        const tx = await swap.open!(best.quote, best.sig, units, seq, { gasLimit: GAS.open });
        await tx.wait();
        return tx.hash as string;
      },
      log,
    ),
    schedule: (units, seq) => scheduleLargeApproval(client, { contract: cfg.FUNDING_SWAP_ADDRESS, taker: wallet.address, notionalUnits: units, decisionSeq: seq, approverId: cfg.HUMAN_APPROVER_ID, ttlS: SCHEDULE_WAIT_S }),
    log,
  };
  let pendingScheduleUntil = 0;
  try { pendingScheduleUntil = pendingScheduleFrom(await readLatest(cfg.MIRROR_URL, cfg.TOPIC_DECISIONS, 100), cfg.HEDGER_ID, Math.floor(Date.now() / 1000)); }
  catch (e) { log("decisions_read_failed", { error: String(e).slice(0, 200) }); }
  if (pendingScheduleUntil) log("awaiting_cosign_from_previous_run", { until: pendingScheduleUntil });
  const s = { pendingScheduleUntil };
  for (;;) {
    try { await tick(deps, s); } catch (e) { log("tick_error", { error: String(e) }); } // gather/mirror/RPC failure: no DECISION, no action
    await new Promise((r) => setTimeout(r, cfg.HEDGER_TICK_SECONDS * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => { log("fatal", { error: String(e) }); process.exit(1); });
