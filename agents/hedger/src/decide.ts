import { applyHedgerPerception, chooseHedgeRatio, InsufficientHistoryError, simulateFloatingSums, type HedgeRatioResult, type HedgerPerceptionRaw } from "@fixpoint/quant";
import { fusdToUnits, sha256Hex, unitsToFusd, wadToApr, type DecisionMsg } from "@fixpoint/shared";
import type { BestQuote } from "./quotes";

/** FundingSwap.MIN_NOTIONAL (100 fUSD): smaller opens revert ExceedsQuoteSize. */
export const MIN_NOTIONAL_FUSD = 100;
/** FundingSwap.MAX_LIVE_PER_TAKER: a 9th live swap reverts TooManySwaps. */
export const MAX_LIVE_PER_TAKER = 8;

export interface HedgeState {
  history: number[];
  period: number;
  fresh: boolean;
  mmPaused: boolean;       // contract paused(): open reverts MmPaused
  best: BestQuote | null;
  carryNotional: number;   // fUSD
  alreadyHedged: number;   // fUSD of live RECEIVER swaps held by the hedger
  liveSwaps: number;       // live swaps where the hedger is a party (contract caps this per taker)
  cvarLimitBase: number;   // largest tolerated tail loss, APR (D21)
  paths: number; seed: number; block: number; lookback: number;
  minTrade: number; largeThreshold: number; // fUSD, the contract's caps.largeNotional (one source of truth, D13)
  largeAllowance: number;  // fUSD, contract largeAllowance(hedger)
  model: string;
  hedgerAddress: string;
}
export type DecisionBody = Omit<DecisionMsg, "v" | "ts" | "nonce">;
export type HedgeAction =
  | { type: "open"; best: BestQuote; notionalUnits: bigint }
  | { type: "schedule"; notionalUnits: bigint };
export interface HedgeDecision { decision: DecisionBody; action: HedgeAction | null }

const r9 = (x: number) => Math.round(x * 1e9) / 1e9;

export function decideHedge(s: HedgeState, raw: HedgerPerceptionRaw | null): HedgeDecision {
  const p = applyHedgerPerception(s.cvarLimitBase, raw);
  const llm = { model: s.model.slice(0, 40), regime: p.regime, fallback: p.fallback,
    proposed: { cvarLimit: raw && Number.isFinite(raw.cvarLimit) ? raw.cvarLimit : null }, applied: { cvarLimit: p.cvarLimit }, reason: p.reason.slice(0, 240) };
  const inputsHash = sha256Hex({ h: sha256Hex(s.history), q: s.best?.quoteSeq ?? null, hedged: s.alreadyHedged, live: s.liveSwaps, period: s.period, raw });
  const body = (decision: DecisionBody["decision"], quant: DecisionBody["quant"], checks: DecisionBody["policy"]["checks"], action: DecisionBody["action"]): DecisionBody =>
    ({ kind: "DECISION", agent: "hedger", decision, inputsHash, quant, llm, policy: { ok: checks.every((c) => c.ok), checks }, action });
  const skip = (why: string, quant: DecisionBody["quant"] = {}): HedgeDecision => ({ decision: body("SKIP", quant, [{ name: why, ok: false }], { reason: why }), action: null });

  if (!s.fresh) return skip("stale-rate");
  if (s.mmPaused) return skip("mm-paused");
  if (!s.best) return skip("no-quote");
  const K = wadToApr(s.best.quote.fixedAprWad);
  const n = Number(s.best.quote.tenorPeriods);
  let h: HedgeRatioResult;
  try {
    const sums = simulateFloatingSums({ history: s.history, n, paths: s.paths, seed: (s.seed ^ s.period) >>> 0, block: s.block, lookback: s.lookback });
    h = chooseHedgeRatio({ sums, K, n, cvarLimit: p.cvarLimit });
  } catch (e) {
    // InsufficientHistoryError (< 3 points); any other quant throw (non-finite history/fit, too few residuals,
    // empty or non-finite sums) is a generic Error. Fail closed either way: never a full hedge on garbage.
    return skip(e instanceof InsufficientHistoryError ? "short-history" : "sim-failed");
  }
  const row = h.table.find((r) => r.ratio === h.ratio)!;
  const target = h.ratio * s.carryNotional;
  const delta = target - s.alreadyHedged;
  const quoteMax = unitsToFusd(s.best.quote.maxNotional);
  const notional = Math.min(delta, quoteMax);
  const whole = Math.floor(Math.max(0, notional)); // what approveLarge grants and open sends, in whole fUSD
  const quant: DecisionBody["quant"] = { K: r9(K), ratio: h.ratio, feasible: h.feasible, mean: r9(row.mean), cvar: r9(row.cvar), cvarLimit: r9(p.cvarLimit),
    target: Math.round(target), hedged: Math.round(s.alreadyHedged), notional: whole, quoteSeq: Number(s.best.quoteSeq) };
  if (delta < s.minTrade) return skip("at-target", quant);
  if (whole < MIN_NOTIONAL_FUSD) return skip("below-min-notional", quant); // the contract would revert ExceedsQuoteSize
  if (s.liveSwaps >= MAX_LIVE_PER_TAKER) return skip("too-many-swaps", quant); // the contract would revert TooManySwaps

  let units = fusdToUnits(whole);
  const checks: DecisionBody["policy"]["checks"] = [{ name: "min-trade", ok: true }, { name: "quote-size", ok: whole <= quoteMax }];
  // Compare in base units, as FundingSwap.open does: notional > largeNotional needs largeAllowance >= notional.
  const thresholdUnits = fusdToUnits(s.largeThreshold);
  const allowanceUnits = fusdToUnits(s.largeAllowance);
  if (units > thresholdUnits && allowanceUnits < units) {
    if (allowanceUnits > thresholdUnits) {
      // A co-sign exists but for less than today's trade (the target moved). Use what was approved instead of
      // scheduling again, which would stall: open min(trade, allowance), whole fUSD.
      units = fusdToUnits(Math.floor(unitsToFusd(allowanceUnits)));
      checks.push({ name: "human-cosign", ok: true, detail: "partial: capped at approved allowance" });
    } else {
      return { decision: body("SCHEDULE", quant, [...checks, { name: "human-cosign", ok: false, detail: "awaiting approver" }], { notional: whole, taker: s.hedgerAddress }),
        action: { type: "schedule", notionalUnits: units } };
    }
  }
  const notionalFusd = Math.round(unitsToFusd(units));
  return { decision: body("HEDGE", { ...quant, notional: notionalFusd }, checks, { notional: notionalFusd, nonce: s.best.quote.nonce.toString(), quoteSeq: Number(s.best.quoteSeq) }),
    action: { type: "open", best: s.best, notionalUnits: units } };
}
