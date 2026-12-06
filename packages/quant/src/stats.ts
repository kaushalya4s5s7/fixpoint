/** Sequential sums. numpy uses pairwise summation; the difference is ~1e-16 relative, well inside parity tolerance. */
export function sum(x: readonly number[]): number {
  let s = 0;
  for (const v of x) s += v;
  return s;
}
export function mean(x: readonly number[]): number {
  return sum(x) / x.length;
}
/** numpy std(ddof=1) */
export function std1(x: readonly number[]): number {
  const m = mean(x);
  let s = 0;
  for (const v of x) s += (v - m) * (v - m);
  return Math.sqrt(s / (x.length - 1));
}
export function sortedAsc(x: readonly number[]): number[] {
  return [...x].sort((a, b) => a - b);
}
/** Python: max(1, ceil(round(n*(1-q), 9))) */
export function tailCount(n: number, q: number): number {
  return Math.max(1, Math.ceil(Math.round(n * (1 - q) * 1e9) / 1e9));
}
