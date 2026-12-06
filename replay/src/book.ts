export interface Swap { side: 0 | 1; notional: number; K: number; start: number; tenor: number; taker?: number } // side = what the TAKER got
const YEAR = 31_536_000;
/** Hardened FundingSwap limits (post-plan): MIN_NOTIONAL 100 fUSD per open, 8 live swaps per taker. */
export const MIN_NOTIONAL = 100;
export const MAX_LIVE_PER_TAKER = 8;

/** One MM's view of FundingSwap: settlement cash, inventory, DV01 caps. MM is payer when the taker took RECEIVER (0). */
export class Book {
  private swaps: Swap[] = [];
  cash = 0;
  fills = 0;
  volume = 0;

  live(): readonly Swap[] { return this.swaps; }
  /** Contract mmInventory: MM net payer notional. */
  inventory(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? w.notional : -w.notional), 0); }
  /** Contract mmNotionalPeriods: signed Σ notional × tenor. */
  notionalPeriods(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? 1 : -1) * w.notional * w.tenor, 0); }

  /** `taker` (an id) enables the per-taker live-swap limit; omit it to skip that check. */
  canOpen(side: 0 | 1, notional: number, tenor: number, caps: { maxInventory: number; maxDv01: number }, periodSeconds: number, taker?: number): boolean {
    if (notional < MIN_NOTIONAL) return false;
    if (taker !== undefined && this.swaps.filter((w) => w.taker === taker).length >= MAX_LIVE_PER_TAKER) return false;
    const sgn = side === 0 ? 1 : -1;
    const inv = this.inventory() + sgn * notional;
    const np = this.notionalPeriods() + sgn * notional * tenor;
    return Math.abs(inv) <= caps.maxInventory && (Math.abs(np) * periodSeconds) / YEAR / 1e4 <= caps.maxDv01;
  }
  open(s: Swap): void { this.swaps.push(s); this.fills++; this.volume += s.notional; }

  /** Pay period i at rate F (null = no posted rate: nothing paid), then drop swaps whose last period is i. */
  settle(i: number, F: number | null, dt: number): void {
    for (const w of this.swaps) {
      if (F === null || i < w.start || i >= w.start + w.tenor) continue;
      const receiverPnl = w.notional * (w.K - F) * dt;
      this.cash += w.side === 0 ? -receiverPnl : receiverPnl;
    }
    this.swaps = this.swaps.filter((w) => i < w.start + w.tenor - 1);
  }
}
