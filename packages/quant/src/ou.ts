import { mean, std1 } from "./stats";
import { InsufficientHistoryError, type OuFit, type OuFitFull } from "./types";

/** Discrete OU = AR(1): f[t+1] = a + b f[t] + e. b clipped to [0, 0.995] (hedges.ou_fit). Needs >= 3 points (fail closed). */
export function ouFitFull(rates: readonly number[]): OuFitFull {
  if (rates.length < 3) throw new InsufficientHistoryError(3, rates.length);
  // Fail closed: a NaN/Infinity print would otherwise flow through as NaN mu/b/resid (and NaN simulated sums downstream).
  if (!rates.every(Number.isFinite)) throw new Error("ouFit: non-finite rate in history");
  const x = rates.slice(0, -1);
  const y = rates.slice(1);
  const xm = mean(x);
  const ym = mean(y);
  let varx = 0;
  let cov = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i]! - xm;
    varx += dx * dx;
    cov += dx * (y[i]! - ym);
  }
  let b = varx > 0 ? cov / varx : 0;
  b = Math.min(Math.max(b, 0), 0.995);
  const a = ym - b * xm;
  const mu = a / (1 - b);
  const resid = y.map((v, i) => v - (a + b * x[i]!));
  const sigma = resid.length > 1 ? std1(resid) : 0;
  if (![mu, b, sigma, a].every(Number.isFinite) || !resid.every(Number.isFinite)) throw new Error("ouFit: non-finite fit (overflow)");
  return { mu, b, sigma, a, resid };
}

export function ouFit(rates: readonly number[]): OuFit {
  const { mu, b, sigma } = ouFitFull(rates);
  return { mu, b, sigma };
}

/** Expected average over the next n prints: mu + (f0 - mu) · b(1 - b^n) / (n(1 - b)). */
export function ouForecastAvg(f0: number, mu: number, b: number, n: number): number {
  if (b <= 0) return mu;
  const geo = (b * (1 - Math.pow(b, n))) / (n * (1 - b));
  return mu + (f0 - mu) * geo;
}

/** Fair fixed rate K before spread: hedges.swap_rate with spread_apr = 0, fitted on the trailing `lookback` prints only. */
export function swapTheo(history: readonly number[], n: number, lookback = 540): number {
  const h = history.slice(-lookback);
  const { mu, b } = ouFit(h);
  return ouForecastAvg(h[h.length - 1]!, mu, b, n);
}
