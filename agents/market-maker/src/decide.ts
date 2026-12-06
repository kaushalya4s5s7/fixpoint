import { applyPerception, buildQuotes, InsufficientHistoryError, type MmPerceptionRaw, type QuoteBook, type QuoteParams } from "@fixpoint/quant";
import { aprToWad, fusdToUnits, sha256Hex, unitsToFusd, type DecisionMsg, type Quote } from "@fixpoint/shared";

export interface MmState {
  history: number[];
  nowS: number;
  lastPeriod: number;           // last posted period on-chain
  fresh: boolean;
  inventoryUnits: bigint;       // contract mmInventory
  notionalPeriodsUnits: bigint; // contract mmNotionalPeriods
  maxInventoryUnits: bigint;
  maxDv01Units: bigint;
  chainPaused: boolean;
  pausedSinceS: number | null;
  minPauseSeconds: number;
  nPeriods: number;
  quoteTtlS: number;
  mmAddress: string;
  nonceBase: bigint;
  model: string;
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
    p: s.lastPeriod, t: s.nowS, fresh: s.fresh, paused: [s.chainPaused, s.pausedSinceS], params: s.params, raw,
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

  if (perception.pause) {
    if (s.chainPaused) return skip("still-paused", quant);
    return { decision: body("PAUSE", quant, [{ name: "pause", ok: true }], { paused: true }), quotes: [], pauseAction: "pause" };
  }
  if (s.chainPaused) {
    if (s.pausedSinceS !== null && s.nowS - s.pausedSinceS < s.minPauseSeconds) return skip("min-pause", quant);
    // Spec §5.5 step 6: unpause only once the quant core allows it, i.e. it would quote at least one side.
    if (!book.receiver && !book.payer) return skip("quant-blocks-unpause", quant);
    return { decision: body("UNPAUSE", quant, [...checks, { name: "unpause", ok: true }], { paused: false }), quotes: [], pauseAction: "unpause" };
  }

  const start = BigInt(s.lastPeriod + 1);
  const expiry = BigInt(s.nowS + s.quoteTtlS);
  const quotes: Quote[] = [];
  try {
    for (const [side, q] of [[0, book.receiver], [1, book.payer]] as const) {
      if (!q) continue;
      const maxNotional = fusdToUnits(q.maxNotional);
      if (maxNotional <= 0n) continue; // a size that rounds to 0 units is no quote
      quotes.push({ mm: s.mmAddress, side, fixedAprWad: aprToWad(r9(q.fixedApr)), maxNotional,
        tenorPeriods: BigInt(s.nPeriods), startPeriod: start, expiry, nonce: s.nonceBase + BigInt(quotes.length) });
    }
  } catch {
    return skip("quote-error", quant);
  }
  if (quotes.length === 0) return skip("no-quotable-side", quant);
  return {
    decision: body("QUOTE", quant, checks, { quotes: quotes.length, size: unitsToFusd(quotes[0]!.maxNotional), startPeriod: Number(start), expiry: Number(expiry) }),
    quotes, pauseAction: null,
  };
}
