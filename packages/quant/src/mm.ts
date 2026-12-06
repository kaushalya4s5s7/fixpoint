import { ouFit, swapTheo } from "./ou";
import type { AsParams, AsResult, Clamp, MmPerceptionApplied, MmPerceptionRaw, PolicyCheck, QuoteBook, QuoteInput } from "./types";

const YEAR_SECONDS = 31_536_000;
const FALLBACK = { regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, pause: false } as const;

/** Clamp to [lo, hi]; a non-finite value takes the cautious fallback. */
function bound(x: number, lo: number, hi: number, bad: number): number {
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : bad;
}

/** Avellaneda–Stoikov in rate space (tum_rnd_prep/07). q > 0 = MM net payer → lower reservation. */
export function avellanedaStoikov(p: AsParams): AsResult {
  const v = p.sigma * p.sigma;
  return { reservation: p.theo - p.q * p.gamma * v * p.tau, halfSpread: 0.5 * (p.gamma * v * p.tau + (2 / p.gamma) * Math.log(1 + p.gamma / p.k)) };
}

/** Rule 1 + D5: spread ∈ [1, 5], size ∈ [0, 1]. No output → cautious default. Non-finite field → that field's cautious value. */
export function applyPerception(raw: MmPerceptionRaw | null): MmPerceptionApplied {
  if (!raw) return { ...FALLBACK, reason: "llm unavailable: cautious default", fallback: true, clamps: [] };
  const clamps: Clamp[] = [];
  const clamp = (field: string, x: number, lo: number, hi: number, bad: number): number => {
    const v = bound(x, lo, hi, bad);
    if (v !== x) clamps.push({ field, proposed: Number.isFinite(x) ? x : null, applied: v });
    return v;
  };
  return {
    regime: raw.regime,
    spreadMultiplier: clamp("spreadMultiplier", raw.spreadMultiplier, 1, 5, FALLBACK.spreadMultiplier),
    sizeMultiplier: clamp("sizeMultiplier", raw.sizeMultiplier, 0, 1, FALLBACK.sizeMultiplier),
    pause: raw.pause === true,
    reason: String(raw.reason).slice(0, 240),
    fallback: false,
    clamps,
  };
}

/**
 * Quote construction (spec §5.5 steps 1–4): theo → A–S → widen/shrink by the clamped perception → caps check
 * after a worst-case fill (minus buffer). Throws InsufficientHistoryError on short history (caller SKIPs).
 */
export function buildQuotes(input: QuoteInput): QuoteBook {
  const { history, nPeriods, inventory, inventoryPeriods, caps, params: p, perception } = input;
  const h = history.slice(-p.lookback);
  const theo = swapTheo(h, nPeriods, p.lookback);
  const { sigma } = ouFit(h);
  const q = caps.maxInventory > 0 ? inventory / caps.maxInventory : 0;
  const as = avellanedaStoikov({ theo, q, gamma: p.gamma, sigma, tau: nPeriods, k: p.k });
  if (![theo, sigma, as.reservation, as.halfSpread].every(Number.isFinite)) throw new Error("non-finite quote inputs (bad history or params)");
  // Re-clamp here too, so a perception that skipped applyPerception still cannot tighten or enlarge quotes (rule 1).
  const spreadMult = bound(perception.spreadMultiplier, 1, 5, FALLBACK.spreadMultiplier);
  const sizeMult = bound(perception.sizeMultiplier, 0, 1, FALLBACK.sizeMultiplier);
  const halfSpread = Math.max(as.halfSpread, p.minHalfSpread) * spreadMult;
  const size = p.baseSize * sizeMult;
  const head = { theo, sigma, q, reservation: as.reservation, halfSpread };

  if (perception.pause) return { ...head, receiver: null, payer: null, paused: true, checks: [{ name: "pause", ok: false, detail: "perception pause" }] };
  if (!(size > 0)) return { ...head, receiver: null, payer: null, paused: false, checks: [{ name: "size", ok: false, detail: "size multiplier 0" }] };

  const invLimit = caps.maxInventory * (1 - p.invBuffer);
  const dvLimit = caps.maxDv01 * (1 - p.invBuffer);
  const dv01 = (np: number) => (Math.abs(np) * p.periodSeconds) / YEAR_SECONDS / 1e4;
  const recvOk = Math.abs(inventory + size) <= invLimit && dv01(inventoryPeriods + size * nPeriods) <= dvLimit;
  const payOk = Math.abs(inventory - size) <= invLimit && dv01(inventoryPeriods - size * nPeriods) <= dvLimit;
  const checks: PolicyCheck[] = [
    { name: "recv-caps", ok: recvOk, detail: `inv ${Math.round(inventory + size)}/${Math.round(invLimit)}` },
    { name: "pay-caps", ok: payOk, detail: `inv ${Math.round(inventory - size)}/${Math.round(invLimit)}` },
  ];
  return {
    ...head,
    receiver: recvOk ? { fixedApr: as.reservation - halfSpread, maxNotional: size } : null,
    payer: payOk ? { fixedApr: as.reservation + halfSpread, maxNotional: size } : null,
    paused: false,
    checks,
  };
}
