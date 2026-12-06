import { describe, expect, it } from "vitest";
import { aprToWad, GAS } from "@fixpoint/shared";
import { checkJumpCap, gasLimitFor, isLowBalance, JumpCapMismatch } from "../src/chain";

describe("gasLimitFor (I2: settle at a flat 6M limit cost ~8.8 HBAR each)", () => {
  it("uses estimate × 1.3 when that is below the cap", async () => {
    expect(await gasLimitFor(async () => 100_000n, GAS.settle)).toBe(130_000n);
  });
  it("never exceeds the cap", async () => {
    expect(await gasLimitFor(async () => 5_000_000n, GAS.settle)).toBe(GAS.settle);
    expect(await gasLimitFor(async () => 400_000n, GAS.postRate)).toBe(GAS.postRate);
  });
  it("falls back to the cap when the estimate fails or is nonsense", async () => {
    expect(await gasLimitFor(async () => { throw new Error("relay"); }, GAS.settle)).toBe(GAS.settle);
    expect(await gasLimitFor(async () => 0n, GAS.postRate)).toBe(GAS.postRate);
  });
});

describe("isLowBalance", () => {
  it("is true below 20 HBAR (JSON-RPC balances are weibars, 18 decimals)", () => {
    expect(isLowBalance(19n * 10n ** 18n)).toBe(true);
    expect(isLowBalance(20n * 10n ** 18n)).toBe(false);
  });
});

describe("checkJumpCap (I4)", () => {
  it("refuses to start when the chain's maxJumpWad is below MAX_JUMP_APR", () => {
    expect(() => checkJumpCap(aprToWad(0.4), 0.5)).toThrow(JumpCapMismatch);
    expect(() => checkJumpCap(aprToWad(0.4), 0.5)).toThrow(/maxJumpWad/);
  });
  it("accepts an equal or larger chain cap", () => {
    expect(() => checkJumpCap(aprToWad(0.5), 0.5)).not.toThrow();
    expect(() => checkJumpCap(aprToWad(2), 0.5)).not.toThrow();
  });
});
