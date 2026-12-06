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
  return { regime: raw.regime, cvarLimit: applied, reason: raw.reason.slice(0, 240), fallback: false, clamps };
}
