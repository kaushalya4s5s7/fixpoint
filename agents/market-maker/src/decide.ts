import { applyPerception, buildQuotes, InsufficientHistoryError, type MmPerceptionRaw, type QuoteBook, type QuoteParams } from "@fixpoint/quant";
import { aprToWad, fusdToUnits, sha256Hex, unitsToFusd, type DecisionMsg, type Quote } from "@fixpoint/shared";

/** Contract minimum notional (FundingSwap MIN_NOTIONAL = 100e6, i.e. 100 fUSD): a smaller side could never be filled. */
export const MIN_NOTIONAL_UNITS = 100_000_000n;

/** Everything decideMm reads. Pure data: the live shell (io.ts) and the W6 replay both build it. */
export interface MmState {
  /** Rate history, APR decimals, oldest first: D22 seed + live posted-period series. */
  history: number[];
  /** Decision time, unix seconds (no clock inside decideMm). */
  nowS: number;
  /** Last period posted on-chain (FundingSwap.lastPeriod); quotes start at lastPeriod + 1. */
  lastPeriod: number;
  /** Contract isFresh() AND the latest usable RATE is within MAX_DATA_AGE_S. False → SKIP "stale-rate". */
  fresh: boolean;
  /** FundingSwap.mmInventory, fUSD base units (6 dp); > 0 = MM net payer. */
  inventoryUnits: bigint;
  /** FundingSwap.mmNotionalPeriods, signed Σ notional × tenor, fUSD base units. */
  notionalPeriodsUnits: bigint;
  /** caps.maxInventoryNotional, fUSD base units. */
  maxInventoryUnits: bigint;
  /** caps.maxDv01, fUSD base units per bp. */
  maxDv01Units: bigint;
  /** FundingSwap.paused(). */
  chainPaused: boolean;
  /**
   * Consensus time (unix s) of the latest PausedSet(paused=true) event, if it is also the latest PausedSet event.
   * null = unknown (no such event seen, e.g. mirror lag) or not paused. While chainPaused, null → SKIP "pause-origin-unknown".
   */
  pausedSinceS: number | null;
  /** True only if that latest PausedSet(true) event's `by` is the MM address. False (or unknown) → never unpause ("owner-paused"). */
  pausedByMm: boolean;
  /** MIN_PAUSE_SECONDS: an MM pause is kept at least this long. */
  minPauseSeconds: number;
  /** Swap tenor in periods (N_PERIODS). */
  nPeriods: number;
  /** Quote lifetime, seconds (QUOTE_TTL_SECONDS). */
  quoteTtlS: number;
  /** MM EVM address (quote.mm, and the signer). */
  mmAddress: string;
  /** First quote nonce of this tick; sides use nonceBase, nonceBase + 1. Must be unique per tick. */
  nonceBase: bigint;
  /** LLM model id, recorded in DECISION.llm.model. */
  model: string;
  /** Quote-builder knobs (A–S gamma/k, min half spread, base size, inventory buffer, period length, lookback). */
  params: QuoteParams;
}
export type DecisionBody = Omit<DecisionMsg, "v" | "ts" | "nonce">;
export interface MmDecision { decision: DecisionBody; quotes: Quote[]; pauseAction: "pause" | "unpause" | null }

const r9 = (x: number) => Math.round(x * 1e9) / 1e9;
/** Proposed LLM numbers for the record: non-finite → null; rounded to 1e-9 (when that stays finite) so the DECISION size is bounded. */
const finOrNull = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? (Number.isFinite(r9(x)) ? r9(x) : x) : null);

/**
 * Pure MM decision (spec §5.5). Never throws for bad market data: stale → SKIP, short history → SKIP,
 * any other quant error → SKIP "quote-error". A SKIP still yields a DECISION for the audit trail, with no quotes and no tx.
 */
export function decideMm(s: MmState, raw: MmPerceptionRaw | null): MmDecision {
  const perception = applyPerception(raw);
  const inputsHash = sha256Hex({
    h: sha256Hex(s.history), inv: s.inventoryUnits, np: s.notionalPeriodsUnits, caps: [s.maxInventoryUnits, s.maxDv01Units],
    p: s.lastPeriod, t: s.nowS, fresh: s.fresh, paused: [s.chainPaused, s.pausedSinceS, s.pausedByMm], params: s.params, raw,
  });
  const proposed: Record<string, number | boolean | null> = raw
    ? { spreadMultiplier: finOrNull(raw.spreadMultiplier), sizeMultiplier: finOrNull(raw.sizeMultiplier), pause: typeof raw.pause === "boolean" ? raw.pause : null }
    : {};
  const llm = {
    model: s.model.slice(0, 40), regime: perception.regime, fallback: perception.fallback,
    proposed,
    applied: { spreadMultiplier: perception.spreadMultiplier, sizeMultiplier: perception.sizeMultiplier, pause: perception.pause },
    // 160, not the schema's 240: a worst-case QUOTE DECISION (both clamps, long numbers) with 240 chars is ~1090 bytes. fitDecision
    // would trim it anyway; capping here keeps decideMm's output (also used by the W6 replay) identical to what goes on HCS.
    reason: perception.reason.slice(0, 160),
  };
  const body = (decision: DecisionBody["decision"], quant: DecisionBody["quant"], checks: DecisionBody["policy"]["checks"], action: DecisionBody["action"]): DecisionBody =>
    ({ kind: "DECISION", agent: "market-maker", decision, inputsHash, quant, llm, policy: { ok: checks.every((c) => c.ok), checks }, action });
  const skip = (why: string, quant: DecisionBody["quant"] = {}): MmDecision =>
    ({ decision: body("SKIP", quant, [{ name: why.slice(0, 24), ok: false }], { reason: why }), quotes: [], pauseAction: null });

  // Stale before pause on purpose (rule 3): with stale inputs we take no action at all, not even a pause/unpause tx. The contract
  // already refuses every open while its rate is stale, so skipping a pause here never leaves the MM exposed.
  if (!s.fresh) return skip("stale-rate");

  let book: QuoteBook;
  try {
    book = buildQuotes({
      history: s.history, nPeriods: s.nPeriods, inventory: unitsToFusd(s.inventoryUnits), inventoryPeriods: unitsToFusd(s.notionalPeriodsUnits),
      caps: { maxInventory: unitsToFusd(s.maxInventoryUnits), maxDv01: unitsToFusd(s.maxDv01Units) }, params: s.params, perception,
    });
  } catch (e) {
    if (e instanceof InsufficientHistoryError) return skip("short-history");
    return skip("quote-error"); // non-finite history/params: fail closed, but still write the DECISION
  }
  const quant: DecisionBody["quant"] = {
    theo: r9(book.theo), sigma: r9(book.sigma), q: r9(book.q), reservation: r9(book.reservation), halfSpread: r9(book.halfSpread),
    bid: book.receiver ? r9(book.receiver.fixedApr) : null, ask: book.payer ? r9(book.payer.fixedApr) : null,
    clamped: perception.clamps.map((c) => c.field).join(",") || null,
  };
  const checks = book.checks.map((c) => ({ name: c.name, ok: c.ok, ...(c.detail !== undefined ? { detail: c.detail.slice(0, 80) } : {}) }));

  const start = BigInt(s.lastPeriod + 1);
  const expiry = BigInt(s.nowS + s.quoteTtlS);
  const quotes: Quote[] = [];
  try {
    for (const [side, q] of [[0, book.receiver], [1, book.payer]] as const) {
      if (!q) continue;
      const maxNotional = fusdToUnits(q.maxNotional);
      if (maxNotional < MIN_NOTIONAL_UNITS) continue; // the contract rejects any open below MIN_NOTIONAL: an unfillable quote is no quote
      quotes.push({ mm: s.mmAddress, side, fixedAprWad: aprToWad(r9(q.fixedApr)), maxNotional,
        tenorPeriods: BigInt(s.nPeriods), startPeriod: start, expiry, nonce: s.nonceBase + BigInt(quotes.length) });
    }
  } catch {
    return skip("quote-error", quant);
  }

  if (s.chainPaused) {
    // Never lift a pause whose origin is unknown or that someone else (owner / human) set.
    if (s.pausedSinceS === null) return skip("pause-origin-unknown", quant);
    if (!s.pausedByMm) return skip("owner-paused", quant);
    if (perception.pause) return skip("still-paused", quant);
    if (s.nowS - s.pausedSinceS < s.minPauseSeconds) return skip("min-pause", quant);
    // Spec §5.5 step 6: unpause only once the quant core allows it, i.e. it would publish at least one fillable side.
    if (quotes.length === 0) return skip("quant-blocks-unpause", quant);
    return { decision: body("UNPAUSE", quant, [...checks, { name: "unpause", ok: true }], { paused: false }), quotes: [], pauseAction: "unpause" };
  }
  if (perception.pause) {
    return { decision: body("PAUSE", quant, [{ name: "pause", ok: true }], { paused: true }), quotes: [], pauseAction: "pause" };
  }
  if (quotes.length === 0) return skip("no-quotable-side", quant);
  return {
    decision: body("QUOTE", quant, checks, { quotes: quotes.length, size: unitsToFusd(quotes[0]!.maxNotional), startPeriod: Number(start), expiry: Number(expiry) }),
    quotes, pauseAction: null,
  };
}
