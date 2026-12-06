import { pathToFileURL } from "node:url";
import type { BenchmarkParams, VenueReading } from "@fixpoint/quant";
import {
  currentPeriod, encodeMessage, evmWallet, fundingSwap, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, readContractEvents, readTopic,
  revertName, submitMessage, tsToNanos, wadToApr, type Config, type NewsMsg, type RateMsg,
} from "@fixpoint/shared";
import { decideBenchmark, type BenchPost, type RateBody } from "./decide";
import { applyDemo, type NewsEvent } from "./demo";
import { periodsToSettle } from "./keeper";
import { log as defaultLog } from "./log";
import { fetchAll } from "./venues";
import { timedFetch } from "./venues/http";

export interface Deps {
  now: () => number;
  periodSeconds: number;
  demoMode: boolean;
  params: BenchmarkParams;
  fetchReadings: (nowS: number) => Promise<{ readings: VenueReading[]; errors: Record<string, string> }>;
  readNews: () => Promise<NewsEvent[]>;
  submitRate: (body: RateBody) => Promise<bigint>;
  postRate: (post: BenchPost, hcsSeq: bigint) => Promise<string>;
  settleDue: (posted: number[]) => Promise<number[]>;
  log: (event: string, data?: Record<string, unknown>) => void;
}
export interface LoopState { lastPosted: number | null; lastPostedPeriod: number | null; pendingJump: number | null; posted: number[] }

export async function tick(d: Deps, s: LoopState): Promise<void> {
  const nowS = d.now();
  const period = currentPeriod(nowS, d.periodSeconds);
  const { readings, errors } = await d.fetchReadings(nowS);
  if (Object.keys(errors).length) d.log("venue_errors", errors);
  const demo = applyDemo(readings, d.demoMode ? await d.readNews() : [], nowS, d.demoMode, d.params.venueStaleSeconds);
  if (demo.injected.length) d.log("demo_injected", { venues: demo.injected });

  const dec = decideBenchmark({ readings: demo.readings, nowS, period, halted: demo.halted, params: d.params,
    lastPosted: s.lastPosted, lastPostedPeriod: s.lastPostedPeriod, pendingJump: s.pendingJump });
  if (!dec.message) { d.log("halted"); return; }

  let seq: bigint;
  try { seq = await d.submitRate(dec.message); }
  catch (e) { d.log("hcs_failed_no_action", { error: String(e).slice(0, 200) }); return; } // rule 2
  s.pendingJump = dec.nextPendingJump;
  d.log("rate", { seq, period, status: dec.message.status, apr: dec.message.aprBenchmark });

  if (dec.post) {
    try {
      const tx = await d.postRate(dec.post, seq);
      s.lastPosted = wadToApr(dec.post.aprWad);
      s.lastPostedPeriod = dec.post.period;
      s.posted.push(dec.post.period);
      d.log("posted", { tx, period: dec.post.period, jump: dec.post.jump, hcsSeq: seq });
    } catch (e) { d.log("post_reverted", { reason: revertName(e), error: String(e).slice(0, 200) }); }
  }
  try { const settled = await d.settleDue(s.posted); if (settled.length) d.log("settled", { periods: settled }); }
  catch (e) { d.log("settle_failed", { error: String(e).slice(0, 200) }); }
}

/** Dry run: build and validate the exact HCS message (schema + 1024 bytes), log it, and send nothing. */
export function dryRunIo(log: Deps["log"]): Pick<Deps, "submitRate" | "postRate" | "settleDue"> {
  let seq = 0n;
  return {
    submitRate: async (body) => {
      const msg: RateMsg = { v: 1, ts: Date.now(), nonce: makeNonce(), ...body };
      const bytes = encodeMessage(msg).length; // throws exactly as submitMessage would
      log("dry_run_rate", { bytes, msg });
      return ++seq;
    },
    postRate: async (p, hcsSeq) => { log("dry_run_post", { ...p, fn: p.jump ? "postRateJump" : "postRate", hcsSeq }); return "dry-run"; },
    settleDue: async () => [],
  };
}

const MAX_NEWS_TTL_S = 3600; // NewsMsgSchema caps ttlS at 3600

function benchmarkParams(cfg: Config<"benchmark">): BenchmarkParams {
  return { venueStaleSeconds: cfg.VENUE_STALE_SECONDS, minVenues: cfg.MIN_VENUES, outlierMad: cfg.OUTLIER_MAD, madFloorApr: cfg.MAD_FLOOR_APR, maxJumpApr: cfg.MAX_JUMP_APR, jumpConfirmTolApr: cfg.JUMP_CONFIRM_TOL_APR };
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
  let s: LoopState = { lastPosted: null, lastPostedPeriod: null, pendingJump: null, posted: [] };
  let close = () => {};
  if (dryRun) {
    deps = { ...common, ...dryRunIo(defaultLog) };
  } else {
    const client = hederaClient(cfg.BENCHMARK_ID, cfg.BENCHMARK_KEY);
    close = () => client.close(); // the SDK keeps gRPC channels open (crux log, Task 0.4)
    const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, evmWallet(cfg.BENCHMARK_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID));

    // Resume from chain state, not memory.
    const events = await readContractEvents(cfg.MIRROR_URL, cfg.FUNDING_SWAP_ADDRESS, { fetchFn: mirrorFetch });
    const postedEvents = events.filter((e) => e.name === "RatePosted");
    const last = postedEvents.at(-1);
    s = {
      lastPosted: last ? wadToApr(last.args.aprWad as bigint) : null,
      lastPostedPeriod: last ? Number(last.args.period) : null,
      pendingJump: null,
      posted: postedEvents.map((e) => Number(e.args.period)),
    };
    deps = {
      ...common,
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
    };
  }
  const stop = () => { close(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  defaultLog("start", { venues: cfg.VENUES, period: cfg.PERIOD_SECONDS, demo: cfg.DEMO_MODE, dryRun, resumeFrom: s.lastPostedPeriod });
  for (;;) {
    try { await tick(deps, s); } catch (e) { defaultLog("tick_error", { error: String(e).slice(0, 200) }); }
    if (once) return stop();
    await new Promise((r) => setTimeout(r, cfg.RATE_POLL_SECONDS * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { defaultLog("fatal", { error: String(e).slice(0, 300) }); process.exit(1); });
}
