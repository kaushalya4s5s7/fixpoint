export interface VenueRowView { id: string; apr: number; ageS: number; outlier: boolean; stale: boolean }
export interface RateView { seq: number; ts: string; period: number; apr: number | null; status: string; venues: VenueRowView[]; link: string }
export interface DecisionView {
  seq: number; ts: string; agent: "market-maker" | "hedger"; decision: string;
  regime: string | null; fallback: boolean; reason: string | null;
  proposed: Record<string, number | boolean | null>; applied: Record<string, number | boolean>;
  clamped: string | null; quant: Record<string, unknown>; action: Record<string, unknown>; failedChecks: string[]; link: string;
}
export interface QuoteView { seq: number; ts: string; side: "RECEIVER" | "PAYER"; apr: number; size: number; expiry: number; decisionSeq: number; link: string }
/** `link` is the mirror REST record (raw proof); `hashscan` is the same transaction on HashScan (readable for judges). */
export interface EventView { name: string; ts: string; summary: string; link: string; hashscan: string }
export interface ChainView { fresh: boolean; lastPeriod: number; paused: boolean; liveSwaps: number; mmInventory: number }
export interface RefusalView { ts: string; source: string; what: string; link: string }
export interface FeedView {
  mock: boolean; asOf: string;
  rate: RateView | null; rateHistory: { period: number; apr: number }[];
  mm: DecisionView | null; hedger: DecisionView | null; decisions: DecisionView[];
  quotes: QuoteView[]; events: EventView[]; chain: ChainView | null; refusals: RefusalView[];
}
export type AttackName = "headline" | "bad-venue" | "kill-oracle" | "oversize";
export interface AttackOutcome { status: "pending" | "refused" | "NOT_REFUSED"; detail: string; links: string[] }
