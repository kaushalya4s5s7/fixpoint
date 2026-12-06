import { cvarLower } from "./risk";
import { mean } from "./stats";
import type { HedgeRatioParams, HedgeRatioResult, HedgeRatioRow, HedgerPerceptionApplied, HedgerPerceptionRaw } from "./types";

const DEFAULT_RATIOS = [0, 0.25, 0.5, 0.75, 1] as const;

/**
 * Net average APR per path for hedge ratio h: (Σf + h(nK − Σf)) / n.
 * Feasible when CVaR_q(net) ≥ −cvarLimit (cvarLimit = largest tolerated tail loss, D21). Smallest feasible ratio wins.
 */
export function chooseHedgeRatio(p: HedgeRatioParams): HedgeRatioResult {
  const ratios = p.ratios ?? DEFAULT_RATIOS;
  const q = p.q ?? 0.95;
  // Fail closed (rule 3): garbage in must not silently become "infeasible → full hedge".
  if (p.sums.length === 0 || !p.sums.every(Number.isFinite)) throw new Error("chooseHedgeRatio: sums must be non-empty and finite");
  if (!Number.isFinite(p.K)) throw new Error("chooseHedgeRatio: K must be finite");
  if (ratios.length === 0 || !ratios.every(Number.isFinite)) throw new Error("chooseHedgeRatio: ratios must be non-empty and finite");
  if (!(Number.isInteger(p.n) && p.n >= 1)) throw new Error("chooseHedgeRatio: n must be an integer >= 1");
  if (Number.isNaN(p.cvarLimit)) throw new Error("chooseHedgeRatio: cvarLimit is NaN");
  const table: HedgeRatioRow[] = ratios.map((h) => {
    const net = p.sums.map((s) => (s + h * (p.n * p.K - s)) / p.n);
    const cvar = cvarLower(net, q);
    return { ratio: h, mean: mean(net), cvar, feasible: cvar >= -p.cvarLimit };
  });
  const feasible = table.filter((r) => r.feasible);
  if (feasible.length) return { ratio: Math.min(...feasible.map((r) => r.ratio)), feasible: true, table };
  return { ratio: Math.max(...ratios), feasible: false, table };
}

/** Rule 1: the LLM may only lower cvarLimit. Missing/non-finite output → limit unchanged (spec §8). */
export function applyHedgerPerception(baseLimit: number, raw: HedgerPerceptionRaw | null): HedgerPerceptionApplied {
  if (!raw || !Number.isFinite(raw.cvarLimit)) {
    return { regime: raw?.regime ?? "stressed", cvarLimit: baseLimit, reason: raw ? "llm cvarLimit not finite: unchanged" : "llm unavailable: unchanged", fallback: true, clamps: [] };
  }
  const applied = Math.min(baseLimit, raw.cvarLimit);
  const clamps = raw.cvarLimit > baseLimit ? [{ field: "cvarLimit", proposed: raw.cvarLimit, applied: baseLimit }] : [];
  return { regime: raw.regime, cvarLimit: applied, reason: String(raw.reason).slice(0, 240), fallback: false, clamps };
}
