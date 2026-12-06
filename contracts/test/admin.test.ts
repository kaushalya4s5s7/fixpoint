import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { CAPS, deployFixture } from "./fixture";

describe("admin", () => {
  it("only owner sets caps; agents cannot", async () => {
    const fx = await loadFixture(deployFixture);
    for (const s of [fx.mm, fx.bench, fx.taker, fx.approver]) {
      await expect(fx.swap.connect(s).setCaps(CAPS)).to.be.revertedWithCustomError(fx.swap, "NotOwner");
    }
    await expect(fx.swap.setCaps({ ...CAPS, staleAfter: 900n })).to.emit(fx.swap, "CapsSet");
    expect((await fx.swap.getCaps()).staleAfter).to.equal(900n);
  });
  it("setPaused: MM needs a decisionSeq; owner (human) may pass 0; others are refused", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.mm).setPaused(true, 0)).to.be.revertedWithCustomError(fx.swap, "MissingDecision");
    await expect(fx.swap.connect(fx.mm).setPaused(true, 3)).to.emit(fx.swap, "PausedSet").withArgs(true, fx.mm.address, 3);
    await expect(fx.swap.connect(fx.owner).setPaused(false, 0)).to.emit(fx.swap, "PausedSet").withArgs(false, fx.owner.address, 0);
    await expect(fx.swap.connect(fx.taker).setPaused(true, 1)).to.be.revertedWithCustomError(fx.swap, "NotMmOrOwner");
    await expect(fx.swap.connect(fx.taker).cancelNonce(1)).to.be.revertedWithCustomError(fx.swap, "NotMmOrOwner");
  });
  it("associateCollateral reverts AssociateFailed off-Hedera (no precompile) and is owner-only", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.mm).associateCollateral()).to.be.revertedWithCustomError(fx.swap, "NotOwner");
    await expect(fx.swap.associateCollateral()).to.be.revertedWithCustomError(fx.swap, "AssociateFailed").withArgs(-1);
  });
  it("exposes the wiring views", async () => {
    const fx = await loadFixture(deployFixture);
    expect(await fx.swap.mm()).to.equal(fx.mm.address);
    expect(await fx.swap.benchmark()).to.equal(fx.bench.address);
    expect(await fx.swap.approver()).to.equal(fx.approver.address);
    expect(await fx.swap.collateral()).to.equal(await fx.token.getAddress());
    expect(await fx.swap.periodSeconds()).to.equal(300n);
  });
});
