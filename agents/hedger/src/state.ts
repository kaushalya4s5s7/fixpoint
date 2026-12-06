import type { ethers } from "ethers";
import { periodSeries, tsToNanos, unitsToFusd, wadToApr, type Config, type RateMsg, type TopicEntry } from "@fixpoint/shared";
import type { HedgeState } from "./decide";
import { buildHedgerInput } from "./perceive";
import { bestReceiverQuote } from "./quotes";

export type HedgeConfig = Pick<Config<"hedger">, "MAX_DATA_AGE_S" | "CARRY_NOTIONAL" | "CVAR_LIMIT_APR" | "HEDGE_PATHS" | "HEDGE_SEED" | "HEDGE_BLOCK" | "HISTORY_LOOKBACK" | "MIN_TRADE" | "LLM_MODEL">;
export interface SwapView { receiver: string; payer: string; notional: bigint; live: boolean }
/** Everything gather reads from FundingSwap in one tick. */
export interface ChainReads {
  isFresh: boolean; lastPeriod: bigint; mm: string; paused: boolean;
  swaps: SwapView[];            // getSwap for every id in liveSwapIds()
  largeAllowance: bigint;       // units
  largeNotional: bigint;        // units, getCaps().largeNotional
  isNonceUsed: (nonce: bigint) => Promise<boolean>;
}

const isRate = (e: TopicEntry): e is TopicEntry & { msg: RateMsg } => e.msg?.kind === "RATE";
const usable = (m: RateMsg) => m.status === "OK" || m.status === "JUMP_CONFIRMED";

/**
 * Rule 3: fresh only if the NEWEST RATE is OK/JUMP_CONFIRMED and the newest such reading is within maxAgeS.
 * A newer DEGRADED or JUMP_PENDING message means the benchmark itself does not trust the rate right now.
 */
export function rateFreshness(entries: readonly TopicEntry[], nowS: number, maxAgeS: number): { fresh: boolean; latestAt: number } {
  const rates = entries.filter(isRate);
  const lastUsable = [...rates].reverse().find((e) => usable(e.msg));
  const latestAt = lastUsable ? Number(tsToNanos(lastUsable.consensusTs) / 1_000_000_000n) : 0;
  const newest = rates.at(-1);
  return { fresh: !!newest && usable(newest.msg) && nowS - latestAt <= maxAgeS, latestAt };
}

/** Keep RATE-topic entries of the last `lookback` periods (by the newest period seen); non-RATE entries are dropped. */
export function trimRates(entries: readonly TopicEntry[], lookback: number): TopicEntry[] {
  const rates = entries.filter(isRate);
  if (!rates.length) return [];
  const maxPeriod = Math.max(...rates.map((e) => e.msg.period));
  return rates.filter((e) => e.msg.period > maxPeriod - lookback);
}

export async function buildHedgeState(o: {
  rates: readonly TopicEntry[]; quotes: readonly TopicEntry[]; chain: ChainReads; cfg: HedgeConfig; seed: readonly number[];
  nowS: number; domain: ethers.TypedDataDomain; hedgerAddress: string;
}): Promise<{ state: HedgeState; input: string }> {
  const { chain, cfg } = o;
  const best = await bestReceiverQuote(o.quotes, { nowS: o.nowS, domain: o.domain, mm: chain.mm, lastPeriod: Number(chain.lastPeriod), minTtlS: 15, isNonceUsed: chain.isNonceUsed });
  const me = o.hedgerAddress.toLowerCase();
  let hedged = 0n;
  let liveSwaps = 0;
  for (const sw of chain.swaps) {
    if (!sw.live) continue;
    const r = sw.receiver.toLowerCase(), p = sw.payer.toLowerCase();
    if (r === me || p === me) liveSwaps += 1;
    if (r === me) hedged += sw.notional;
  }
  const rates = o.rates.filter(isRate);
  const history = [...o.seed, ...periodSeries(rates.map((e) => ({ msg: e.msg, consensusTs: e.consensusTs }))).map((r) => r.apr)];
  const { fresh } = rateFreshness(rates, o.nowS, cfg.MAX_DATA_AGE_S);
  const state: HedgeState = {
    history, period: Number(chain.lastPeriod), fresh: chain.isFresh && fresh, mmPaused: chain.paused, best,
    carryNotional: cfg.CARRY_NOTIONAL, alreadyHedged: unitsToFusd(hedged), liveSwaps, cvarLimitBase: cfg.CVAR_LIMIT_APR,
    paths: cfg.HEDGE_PATHS, seed: cfg.HEDGE_SEED, block: cfg.HEDGE_BLOCK, lookback: cfg.HISTORY_LOOKBACK,
    minTrade: cfg.MIN_TRADE, largeThreshold: unitsToFusd(chain.largeNotional), largeAllowance: unitsToFusd(chain.largeAllowance),
    model: cfg.LLM_MODEL, hedgerAddress: o.hedgerAddress,
  };
  return { state, input: buildHedgerInput({ recentRates: history.slice(-24), K: best ? wadToApr(best.quote.fixedAprWad) : null, cvarLimitBase: cfg.CVAR_LIMIT_APR, headlines: [] }) };
}
