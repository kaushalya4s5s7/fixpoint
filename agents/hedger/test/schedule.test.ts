import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "@fixpoint/shared";
import { PrivateKey } from "@hashgraph/sdk";
import { approveLargeParams, buildLargeApprovalSchedule } from "../src/schedule";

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

describe("buildLargeApprovalSchedule", () => {
  it("payer = approver, admin key = hedger (so a stale schedule can be deleted), memo names the DECISION", () => {
    const admin = PrivateKey.generateECDSA().publicKey;
    const tx = buildLargeApprovalSchedule({ contract: "0x" + "22".repeat(20), taker, notionalUnits: 10n ** 10n, decisionSeq: 31n, approverId: "0.0.1234", ttlS: 1800 }, admin, 1_765_000_000_000);
    expect(tx.payerAccountId?.toString()).toBe("0.0.1234");
    expect(tx.adminKey?.toString()).toBe(admin.toString());
    expect(tx.getScheduleMemo).toBe("fixpoint large hedge decision #31");
    expect(tx.expirationTime?.seconds.toNumber()).toBe(1_765_000_000 + 1800);
  });
  it("refuses decisionSeq 0 before building anything", () => {
    expect(() => buildLargeApprovalSchedule({ contract: "0x" + "22".repeat(20), taker, notionalUnits: 10n ** 10n, decisionSeq: 0n, approverId: "0.0.1", ttlS: 1 }, PrivateKey.generateECDSA().publicKey)).toThrow(/decisionSeq/);
  });
});
