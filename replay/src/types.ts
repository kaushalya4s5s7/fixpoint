import type { BenchmarkParams, BenchmarkStatus, QuoteParams, VenueView } from "@fixpoint/quant";

/** One funding print: rate per interval (decimal), interval hours, unix seconds. */
export interface VenueRow { ts: number; rate: number; intervalH: number }
export interface VenueSeries { id: string; rows: VenueRow[] }
export interface GridPoint { i: number; ts: number; apr: number | null; status: BenchmarkStatus; venues: VenueView[] }
export interface Headline { ts: number; text: string; url: string }

export interface TakerParams { perPeriod: number; pInformed: number; pNoiseTrade: number; notional: number }
export interface ReplayConfig {
  warmupStartS: number; windowStartS: number; windowEndS: number;
  periodSeconds: number; nPeriods: number;
  bench: BenchmarkParams; quote: QuoteParams;
  caps: { maxInventory: number; maxDv01: number }; // whole fUSD
  takers: TakerParams; takerSeed: number;
  minPauseSeconds: number; headlineWindowS: number; quoteTtlS: number;
  /** Contract caps.staleAfter (seconds): isFresh() = now − postedAt(last posted period) ≤ staleAfter. Gates the passive LP (D30). */
  staleAfterS: number;
  model: string;
}
