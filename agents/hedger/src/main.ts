import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HedgerPerceptionRaw } from "@fixpoint/quant";
import {
  evmWallet, fitDecision, fundingSwap, fusdToUnits, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, periodSeries, quoteDomain,
  readLatest, readTopic, revertName, submitMessage, tsToNanos, unitsToFusd, wadToApr, type DecisionMsg, type RateMsg, type TopicEntry,
} from "@fixpoint/shared";
import { decideHedge, type HedgeDecision, type HedgeState } from "./decide";
import { topUpMargin } from "./fund";
import { buildHedgerInput, perceiveHedger } from "./perceive";
import { bestReceiverQuote, type BestQuote } from "./quotes";
import { scheduleLargeApproval } from "./schedule";

export interface HedgerDeps {
  gather: () => Promise<{ state: HedgeState; input: string }>;
  perceive: (input: string) => Promise<{ raw: HedgerPerceptionRaw | null; error: string | null }>;
  decide: (s: HedgeState, raw: HedgerPerceptionRaw | null) => HedgeDecision;
  submitDecision: (d: HedgeDecision["decision"]) => Promise<bigint>;
  open: (best: BestQuote, notionalUnits: bigint, decisionSeq: bigint) => Promise<string>;
  schedule: (notionalUnits: bigint, decisionSeq: bigint) => Promise<string>;
  log: (event: string, data?: Record<string, unknown>) => void;
}
const SCHEDULE_WAIT_S = 1800;

/**
 * Envelope + fitDecision + submit. fitDecision throws when the DECISION cannot be made valid or small enough;
 * that throw propagates, and tick treats it exactly like an HCS failure: no action (rule 2).
 */
export function makeSubmitDecision(submit: (msg: DecisionMsg) => Promise<{ seq: bigint }>): HedgerDeps["submitDecision"] {
  return async (body) => (await submit(fitDecision({ v: 1, ts: Date.now(), nonce: makeNonce(), ...body }))).seq;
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
  let topped = 0n;
  try { topped = await topUpMargin(cfg, client, wallet, swap, fusdToUnits(cfg.TARGET_MARGIN)); }
  catch (e) { log("topup_failed", { error: String(e).slice(0, 200) }); } // opens then revert InsufficientMargin: fail closed
  log("start", { seedPoints: seed.length, toppedUpUnits: topped, hedger: wallet.address });
  const rateCache: TopicEntry[] = [];

  const deps: HedgerDeps = {
    gather: async () => {
      const nowS = Math.floor(Date.now() / 1000);
      const after = rateCache.at(-1)?.seq; // RATE tail kept in memory; only new messages are fetched each tick
      rateCache.push(...(await readTopic(cfg.MIRROR_URL, cfg.TOPIC_RATE, after === undefined ? {} : { afterSeq: after })));
      const rates = rateCache.filter((e) => e.msg?.kind === "RATE");
      const latestAt = rates.length ? Number(tsToNanos(rates.at(-1)!.consensusTs) / 1_000_000_000n) : 0;
      const quotes = await readLatest(cfg.MIRROR_URL, cfg.TOPIC_QUOTES, 50); // newest quotes; readTopic would return the oldest
      const [fresh, lastPeriod, mm, live, allowance, caps] = await Promise.all([swap.isFresh!(), swap.lastPeriod!(), swap.mm!(), swap.liveSwapIds!(), swap.largeAllowance!(wallet.address), swap.getCaps!()]);
      let best = await bestReceiverQuote(quotes, { nowS, domain, mm, lastPeriod: Number(lastPeriod), minTtlS: 15 });
      if (best && (await swap.nonceUsed!(best.quote.nonce))) best = null;
      const me = wallet.address.toLowerCase();
      let hedged = 0n;
      let liveSwaps = 0;
      for (const id of live as bigint[]) {
        const sw = await swap.getSwap!(id);
        if (!sw.live) continue;
        const r = String(sw.receiver).toLowerCase(), py = String(sw.payer).toLowerCase();
        if (r === me || py === me) liveSwaps += 1;
        if (r === me) hedged += sw.notional as bigint;
      }
      const history = [...seed, ...periodSeries(rates.map((e) => ({ msg: e.msg as RateMsg, consensusTs: e.consensusTs }))).map((r) => r.apr)];
      const state: HedgeState = {
        history, period: Number(lastPeriod), fresh: Boolean(fresh) && nowS - latestAt <= cfg.MAX_DATA_AGE_S, best,
        carryNotional: cfg.CARRY_NOTIONAL, alreadyHedged: unitsToFusd(hedged), liveSwaps, cvarLimitBase: cfg.CVAR_LIMIT_APR,
        paths: cfg.HEDGE_PATHS, seed: cfg.HEDGE_SEED, block: cfg.HEDGE_BLOCK, lookback: cfg.HISTORY_LOOKBACK,
        minTrade: cfg.MIN_TRADE, largeThreshold: unitsToFusd(caps.largeNotional), largeAllowance: unitsToFusd(allowance), model: cfg.LLM_MODEL, hedgerAddress: wallet.address,
      };
      return { state, input: buildHedgerInput({ recentRates: history.slice(-24), K: best ? wadToApr(best.quote.fixedAprWad) : null, cvarLimitBase: cfg.CVAR_LIMIT_APR, headlines: [] }) };
    },
    perceive: (input) => perceiveHedger(input, { model: cfg.LLM_MODEL, timeoutMs: cfg.LLM_TIMEOUT_MS }),
    decide: decideHedge,
    submitDecision: makeSubmitDecision((msg) => submitMessage(client, cfg.TOPIC_DECISIONS, msg)),
    open: async (best, units, seq) => {
      await topUpMargin(cfg, client, wallet, swap, fusdToUnits(cfg.TARGET_MARGIN));
      const tx = await swap.open!(best.quote, best.sig, units, seq, { gasLimit: GAS.open });
      await tx.wait();
      return tx.hash as string;
    },
    schedule: (units, seq) => scheduleLargeApproval(client, { contract: cfg.FUNDING_SWAP_ADDRESS, taker: wallet.address, notionalUnits: units, decisionSeq: seq, approverId: cfg.HUMAN_APPROVER_ID, ttlS: SCHEDULE_WAIT_S }),
    log,
  };
  const s = { pendingScheduleUntil: 0 };
  for (;;) {
    try { await tick(deps, s); } catch (e) { log("tick_error", { error: String(e) }); } // gather/mirror/RPC failure: no DECISION, no action
    await new Promise((r) => setTimeout(r, cfg.HEDGER_TICK_SECONDS * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((e) => { log("fatal", { error: String(e) }); process.exit(1); });
