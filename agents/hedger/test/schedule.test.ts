import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "@fixpoint/shared";
import { approveLargeParams } from "../src/schedule";

const taker = "0x" + "bb".repeat(20);

describe("approveLargeParams", () => {
  it("ABI-encodes exactly like ethers (plain numbers, no Long: crux C5 friction)", () => {
    const built = Buffer.from((approveLargeParams(taker, 80_000n * 10n ** 6n, 31n) as any)._build("approveLarge")).toString("hex");
    expect("0x" + built).toBe(fundingSwapInterface.encodeFunctionData("approveLarge", [taker, 80_000n * 10n ** 6n, 31n]));
  });
  it("refuses decisionSeq 0 (the contract reverts MissingDecision; rule 2 needs a real DECISION seq)", () => {
    expect(() => approveLargeParams(taker, 10n ** 9n, 0n)).toThrow(/decisionSeq/);
  });
  it("refuses non-positive or unsafe notionals and a bad taker", () => {
    expect(() => approveLargeParams(taker, 0n, 1n)).toThrow(/notional/);
    expect(() => approveLargeParams(taker, 2n ** 60n, 1n)).toThrow(/notional/);
    expect(() => approveLargeParams("0.0.5", 10n ** 9n, 1n)).toThrow(/taker/);
  });
});
