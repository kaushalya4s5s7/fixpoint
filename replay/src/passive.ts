import { applyPerception, buildQuotes, type QuoteParams, type QuoteSide } from "@fixpoint/quant";

const YEAR = 31_536_000;
export interface PassiveParams {
  nPeriods: number;
  /** The live quote defaults, the same object the agent quotes with. */
  params: QuoteParams;
  inventory: number; inventoryPeriods: number; caps: { maxInventory: number; maxDv01: number };
}
const CALM = applyPerception({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "passive LP: fixed rule" });
const NO_CAPS = { maxInventory: Number.MAX_VALUE, maxDv01: Number.MAX_VALUE };

/**
 * The passive LP (D30): theo ± the half-spread the agent would quote when calm and flat, i.e. quant `buildQuotes` at inventory 0
 * and multipliers 1 (same σ fit, same A–S term, same minHalfSpread floor). No inventory skew, no LLM, no pause. Size = base size.
 * Quoting-side caps: a side is dropped if a full fill would leave |inventory| or DV01 above the cap, with no buffer and no D29 M5
 * exception for a risk-reducing side. Fills still go through Book.canOpen (the contract's open, M5 included).
 */
export function passiveQuotes(history: readonly number[], p: PassiveParams): { theo: number | null; halfSpread: number | null; receiver: QuoteSide | null; payer: QuoteSide | null } {
  let theo: number, halfSpread: number;
  try {
    ({ theo, halfSpread } = buildQuotes({
      history: [...history], nPeriods: p.nPeriods, inventory: 0, inventoryPeriods: 0, caps: NO_CAPS, params: p.params, perception: CALM,
    }));
  } catch {
    // Short history (InsufficientHistoryError) or non-finite inputs: no quotes, like the agent's short-history / quote-error SKIP.
    return { theo: null, halfSpread: null, receiver: null, payer: null };
  }
  const size = p.params.baseSize;
  const dv = (np: number) => (Math.abs(np) * p.params.periodSeconds) / YEAR / 1e4;
  const ok = (sgn: number) => Math.abs(p.inventory + sgn * size) <= p.caps.maxInventory && dv(p.inventoryPeriods + sgn * size * p.nPeriods) <= p.caps.maxDv01;
  return {
    theo, halfSpread,
    receiver: ok(1) ? { fixedApr: theo - halfSpread, maxNotional: size } : null,
    payer: ok(-1) ? { fixedApr: theo + halfSpread, maxNotional: size } : null,
  };
}
