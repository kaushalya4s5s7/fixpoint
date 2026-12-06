import { computeBenchmark, type BenchmarkParams, type VenueReading } from "@fixpoint/quant";
import { aprToWad, MAX_MESSAGE_BYTES, type RateMsg } from "@fixpoint/shared";

export interface BenchState {
  readings: VenueReading[];
  nowS: number;
  period: number;
  halted: boolean;
  lastPosted: number | null;
  lastPostedPeriod: number | null;
  pendingJump: number | null;
  params: BenchmarkParams;
}
export type RateBody = Omit<RateMsg, "v" | "ts" | "nonce">;
export interface BenchPost { period: number; aprWad: bigint; jump: boolean }
export interface BenchDecision { message: RateBody | null; post: BenchPost | null; nextPendingJump: number | null }

/** The benchmark is rounded to 1e-9 APR, the same grid as aprToWad, so the posted WAD equals the message's value. */
const round9 = (x: number) => Math.round(x * 1e9) / 1e9;
/** Venue fields are informational: 8 significant digits keeps every entry short so 8 venues fit in 1024 bytes. */
const sig = (x: number, digits: number) => Number(x.toPrecision(digits));
/** Worst-case envelope (13-digit ms ts, 16-char nonce) used to size the message before the shell adds the real one. */
const WORST_ENVELOPE = { v: 1, ts: 9_999_999_999_999, nonce: "n".repeat(16) };
const byteLen = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).length;

export function decideBenchmark(s: BenchState): BenchDecision {
  if (s.halted) return { message: null, post: null, nextPendingJump: null };
  const r = computeBenchmark({ readings: s.readings, nowS: s.nowS, lastPosted: s.lastPosted, pendingJump: s.pendingJump, params: s.params });
  const apr = r.aprBenchmark === null ? null : round9(r.aprBenchmark);
  // Venue apr/intervalH at 8 significant digits; only a pathological message (long ids, huge ages) is coarsened further to fit.
  let message!: RateBody;
  for (const digits of [8, 6, 4, 3]) {
    message = {
      kind: "RATE", agent: "benchmark", period: s.period, aprBenchmark: apr, status: r.status,
      venues: r.venues.map((v) => ({ id: v.id, apr: sig(v.apr, digits), intervalH: sig(v.intervalH, digits), ageS: Math.round(v.ageS), outlier: v.outlier, stale: v.stale })),
    };
    if (byteLen({ ...WORST_ENVELOPE, ...message }) <= MAX_MESSAGE_BYTES) break;
  }
  const alreadyPosted = s.lastPostedPeriod !== null && s.period <= s.lastPostedPeriod;
  const post = r.post && apr !== null && !alreadyPosted ? { period: s.period, aprWad: aprToWad(apr), jump: r.status === "JUMP_CONFIRMED" } : null;
  // A confirmed jump that cannot post this period (already posted) stays pending, so the next period confirms and posts it.
  const nextPendingJump = r.status === "JUMP_CONFIRMED" && post === null ? r.aprBenchmark : r.pendingJump;
  return { message, post, nextPendingJump };
}
