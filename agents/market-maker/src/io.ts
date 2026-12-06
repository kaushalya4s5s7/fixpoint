import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import {
  evmWallet, fundingSwap, GAS, periodSeries, quoteDomain, readContractEvents, readLatest, readTopic, tsToNanos,
  type Config, type HcsMessage, type NewsMsg, type RateMsg, type TopicEntry,
} from "@fixpoint/shared";
import type { MmState } from "./decide";
import type { PerceptionFacts } from "./perceive";
import { assembleHistory, isFresh, recentHeadlines } from "./state";

const ERC20 = ["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"];
const sec = (ts: string) => Number(tsToNanos(ts) / 1_000_000_000n);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** D22 seed: an array of APRs or { apr: [...] }. Missing file → [] (live history only). Non-finite entries → throw at start. */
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
  return { wallet, swap, domain: quoteDomain(cfg.CHAIN_ID, cfg.FUNDING_SWAP_ADDRESS) };
}
export type Chain = ReturnType<typeof makeChain>;

/** Keep MM margin at or above `target` fUSD by depositing from the MM's own balance (D18). */
export async function ensureMargin(cfg: Config<"mm">, chain: Chain, targetUnits: bigint): Promise<bigint | null> {
  const m: bigint = await chain.swap.margin!(chain.wallet.address);
  if (m >= targetUnits) return null;
  const need = targetUnits - m;
  const token = new ethers.Contract(cfg.FUSD_EVM_ADDRESS, ERC20, chain.wallet);
  await (await token.approve!(cfg.FUNDING_SWAP_ADDRESS, need, { gasLimit: GAS.small })).wait();
  await (await chain.swap.deposit!(need, { gasLimit: GAS.small * 3n })).wait();
  return need;
}

const isRate = (m: HcsMessage | null): m is RateMsg => m?.kind === "RATE";
const isHeadline = (m: HcsMessage | null): m is Extract<NewsMsg, { type: "HEADLINE" }> => m?.kind === "NEWS" && m.type === "HEADLINE";

/** RATE topic tail kept in memory: the first call reads the topic once, later calls fetch only new messages (afterSeq). */
const rateCache: TopicEntry[] = [];
async function rateTail(cfg: Config<"mm">): Promise<TopicEntry[]> {
  const after = rateCache.at(-1)?.seq;
  rateCache.push(...(await readTopic(cfg.MIRROR_URL, cfg.TOPIC_RATE, after === undefined ? {} : { afterSeq: after })));
  return rateCache;
}

export async function gather(cfg: Config<"mm">, chain: Chain, seed: number[], nowS: number): Promise<{ state: Omit<MmState, "nonceBase">; facts: PerceptionFacts }> {
  const rates = (await rateTail(cfg)).flatMap((e) => (isRate(e.msg) ? [{ msg: e.msg, consensusTs: e.consensusTs }] : []));
  const latest = rates.at(-1);
  // Freshness counts only a usable rate (OK / JUMP_CONFIRMED): a run of DEGRADED messages must not keep the MM quoting.
  const latestUsable = rates.filter((r) => (r.msg.status === "OK" || r.msg.status === "JUMP_CONFIRMED") && r.msg.aprBenchmark !== null).at(-1);
  const [chainFresh, lastPeriod, inv, np, caps, paused] = await Promise.all([
    chain.swap.isFresh!() as Promise<boolean>, chain.swap.lastPeriod!() as Promise<bigint>, chain.swap.mmInventory!() as Promise<bigint>,
    chain.swap.mmNotionalPeriods!() as Promise<bigint>, chain.swap.getCaps!() as Promise<{ maxInventoryNotional: bigint; maxDv01: bigint }>,
    chain.swap.paused!() as Promise<boolean>,
  ]);
  // Only recent events: a pause older than 6h is past MIN_PAUSE_SECONDS anyway (pausedSinceS null ⇒ unpause allowed).
  const pauses = (await readContractEvents(cfg.MIRROR_URL, cfg.FUNDING_SWAP_ADDRESS, { afterTimestamp: `${nowS - 6 * 3600}.0` }))
    .filter((e) => e.name === "PausedSet" && e.args.paused === true);
  const news = await readLatest(cfg.MIRROR_URL, cfg.TOPIC_NEWS, 20);
  const headlines = recentHeadlines(news.flatMap((e) => (isHeadline(e.msg) ? [{ atS: sec(e.consensusTs), text: e.msg.headline }] : [])), nowS, 1800, 5);
  const history = assembleHistory(seed, periodSeries(rates));
  const state: Omit<MmState, "nonceBase"> = {
    history, nowS, lastPeriod: Number(lastPeriod),
    fresh: isFresh({ chainFresh, latestRateAtS: latestUsable ? sec(latestUsable.consensusTs) : null, nowS, maxDataAgeS: cfg.MAX_DATA_AGE_S }),
    inventoryUnits: inv, notionalPeriodsUnits: np, maxInventoryUnits: caps.maxInventoryNotional, maxDv01Units: caps.maxDv01,
    chainPaused: paused, pausedSinceS: pauses.length ? sec(pauses.at(-1)!.timestamp) : null, minPauseSeconds: cfg.MIN_PAUSE_SECONDS,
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
}
