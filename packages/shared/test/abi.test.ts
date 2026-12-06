import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "../src/chain";

describe("frozen ABI", () => {
  it("exposes the decision-linked entry points and events", () => {
    for (const sig of ["postRate(uint64,int256,uint64)", "postRateJump(uint64,int256,uint64)", "setPaused(bool,uint64)",
      "approveLarge(address,uint256,uint64)", "open((address,uint8,int256,uint256,uint64,uint64,uint64,uint256),bytes,uint256,uint64)"]) {
      expect(fundingSwapInterface.getFunction(sig)).not.toBeNull();
    }
    for (const ev of ["RatePosted", "Opened", "PausedSet", "LargeApproved", "Settled"]) expect(fundingSwapInterface.getEvent(ev)).not.toBeNull();
    expect(fundingSwapInterface.getError("StaleRate")).not.toBeNull();
  });
});
