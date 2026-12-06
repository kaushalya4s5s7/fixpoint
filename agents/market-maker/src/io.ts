import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import {
  evmWallet, fundingSwap, GAS, periodSeries, quoteDomain, readContractEvents, readLatest, readTopic, tsToNanos,
  type Config, type ContractEvent, type HcsMessage, type NewsMsg, type RateMsg, type TopicEntry,
} from "@fixpoint/shared";
import type { MmState } from "./decide";
import type { PerceptionFacts } from "./perceive";
import { assembleHistory, isFresh, recentHeadlines } from "./state";

const ERC20 = ["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"];
const sec = (ts: string) => Number(tsToNanos(ts) / 1_000_000_000n);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const sameAddr = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** D22 seed: an array of APRs or { apr: [...] }. Missing file → [] (live history only). Anything else non-finite → throw at start. */
export function loadSeed(cfg: Config<"mm">): number[] {
  const p = path.isAbsolute(cfg.SEED_HISTORY_FILE) ? cfg.SEED_HISTORY_FILE : path.join(REPO_ROOT, cfg.SEED_HISTORY_FILE);
  if (!fs.existsSync(p)) return [];
  const raw = JSON.parse(fs.readFileSync(p, "utf8")) as unknown;
  const arr = Array.isArray(raw) ? raw : (raw as { apr?: unknown })?.apr;
  if (!Array.isArray(arr) || !arr.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error(`bad seed history in ${p}`);
  return arr as number[];
}

export function makeChain(cfg: Config<"mm">) {
  const wallet = evmWallet(cfg.MM_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID);
  const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, wallet);
  const token = new ethers.Contract(cfg.FUSD_EVM_ADDRESS, ERC20, wallet);
  return { wallet, swap, token, domain: quoteDomain(cfg.CHAIN_ID, cfg.FUNDING_SWAP_ADDRESS) };
}
export type Chain = ReturnType<typeof makeChain>;

/** M4: the contract fixes its MM at construction (D19). Quotes signed by any other key would all fail with WrongMm. */
export async function assertIsMm(chain: Chain): Promise<void> {
  const mm = String(await chain.swap.mm!());
  if (!sameAddr(mm, chain.wallet.address)) {
    throw new Error(`MM_KEY address ${chain.wallet.address} is not the contract's mm (${mm}); check MM_KEY and FUNDING_SWAP_ADDRESS`);
  }
}

/**
 * Keep MM margin at or above `targetUnits` by depositing from the MM's own fUSD (D18): deposits min(need, balance), so a short
 * wallet tops up what it can instead of reverting. Throws only on chain errors (main logs them and keeps running).
 */
const HTS_APPROVE_GAS = 1_000_000n;
const HTS_DEPOSIT_GAS = 1_500_000n;

export async function ensureMargin(chain: Chain, spender: string, targetUnits: bigint) {
  const margin: bigint = await chain.swap.margin!(chain.wallet.address);
  const need = margin >= targetUnits ? 0n : targetUnits - margin;
  if (need === 0n) return { margin, need, balance: null as bigint | null, deposited: 0n };
  const balance: bigint = await chain.token.balanceOf!(chain.wallet.address);
  const deposited = need < balance ? need : balance;
  if (deposited > 0n) {
    // HTS facade approve measured at ~771k gas on testnet (crux: GAS.small = 300k reverted INSUFFICIENT_GAS)
    await (await chain.token.approve!(spender, deposited, { gasLimit: HTS_APPROVE_GAS })).wait();
    await (await chain.swap.deposit!(deposited, { gasLimit: HTS_DEPOSIT_GAS })).wait();
  }
  return { margin, need, balance, deposited };
}

const isRate = (m: HcsMessage | null): m is RateMsg => m?.kind === "RATE";
const isHeadline = (m: HcsMessage | null): m is Extract<NewsMsg, { type: "HEADLINE" }> => m?.kind === "NEWS" && m.type === "HEADLINE";
const isUsable = (m: RateMsg) => (m.status === "OK" || m.status === "JUMP_CONFIRMED") && m.aprBenchmark !== null;

/** M2: keep only the entries from the newest `n` distinct RATE periods (plus undecodable entries inside that tail). */
export function trimToPeriods(entries: readonly TopicEntry[], n: number): TopicEntry[] {
  const periods = new Set<number>();
  for (let i = entries.length - 1; i >= 0; i--) {
    const m = entries[i]!.msg;
    if (!isRate(m)) continue;
    periods.add(m.period);
    if (periods.size > n) return entries.slice(i + 1);
  }
  return [...entries];
}

/**
 * I2: who paused, and since when, from the latest PausedSet event. Only a PausedSet(true) that is also the latest PausedSet counts;
 * anything else (no event, latest is an unpause) is unknown → { null, false }, which decideMm treats as "do not unpause".
 */
export function pauseOrigin(latestPausedSet: ContractEvent | null, mmAddress: string): { pausedSinceS: number | null; pausedByMm: boolean } {
  if (!latestPausedSet || latestPausedSet.args.paused !== true) return { pausedSinceS: null, pausedByMm: false };
  return { pausedSinceS: sec(latestPausedSet.timestamp), pausedByMm: sameAddr(latestPausedSet.args.by, mmAddress) };
}

/**
 * Builds the per-tick gather with its own caches:
 * - RATE topic tail: the first call reads the topic, later calls only messages after the last seen seq; trimmed to HISTORY_LOOKBACK periods (M2).
 * - Contract logs: the first call reads the full log once, later calls only logs after the last seen timestamp (M1); only the latest PausedSet is kept.
 */
export function makeGatherer(cfg: Config<"mm">, chain: Chain, seed: number[], fetchFn: typeof fetch = fetch) {
  let rateCache: TopicEntry[] = [];
  let rateSeq: bigint | undefined;
  let logCursor: string | undefined;
  let latestPausedSet: ContractEvent | null = null;

  return async function gather(nowS: number): Promise<{ state: Omit<MmState, "nonceBase">; facts: PerceptionFacts }> {
    const fresh = await readTopic(cfg.MIRROR_URL, cfg.TOPIC_RATE, { ...(rateSeq === undefined ? {} : { afterSeq: rateSeq }), fetchFn });
    if (fresh.length) rateSeq = fresh.at(-1)!.seq;
    rateCache = trimToPeriods([...rateCache, ...fresh], cfg.HISTORY_LOOKBACK);
    const rates = rateCache.flatMap((e) => (isRate(e.msg) ? [{ msg: e.msg, consensusTs: e.consensusTs }] : []));
    const latest = rates.at(-1);
    // Freshness counts only a usable rate (OK / JUMP_CONFIRMED): a run of DEGRADED messages must not keep the MM quoting.
    const latestUsable = rates.filter((r) => isUsable(r.msg)).at(-1);

    const [chainFresh, lastPeriod, inv, np, caps, paused] = await Promise.all([
      chain.swap.isFresh!() as Promise<boolean>, chain.swap.lastPeriod!() as Promise<bigint>, chain.swap.mmInventory!() as Promise<bigint>,
      chain.swap.mmNotionalPeriods!() as Promise<bigint>, chain.swap.getCaps!() as Promise<{ maxInventoryNotional: bigint; maxDv01: bigint }>,
      chain.swap.paused!() as Promise<boolean>,
    ]);

    const events = await readContractEvents(cfg.MIRROR_URL, cfg.FUNDING_SWAP_ADDRESS, { ...(logCursor ? { afterTimestamp: logCursor } : {}), fetchFn });
    if (events.length) logCursor = events.at(-1)!.timestamp;
    latestPausedSet = events.filter((e) => e.name === "PausedSet").at(-1) ?? latestPausedSet;
    const origin = paused ? pauseOrigin(latestPausedSet, chain.wallet.address) : { pausedSinceS: null, pausedByMm: false };

    const news = await readLatest(cfg.MIRROR_URL, cfg.TOPIC_NEWS, 20, fetchFn);
    const headlines = recentHeadlines(news.flatMap((e) => (isHeadline(e.msg) ? [{ atS: sec(e.consensusTs), text: e.msg.headline }] : [])), nowS, 1800, 5);
    const history = assembleHistory(seed, periodSeries(rates));
    const state: Omit<MmState, "nonceBase"> = {
      history, nowS, lastPeriod: Number(lastPeriod),
      fresh: isFresh({ chainFresh, latestRateAtS: latestUsable ? sec(latestUsable.consensusTs) : null, nowS, maxDataAgeS: cfg.MAX_DATA_AGE_S }),
      inventoryUnits: inv, notionalPeriodsUnits: np, maxInventoryUnits: caps.maxInventoryNotional, maxDv01Units: caps.maxDv01,
      chainPaused: paused, ...origin, minPauseSeconds: cfg.MIN_PAUSE_SECONDS,
      nPeriods: cfg.N_PERIODS, quoteTtlS: cfg.QUOTE_TTL_SECONDS, mmAddress: chain.wallet.address, model: cfg.LLM_MODEL,
      params: { gamma: cfg.AS_GAMMA, k: cfg.AS_K, minHalfSpread: cfg.MIN_HALF_SPREAD_APR, baseSize: cfg.BASE_QUOTE_SIZE, invBuffer: cfg.INV_BUFFER, periodSeconds: cfg.PERIOD_SECONDS, lookback: cfg.HISTORY_LOOKBACK },
    };
    const facts: PerceptionFacts = {
      recentRates: history.slice(-24), status: latest?.msg.status ?? "DEGRADED",
      q: Number(inv) / Math.max(1, Number(caps.maxInventoryNotional)),
      venues: latest?.msg.venues.map((v) => ({ id: v.id, apr: v.apr, outlier: v.outlier, stale: v.stale })) ?? [],
      headlines,
    };
    return { state, facts };
  };
}
