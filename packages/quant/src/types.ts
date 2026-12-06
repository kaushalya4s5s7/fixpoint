/** Frozen by W0. Units: rates are APR decimals per period; sizes are whole fUSD. No I/O, no clock. */
export class InsufficientHistoryError extends Error {
  constructor(public readonly need: number, public readonly got: number) {
    super(`need >= ${need} points, got ${got}`);
    this.name = "InsufficientHistoryError";
  }
}

export interface OuFit { mu: number; b: number; sigma: number }
export interface OuFitFull extends OuFit { a: number; resid: number[] }

export interface SimParams { history: readonly number[]; n: number; paths: number; seed: number; block?: number; lookback?: number }

export interface HedgeRatioParams { sums: readonly number[]; K: number; n: number; cvarLimit: number; ratios?: readonly number[]; q?: number }
export interface HedgeRatioRow { ratio: number; mean: number; cvar: number; feasible: boolean }
export interface HedgeRatioResult { ratio: number; feasible: boolean; table: HedgeRatioRow[] }

export type Regime = "calm" | "stressed" | "panic";
export interface Clamp { field: string; proposed: number | boolean | null; applied: number | boolean }
export interface MmPerceptionRaw { regime: Regime; spreadMultiplier: number; sizeMultiplier: number; pause: boolean; reason: string }
export interface MmPerceptionApplied extends MmPerceptionRaw { fallback: boolean; clamps: Clamp[] }
export interface HedgerPerceptionRaw { regime: Regime; cvarLimit: number; reason: string }
export interface HedgerPerceptionApplied extends HedgerPerceptionRaw { fallback: boolean; clamps: Clamp[] }

export interface AsParams { theo: number; q: number; gamma: number; sigma: number; tau: number; k: number }
export interface AsResult { reservation: number; halfSpread: number }

export interface QuoteParams { gamma: number; k: number; minHalfSpread: number; baseSize: number; invBuffer: number; periodSeconds: number; lookback: number }
export interface MmCaps { maxInventory: number; maxDv01: number } // whole fUSD; DV01 in fUSD per bp
export interface QuoteInput {
  history: readonly number[];
  nPeriods: number;
  inventory: number;        // MM net payer notional, whole fUSD (contract mmInventory / 1e6)
  inventoryPeriods: number; // signed Σ notional × tenor (contract mmNotionalPeriods / 1e6)
  caps: MmCaps;
  params: QuoteParams;
  perception: MmPerceptionApplied;
}
export interface QuoteSide { fixedApr: number; maxNotional: number }
export interface PolicyCheck { name: string; ok: boolean; detail?: string }
export interface QuoteBook {
  theo: number; sigma: number; q: number; reservation: number; halfSpread: number;
  receiver: QuoteSide | null; // taker RECEIVES fixed at this rate (MM becomes payer)
  payer: QuoteSide | null;    // taker PAYS fixed at this rate (MM becomes receiver)
  paused: boolean;
  checks: PolicyCheck[];
}

export interface VenueReading { id: string; ratePerInterval: number; intervalH: number; asOfS: number }
export interface BenchmarkParams { venueStaleSeconds: number; minVenues: number; outlierMad: number; madFloorApr: number; maxJumpApr: number; jumpConfirmTolApr: number }
export interface BenchmarkInput { readings: readonly VenueReading[]; nowS: number; lastPosted: number | null; pendingJump: number | null; params: BenchmarkParams }
export type BenchmarkStatus = "OK" | "DEGRADED" | "JUMP_PENDING" | "JUMP_CONFIRMED";
export interface VenueView { id: string; apr: number; intervalH: number; ageS: number; outlier: boolean; stale: boolean }
export interface BenchmarkResult { status: BenchmarkStatus; aprBenchmark: number | null; venues: VenueView[]; post: boolean; pendingJump: number | null }
