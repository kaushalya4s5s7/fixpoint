import { aprToWad, wadToApr } from "@fixpoint/shared";

/**
 * I2: gas is charged on the limit, not on use (a flat 6M settle limit cost ~8.8 HBAR per settle).
 * Use estimate × 1.3, never above the cap; if the estimate fails (or is nonsense) fall back to the cap.
 */
export async function gasLimitFor(estimate: () => Promise<bigint>, cap: bigint): Promise<bigint> {
  try {
    const e = await estimate();
    if (e <= 0n) return cap;
    const padded = (e * 13n) / 10n;
    return padded < cap ? padded : cap;
  } catch {
    return cap;
  }
}

export const LOW_BALANCE_HBAR = 20;
/** The JSON-RPC relay reports HBAR balances in weibars (18 decimals). */
export function isLowBalance(weibars: bigint, minHbar = LOW_BALANCE_HBAR): boolean {
  return weibars < BigInt(minHbar) * 10n ** 18n;
}

export class JumpCapMismatch extends Error {}

/**
 * I4: if the chain's cap is tighter than the agent's, a move between the two is OK off-chain but reverts with
 * JumpTooLarge on-chain on every poll, and the oracle dies silently. Refuse to start instead.
 */
export function checkJumpCap(maxJumpWad: bigint, maxJumpApr: number): void {
  if (maxJumpWad < aprToWad(maxJumpApr)) {
    throw new JumpCapMismatch(
      `contract caps.maxJumpWad=${maxJumpWad} (${wadToApr(maxJumpWad)} APR) is below MAX_JUMP_APR=${maxJumpApr}: ` +
      `postRate would revert JumpTooLarge for moves the agent accepts. Raise caps.maxJumpWad (setCaps) or lower MAX_JUMP_APR.`,
    );
  }
}
