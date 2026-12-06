import { ouFitFull } from "./ou";
import { mulberry32 } from "./prng";
import type { SimParams } from "./types";

/** OU paths from the last observed rate, with block-bootstrapped fitted residuals. Returns Σ of n simulated rates per path. */
export function simulateFloatingSums(p: SimParams): number[] {
  const block = p.block ?? 4;
  const h = p.history.slice(-(p.lookback ?? 540));
  const { a, b, resid } = ouFitFull(h);
  const R = resid.length;
  if (R < block) throw new Error(`need >= ${block} residuals, got ${R}`);
  const rng = mulberry32(p.seed);
  const out: number[] = [];
  for (let path = 0; path < p.paths; path++) {
    let f = h[h.length - 1]!;
    let s = 0;
    let start = 0;
    for (let j = 0; j < p.n; j++) {
      if (j % block === 0) start = Math.floor(rng() * (R - block + 1));
      f = a + b * f + resid[start + (j % block)]!;
      s += f;
    }
    out.push(s);
  }
  return out;
}
