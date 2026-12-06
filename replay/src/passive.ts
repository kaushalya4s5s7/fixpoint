import { swapTheo, type QuoteSide } from "@fixpoint/quant";

const YEAR = 31_536_000;
export interface PassiveParams {
  nPeriods: number; lookback: number; halfSpread: number; size: number;
  inventory: number; inventoryPeriods: number; caps: { maxInventory: number; maxDv01: number }; periodSeconds: number;
}

/** The Voltz-style LP: theo ± fixed spread, no inventory skew, no LLM, no pause. Same caps as the contract. */
export function passiveQuotes(history: readonly number[], p: PassiveParams): { theo: number; receiver: QuoteSide | null; payer: QuoteSide | null } {
  const theo = swapTheo(history.slice(-p.lookback), p.nPeriods, p.lookback);
  const dv = (np: number) => (Math.abs(np) * p.periodSeconds) / YEAR / 1e4;
  const ok = (sgn: number) => Math.abs(p.inventory + sgn * p.size) <= p.caps.maxInventory && dv(p.inventoryPeriods + sgn * p.size * p.nPeriods) <= p.caps.maxDv01;
  return {
    theo,
    receiver: ok(1) ? { fixedApr: theo - p.halfSpread, maxNotional: p.size } : null,
    payer: ok(-1) ? { fixedApr: theo + p.halfSpread, maxNotional: p.size } : null,
  };
}
