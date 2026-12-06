import { ouFit, swapTheo } from "./ou";
import type { AsParams, AsResult, Clamp, MmPerceptionApplied, MmPerceptionRaw, PolicyCheck, QuoteBook, QuoteInput } from "./types";

const YEAR_SECONDS = 31_536_000;
const FALLBACK = { regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, pause: false } as const;

function bound(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Avellaneda–Stoikov in rate space (tum_rnd_prep/07). q > 0 = MM net payer → lower reservation. */
export function avellanedaStoikov(p: AsParams): AsResult {
  const v = p.sigma * p.sigma;
  return { reservation: p.theo - p.q * p.gamma * v * p.tau, halfSpread: 0.5 * (p.gamma * v * p.tau + (2 / p.gamma) * Math.log(1 + p.gamma / p.k)) };
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * Rule 1 + D5: spread ∈ [1, 5], size ∈ [0, 1]. No output, or either multiplier non-finite/malformed →
 * cautious default ×1.5 spread, ×0.5 size for BOTH, fallback: true (spec §5.5). Pausing is always honoured.
 */
export function applyPerception(raw: MmPerceptionRaw | null): MmPerceptionApplied {
  if (!raw) return { ...FALLBACK, reason: "llm unavailable: cautious default", fallback: true, clamps: [] };
  const pause = raw.pause === true;
  if (!isNum(raw.spreadMultiplier) || !isNum(raw.sizeMultiplier)) {
    const clamps: Clamp[] = [
      { field: "spreadMultiplier", proposed: isNum(raw.spreadMultiplier) ? raw.spreadMultiplier : null, applied: FALLBACK.spreadMultiplier },
      { field: "sizeMultiplier", proposed: isNum(raw.sizeMultiplier) ? raw.sizeMultiplier : null, applied: FALLBACK.sizeMultiplier },
    ];
    return { ...FALLBACK, pause, reason: "llm multipliers malformed: cautious default", fallback: true, clamps };
  }
  const clamps: Clamp[] = [];
  const clamp = (field: string, x: number, lo: number, hi: number): number => {
    const v = Math.min(hi, Math.max(lo, x));
    if (v !== x) clamps.push({ field, proposed: x, applied: v });
    return v;
  };
  return {
    regime: raw.regime,
    spreadMultiplier: clamp("spreadMultiplier", raw.spreadMultiplier, 1, 5),
    sizeMultiplier: clamp("sizeMultiplier", raw.sizeMultiplier, 0, 1),
    pause,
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
  const wellFormed = isNum(perception.spreadMultiplier) && isNum(perception.sizeMultiplier);
  const spreadMult = wellFormed ? bound(perception.spreadMultiplier, 1, 5) : FALLBACK.spreadMultiplier;
  const sizeMult = wellFormed ? bound(perception.sizeMultiplier, 0, 1) : FALLBACK.sizeMultiplier;
  const halfSpread = Math.max(as.halfSpread, p.minHalfSpread) * spreadMult;
  const size = p.baseSize * sizeMult;
  const recvApr = as.reservation - halfSpread;
  const payApr = as.reservation + halfSpread;
  if (![halfSpread, size, recvApr, payApr].every(Number.isFinite)) throw new Error("non-finite quote values (bad params)");
  const head = { theo, sigma, q, reservation: as.reservation, halfSpread };

  if (perception.pause) return { ...head, receiver: null, payer: null, paused: true, checks: [{ name: "pause", ok: false, detail: "perception pause" }] };
  if (!(size > 0)) return { ...head, receiver: null, payer: null, paused: false, checks: [{ name: "size", ok: false, detail: "size multiplier 0" }] };

  // Spec §5.5 step 4: a fill that adds risk must stay within the buffered limit cap·(1 − buffer); a fill that
  // reduces |risk| only needs to stay within the hard cap. Checked separately for inventory and DV01.
  const dv01 = (np: number) => (Math.abs(np) * p.periodSeconds) / YEAR_SECONDS / 1e4;
  const within = (now: number, after: number, cap: number) => after <= (after > now ? cap * (1 - p.invBuffer) : cap);
  const sideOk = (sign: 1 | -1) =>
    within(Math.abs(inventory), Math.abs(inventory + sign * size), caps.maxInventory) &&
    within(dv01(inventoryPeriods), dv01(inventoryPeriods + sign * size * nPeriods), caps.maxDv01);
  const recvOk = sideOk(1);
  const payOk = sideOk(-1);
  const checks: PolicyCheck[] = [
    { name: "recv-caps", ok: recvOk, detail: `inv ${Math.round(inventory + size)}/${Math.round(caps.maxInventory)}` },
    { name: "pay-caps", ok: payOk, detail: `inv ${Math.round(inventory - size)}/${Math.round(caps.maxInventory)}` },
  ];
  return {
    ...head,
    receiver: recvOk ? { fixedApr: recvApr, maxNotional: size } : null,
    payer: payOk ? { fixedApr: payApr, maxNotional: size } : null,
    paused: false,
    checks,
  };
}
