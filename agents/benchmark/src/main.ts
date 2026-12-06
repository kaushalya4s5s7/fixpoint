import { pathToFileURL } from "node:url";
import type { ethers } from "ethers";
import type { BenchmarkParams, VenueReading } from "@fixpoint/quant";
import {
  currentPeriod, encodeMessage, evmWallet, fundingSwap, fundingSwapInterface, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, readTopic,
  revertName, submitMessage, tsToNanos, wadToApr, type Config, type NewsMsg, type RateMsg,
} from "@fixpoint/shared";
import { decideBenchmark, type BenchPost, type RateBody } from "./decide";
import { applyDemo, type NewsEvent } from "./demo";
import { checkJumpCap, gasLimitFor, isLowBalance, LOW_BALANCE_HBAR } from "./chain";
import { runKeeper, type KeeperChain, type KeeperCursor } from "./keeper";
import { log as defaultLog } from "./log";
import { fetchAll } from "./venues";
import { timedFetch } from "./venues/http";

export interface PostedState { lastPosted: number | null; lastPostedPeriod: number | null }

export interface Deps {
  now: () => number;
  periodSeconds: number;
  demoMode: boolean;
  params: BenchmarkParams;
  fetchReadings: (nowS: number) => Promise<{ readings: VenueReading[]; errors: Record<string, string> }>;
  readNews: () => Promise<NewsEvent[]>;
  /** The last posted period and its rate, from the chain (lastPeriod() + getRate()). */
  readPosted: () => Promise<PostedState>;
  submitRate: (body: RateBody) => Promise<bigint>;
  postRate: (post: BenchPost, hcsSeq: bigint) => Promise<string>;
  /** Settlement keeper over chain state (runKeeper). */
  settleDue: () => Promise<number[]>;
  readMaxJumpWad: () => Promise<bigint>;
  balanceWeibars?: () => Promise<bigint>;
  log: (event: string, data?: Record<string, unknown>) => void;
}
/** lastPosted/lastPostedPeriod mirror the chain (re-read every tick); pendingJump is the agent's own (spec 5.4 step 4). */
export interface LoopState extends PostedState { pendingJump: number | null }

const err = (e: unknown) => String(e).slice(0, 200);

/** One poll. The RATE/post step and the keeper are independent: settle carries no decision link, so it runs even when the agent is halted or HCS fails. */
export async function tick(d: Deps, s: LoopState): Promise<void> {
  try { await rateStep(d, s); } catch (e) { d.log("rate_step_error", { error: err(e) }); }
  try { const settled = await d.settleDue(); if (settled.length) d.log("settled", { periods: settled }); }
  catch (e) { d.log("settle_failed", { error: err(e) }); }
  if (d.balanceWeibars) {
    try {
      const b = await d.balanceWeibars();
      if (isLowBalance(b)) d.log("low_balance", { level: "warn", hbar: Number(b) / 1e18, minHbar: LOW_BALANCE_HBAR });
    } catch (e) { d.log("balance_unavailable", { error: err(e) }); }
  }
}

async function rateStep(d: Deps, s: LoopState): Promise<void> {
  const nowS = d.now();
  const period = currentPeriod(nowS, d.periodSeconds);
  // The jump guard and once-per-period rule need the chain's last rate. Unknown → no RATE, no post (fail closed).
  try { Object.assign(s, await d.readPosted()); }
  catch (e) { d.log("chain_unavailable_no_action", { error: err(e) }); return; }

  const { readings, errors } = await d.fetchReadings(nowS);
  if (Object.keys(errors).length) d.log("venue_errors", errors);
  let news: NewsEvent[] = [];
  if (d.demoMode) {
    try { news = await d.readNews(); } catch (e) { d.log("news_unavailable", { error: err(e) }); } // no injections this tick
  }
  const demo = applyDemo(readings, news, nowS, d.demoMode, d.params.venueStaleSeconds);
  if (demo.injected.length) d.log("demo_injected", { venues: demo.injected });

  const dec = decideBenchmark({ readings: demo.readings, nowS, period, halted: demo.halted, params: d.params,
    lastPosted: s.lastPosted, lastPostedPeriod: s.lastPostedPeriod, pendingJump: s.pendingJump });
  if (!dec.message) { s.pendingJump = null; d.log("halted"); return; }

  let seq: bigint;
  try { seq = await d.submitRate(dec.message); }
  catch (e) { d.log("hcs_failed_no_action", { error: err(e) }); return; } // rule 2
  s.pendingJump = dec.nextPendingJump;
  d.log("rate", { seq, period, status: dec.message.status, apr: dec.message.aprBenchmark });

  if (!dec.post) return;
  try {
    const tx = await d.postRate(dec.post, seq);
    s.lastPosted = wadToApr(dec.post.aprWad);
    s.lastPostedPeriod = dec.post.period;
    d.log("posted", { tx, period: dec.post.period, jump: dec.post.jump, hcsSeq: seq });
  } catch (e) {
    const reason = revertName(e);
    d.log("post_reverted", { reason, error: err(e) });
    if (reason === "JumpTooLarge") {
      try {
        const chainMaxJumpWad = await d.readMaxJumpWad();
        d.log("jump_cap_mismatch", { level: "error", chainMaxJumpWad, agentMaxJumpApr: d.params.maxJumpApr,
          hint: "contract caps.maxJumpWad is below MAX_JUMP_APR: every move between them will revert. Fix the caps or the config." });
      } catch (e2) { d.log("jump_cap_mismatch", { level: "error", agentMaxJumpApr: d.params.maxJumpApr, capsError: err(e2) }); }
    }
    // The tx may have landed even though we saw an error (e.g. a wait() timeout): trust the chain, not memory.
    try { Object.assign(s, await d.readPosted()); d.log("resynced", { lastPostedPeriod: s.lastPostedPeriod, lastPosted: s.lastPosted }); }
    catch (e2) { d.log("resync_failed", { error: err(e2) }); }
  }
}

/** Dry run: build and validate the exact HCS message (schema + 1024 bytes), log it, and send nothing. Posts are kept in memory. */
export function dryRunIo(log: Deps["log"]): Pick<Deps, "submitRate" | "postRate" | "settleDue" | "readPosted" | "readMaxJumpWad"> {
  let seq = 0n;
  let posted: PostedState = { lastPosted: null, lastPostedPeriod: null };
  return {
    submitRate: async (body) => {
      const msg: RateMsg = { v: 1, ts: Date.now(), nonce: makeNonce(), ...body };
      const bytes = encodeMessage(msg).length; // throws exactly as submitMessage would
      log("dry_run_rate", { bytes, msg });
      return ++seq;
    },
    postRate: async (p, hcsSeq) => {
      log("dry_run_post", { ...p, fn: p.jump ? "postRateJump" : "postRate", hcsSeq });
      posted = { lastPosted: wadToApr(p.aprWad), lastPostedPeriod: p.period };
      return "dry-run";
    },
    readPosted: async () => posted,
    settleDue: async () => [],
    readMaxJumpWad: async () => 0n,
  };
}

/** tx.wait(confirms, timeout): a hung receipt must not stall the loop; the next tick resyncs from the chain. */
const TX_WAIT_MS = 60_000;
const MAX_NEWS_TTL_S = 3600; // NewsMsgSchema caps ttlS at 3600

function benchmarkParams(cfg: Config<"benchmark">): BenchmarkParams {
  return { venueStaleSeconds: cfg.VENUE_STALE_SECONDS, minVenues: cfg.MIN_VENUES, outlierMad: cfg.OUTLIER_MAD, madFloorApr: cfg.MAD_FLOOR_APR, maxJumpApr: cfg.MAX_JUMP_APR, jumpConfirmTolApr: cfg.JUMP_CONFIRM_TOL_APR };
}

/** Decode the `expected` argument of a WrongPeriod(expected, got) revert, or null. */
function wrongPeriodExpected(e: unknown): number | null {
  const data = (e as { data?: string })?.data ?? (e as any)?.info?.error?.data;
  if (typeof data !== "string" || !data.startsWith("0x")) return null;
  try {
    const parsed = fundingSwapInterface.parseError(data);
    return parsed?.name === "WrongPeriod" ? Number(parsed.args[0]) : null;
  } catch { return null; }
}

/** JSON-RPC (chain) implementations of the keeper, post-state and caps reads. Never the mirror: it lags. */
function chainIo(swap: ethers.Contract, wallet: ethers.Wallet) {
  const lastPeriod = async () => Number(await swap.lastPeriod!());
  const getRate = async (p: number) => {
    const r = await swap.getRate!(p);
    return { aprWad: r.aprWad as bigint, set: r.set as boolean };
  };
  const keeperChain: KeeperChain = {
    lastSettled: async () => Number(await swap.lastSettled!()),
    lastPeriod,
    isSet: async (p) => (await getRate(p)).set,
    // Nothing settled yet: the contract tells us its first posted period through settle's WrongPeriod(expected, got).
    firstPosted: async () => {
      const last = await lastPeriod();
      try { await swap.settle!.staticCall(last); return last; }
      catch (e) { return wrongPeriodExpected(e); }
    },
    settle: async (p) => {
      const gasLimit = await gasLimitFor(() => swap.settle!.estimateGas(p), GAS.settle);
      const tx = await swap.settle!(p, { gasLimit });
      await tx.wait(1, TX_WAIT_MS);
      return tx.hash as string;
    },
  };
  const readPosted = async (): Promise<PostedState> => {
    const lp = await lastPeriod();
    const r = await getRate(lp);
    return r.set ? { lastPosted: wadToApr(r.aprWad), lastPostedPeriod: lp } : { lastPosted: null, lastPostedPeriod: null };
  };
  const readMaxJumpWad = async () => (await swap.getCaps!()).maxJumpWad as bigint;
  const postRate = async (p: BenchPost, seq: bigint) => {
    const fn = p.jump ? swap.postRateJump! : swap.postRate!;
    const gasLimit = await gasLimitFor(() => fn.estimateGas(p.period, p.aprWad, seq), GAS.postRate);
    const tx = await fn(p.period, p.aprWad, seq, { gasLimit });
    await tx.wait(1, TX_WAIT_MS);
    return tx.hash as string;
  };
  const balanceWeibars = async () => wallet.provider!.getBalance(wallet.address);
  return { keeperChain, readPosted, readMaxJumpWad, postRate, balanceWeibars };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "1";
  const once = process.argv.includes("--once");
  loadEnvFiles();
  const cfg = loadConfig("benchmark");
  const mirrorFetch = timedFetch(10_000);

  let newsCursor: bigint | undefined;
  let news: NewsEvent[] = [];
  const now = () => Math.floor(Date.now() / 1000);
  const common = {
    now,
    periodSeconds: cfg.PERIOD_SECONDS,
    demoMode: cfg.DEMO_MODE,
    params: benchmarkParams(cfg),
    fetchReadings: (nowS: number) => fetchAll(cfg.VENUES, nowS),
    readNews: async () => {
      const entries = await readTopic(cfg.MIRROR_URL, cfg.TOPIC_NEWS, { afterSeq: newsCursor, fetchFn: mirrorFetch });
      for (const e of entries) {
        newsCursor = e.seq;
        if (e.msg?.kind === "NEWS") news.push({ atS: Number(tsToNanos(e.consensusTs) / 1_000_000_000n), msg: e.msg as NewsMsg });
      }
      news = news.filter((e) => e.atS + MAX_NEWS_TTL_S > now()); // expired events can never matter again
      return news;
    },
    log: defaultLog,
  };

  let deps: Deps;
  let close = () => {};
  if (dryRun) {
    deps = { ...common, ...dryRunIo(defaultLog) };
  } else {
    const client = hederaClient(cfg.BENCHMARK_ID, cfg.BENCHMARK_KEY);
    close = () => client.close(); // the SDK keeps gRPC channels open (crux log, Task 0.4)
    const wallet = evmWallet(cfg.BENCHMARK_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID);
    const io = chainIo(fundingSwap(cfg.FUNDING_SWAP_ADDRESS, wallet), wallet);
    try { checkJumpCap(await io.readMaxJumpWad(), cfg.MAX_JUMP_APR); }
    catch (e) { defaultLog("refuse_start", { level: "error", error: err(e) }); close(); process.exit(1); }
    const cursor: KeeperCursor = { next: null };
    deps = {
      ...common,
      readPosted: io.readPosted,
      readMaxJumpWad: io.readMaxJumpWad,
      balanceWeibars: io.balanceWeibars,
      submitRate: async (body) => (await submitMessage(client, cfg.TOPIC_RATE, { v: 1, ts: Date.now(), nonce: makeNonce(), ...body })).seq,
      postRate: io.postRate,
      settleDue: () => runKeeper(io.keeperChain, cursor, defaultLog),
    };
  }
  // Resume from chain state (JSON-RPC lastPeriod/getRate), re-read at the start of every tick.
  const s: LoopState = { ...(await deps.readPosted()), pendingJump: null };
  const stop = () => { close(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  defaultLog("start", { venues: cfg.VENUES, period: cfg.PERIOD_SECONDS, demo: cfg.DEMO_MODE, dryRun, resumeFrom: s.lastPostedPeriod });
  for (;;) {
    try { await tick(deps, s); } catch (e) { defaultLog("tick_error", { error: err(e) }); }
    if (once) return stop();
    await new Promise((r) => setTimeout(r, cfg.RATE_POLL_SECONDS * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { defaultLog("fatal", { error: String(e).slice(0, 300) }); process.exit(1); });
}
