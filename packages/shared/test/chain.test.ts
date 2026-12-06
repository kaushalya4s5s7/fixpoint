import { describe, expect, it } from "vitest";
import { evmWallet } from "../src/chain";
import { fusdToUnits } from "../src/units";

const key = "ab".repeat(32);

describe("evmWallet (review M9)", () => {
  it("defaults to Hedera testnet chain 296 and accepts the configured CHAIN_ID", async () => {
    expect((await evmWallet(key, "http://127.0.0.1:1").provider!.getNetwork()).chainId).toBe(296n);
    expect((await evmWallet(key, "http://127.0.0.1:1", 297).provider!.getNetwork()).chainId).toBe(297n);
  });
});

describe("fusdToUnits guards (review M14)", () => {
  it("throws on non-finite input; negatives stay allowed for signed inventory (W6 replay)", () => {
    expect(() => fusdToUnits(Number.NaN)).toThrow();
    expect(() => fusdToUnits(Number.POSITIVE_INFINITY)).toThrow();
    expect(fusdToUnits(-2.5)).toBe(-2_500_000n);
  });
});
