import type { QuoteSide } from "@fixpoint/quant";
import type { TakerParams } from "./types";

export interface Draw { informed: boolean; trade: boolean; side: 0 | 1 }

/** Always consumes exactly 3 draws per taker, so the stream stays aligned whatever the quotes are. */
export function drawTakers(rng: () => number, p: TakerParams): Draw[] {
  return Array.from({ length: p.perPeriod }, () => {
    const a = rng(), b = rng(), c = rng();
    return { informed: a < p.pInformed, trade: b < p.pNoiseTrade, side: c < 0.5 ? 0 : 1 };
  });
}

/**
 * Informed: knows the swap's realized floating legs and takes the side with positive edge (spec §5.7, "knows the next move").
 * Noise: trades its drawn side with probability pNoiseTrade.
 */
export function takerChoice(d: Draw, q: { receiver: QuoteSide | null; payer: QuoteSide | null }, future: readonly (number | null)[]): 0 | 1 | null {
  if (!d.informed) {
    if (!d.trade) return null;
    return (d.side === 0 ? q.receiver : q.payer) ? d.side : null;
  }
  const paid = future.filter((f): f is number => f !== null);
  if (q.payer && paid.reduce((s, f) => s + (f - q.payer!.fixedApr), 0) > 0) return 1;
  if (q.receiver && paid.reduce((s, f) => s + (q.receiver!.fixedApr - f), 0) > 0) return 0;
  return null;
}
