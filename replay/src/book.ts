import { aprToWad, fusdToUnits, periodPaymentUnits, unitsToFusd } from "@fixpoint/shared";

export interface Swap { side: 0 | 1; notional: number; K: number; start: number; tenor: number; taker?: number } // side = what the TAKER got
const YEAR = 31_536_000;
/** Hardened FundingSwap limits (post-plan, D27): MIN_NOTIONAL 100 fUSD per open, 32 live swaps in all, 8 per taker. */
export const MIN_NOTIONAL = 100;
export const MAX_LIVE = 32;
export const MAX_LIVE_PER_TAKER = 8;

/** One MM's view of FundingSwap: settlement cash, inventory, DV01 caps. MM is payer when the taker took RECEIVER (0). */
export class Book {
  private swaps: Swap[] = [];
  /** Settlement cash in fUSD base units (6 dp), exactly as the contract moves it. */
  private cashUnits = 0n;
  fills = 0;
  volume = 0;

  /** Settlement cash, whole fUSD. */
  get cash(): number { return unitsToFusd(this.cashUnits); }
  live(): readonly Swap[] { return this.swaps; }
  /** Contract mmInventory: MM net payer notional. */
  inventory(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? w.notional : -w.notional), 0); }
  /** Contract mmNotionalPeriods: signed Σ notional × tenor. */
  notionalPeriods(): number { return this.swaps.reduce((s, w) => s + (w.side === 0 ? 1 : -1) * w.notional * w.tenor, 0); }

  /** `taker` (an id) enables the per-taker live-swap limit; omit it to skip that check. */
  canOpen(side: 0 | 1, notional: number, tenor: number, caps: { maxInventory: number; maxDv01: number }, periodSeconds: number, taker?: number): boolean {
    if (notional < MIN_NOTIONAL) return false;
    if (this.swaps.length >= MAX_LIVE) return false; // one Book = one FundingSwap with one MM, so MAX_LIVE is the whole book
    if (taker !== undefined && this.swaps.filter((w) => w.taker === taker).length >= MAX_LIVE_PER_TAKER) return false;
    const sgn = side === 0 ? 1 : -1;
    const inv0 = this.inventory(), np0 = this.notionalPeriods();
    const inv = inv0 + sgn * notional;
    const np = np0 + sgn * notional * tenor;
    const dv = (x: number) => (Math.abs(x) * periodSeconds) / YEAR / 1e4;
    // Contract _applyMmRisk: a fill that strictly reduces |inventory| (resp. |DV01|) passes even above the cap (D29 M5).
    if (Math.abs(inv) > caps.maxInventory && Math.abs(inv) >= Math.abs(inv0)) return false;
    if (dv(np) > caps.maxDv01 && Math.abs(np) >= Math.abs(np0)) return false;
    return true;
  }
  open(s: Swap): void { this.swaps.push(s); this.fills++; this.volume += s.notional; }

  /**
   * Pay period i at rate F (null = no posted rate: nothing paid), then drop swaps whose last period is i. Each payment is the
   * contract's own formula, shared `periodPaymentUnits` (fUSD units, WAD rates rounded to 1e-9 APR like a quote, truncation toward
   * zero), so both MMs' PnL is the integer cash FundingSwap.settle would move.
   */
  settle(i: number, F: number | null, periodSeconds: number): void {
    const floatWad = F === null ? null : aprToWad(F);
    for (const w of this.swaps) {
      if (floatWad === null || i < w.start || i >= w.start + w.tenor) continue;
      const receiverPnl = periodPaymentUnits(fusdToUnits(w.notional), aprToWad(w.K), floatWad, periodSeconds);
      this.cashUnits += w.side === 0 ? -receiverPnl : receiverPnl;
    }
    this.swaps = this.swaps.filter((w) => i < w.start + w.tenor - 1);
  }
}
