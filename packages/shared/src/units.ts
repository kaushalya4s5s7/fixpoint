/** Spec §4 units. Every conversion between off-chain numbers and on-chain integers goes through here. */
export const WAD = 10n ** 18n;
export const FUSD_DECIMALS = 6;
export const YEAR_SECONDS = 31_536_000;
export const HOURS_PER_YEAR = 8760;

/** apr = rate_per_interval × (8760 / interval_hours) */
export function toApr(ratePerInterval: number, intervalH: number): number {
  if (!(intervalH > 0) || !Number.isFinite(ratePerInterval)) throw new Error(`bad funding input ${ratePerInterval}/${intervalH}h`);
  return ratePerInterval * (HOURS_PER_YEAR / intervalH);
}

/**
 * APR decimal → WAD int, rounded to 1e-9 APR so the result is deterministic.
 * Rounding is Math.round: halves go toward +∞, so for negatives −0.5e-9 → 0 and −1.5e-9 → −1e-9 (not away from zero).
 * Deterministic either way; callers that need symmetric rounding must not rely on exact half-nano ties.
 */
export function aprToWad(apr: number): bigint {
  if (!Number.isFinite(apr)) throw new Error(`non-finite APR ${apr}`);
  return BigInt(Math.round(apr * 1e9)) * 10n ** 9n;
}

export function wadToApr(wad: bigint): number {
  return Number(wad) / 1e18;
}

/** Signed on purpose: the replay (W6) converts signed inventory. Only non-finite input is refused. */
export function fusdToUnits(fusd: number): bigint {
  if (!Number.isFinite(fusd)) throw new Error(`non-finite fUSD ${fusd}`);
  return BigInt(Math.round(fusd * 10 ** FUSD_DECIMALS));
}

export function unitsToFusd(units: bigint): number {
  return Number(units) / 10 ** FUSD_DECIMALS;
}

/** notional × (K − F) × periodSeconds / YEAR, truncated toward zero exactly as FundingSwap.settle does. Positive = receiver gains. */
export function periodPaymentUnits(notionalUnits: bigint, fixedWad: bigint, floatWad: bigint, periodSeconds: number): bigint {
  return (notionalUnits * (fixedWad - floatWad) * BigInt(periodSeconds)) / (BigInt(YEAR_SECONDS) * WAD);
}

export function currentPeriod(nowS: number, periodSeconds: number): number {
  return Math.floor(nowS / periodSeconds);
}

/** HCS / mirror consensus timestamp "seconds.nanos" → integer nanoseconds. */
export function tsToNanos(ts: string): bigint {
  const [s, n = ""] = ts.split(".");
  if (!/^\d+$/.test(s ?? "") || !/^\d*$/.test(n)) throw new Error(`bad timestamp ${ts}`);
  return BigInt(s!) * 1_000_000_000n + BigInt((n + "000000000").slice(0, 9));
}
