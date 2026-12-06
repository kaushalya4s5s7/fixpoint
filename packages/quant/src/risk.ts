import { mean, sortedAsc, tailCount } from "./stats";

/** All overlapping n-window sums via cumsum differences (hedges.rolling_sum, same float order). */
export function rollingSum(x: readonly number[], n: number): number[] {
  if (n < 1) throw new Error("n must be >= 1");
  const c = [0];
  for (const v of x) c.push(c[c.length - 1]! + v);
  const out: number[] = [];
  for (let j = 0; j + n < c.length; j++) out.push(c[j + n]! - c[j]!);
  return out;
}

/** Mean of the worst (largest) (1-q) share. Empty → 0. */
export function cvarUpper(x: readonly number[], q: number): number {
  if (x.length === 0) return 0;
  const k = tailCount(x.length, q);
  return mean(sortedAsc(x).slice(-k));
}

/** Mean of the worst (lowest) (1-q) share. Empty → throws (as in Python). */
export function cvarLower(x: readonly number[], q = 0.95): number {
  if (x.length === 0) throw new Error("cvarLower of empty array");
  const k = tailCount(x.length, q);
  return mean(sortedAsc(x).slice(0, k));
}

/** E[claim] + loading × (CVaR_q[claim] − E[claim]). Empty → 0. */
export function premium(claims: readonly number[], loading = 0.15, q = 0.99): number {
  if (claims.length === 0) return 0;
  const e = mean(claims);
  return e + loading * (cvarUpper(claims, q) - e);
}

/** Upper empirical quantile: sorted[ceil(round(n·q, 9)) − 1], clamped to range. */
export function quantileUpper(x: readonly number[], q: number): number {
  if (x.length === 0) throw new Error("quantile of empty array");
  const s = sortedAsc(x);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(Math.round(s.length * q * 1e9) / 1e9) - 1));
  return s[idx]!;
}

/** q-quantile of |Δ| over `horizon` periods of the n-period average rate. Used to set stressMoveWad (IM). */
export function stressMove(history: readonly number[], n: number, horizon: number, q = 0.99): number {
  const avg = rollingSum(history, n).map((v) => v / n);
  if (avg.length <= horizon) throw new Error("history too short for stressMove");
  const moves: number[] = [];
  for (let i = horizon; i < avg.length; i++) moves.push(Math.abs(avg[i]! - avg[i - horizon]!));
  return quantileUpper(moves, q);
}
