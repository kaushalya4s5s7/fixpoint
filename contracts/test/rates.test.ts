import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, deployFixture } from "./fixture";

describe("rates", () => {
  it("only the benchmark posts, and hcsSeq must be non-zero", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.other).postRate(1, apr(0.1), 1)).to.be.revertedWithCustomError(fx.swap, "NotBenchmark");
    await expect(fx.swap.connect(fx.bench).postRate(1, apr(0.1), 0)).to.be.revertedWithCustomError(fx.swap, "MissingDecision");
  });
  it("stores the rate, emits RatePosted, and periods must strictly increase (gaps allowed)", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.bench).postRate(10, apr(0.1), 7)).to.emit(fx.swap, "RatePosted").withArgs(10, apr(0.1), 7, false);
    expect((await fx.swap.getRate(10)).aprWad).to.equal(apr(0.1));
    await expect(fx.swap.connect(fx.bench).postRate(10, apr(0.1), 8)).to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(11, 10);
    await fx.swap.connect(fx.bench).postRate(13, apr(0.12), 9);
    expect(await fx.swap.lastPeriod()).to.equal(13);
  });
  it("rejects a jump above maxJumpWad on postRate but accepts it on postRateJump", async () => {
    const fx = await loadFixture(deployFixture);
    await fx.swap.connect(fx.bench).postRate(1, apr(0.1), 1);
    await expect(fx.swap.connect(fx.bench).postRate(2, apr(-0.5), 2))
      .to.be.revertedWithCustomError(fx.swap, "JumpTooLarge").withArgs(apr(0.6), CAPS.maxJumpWad);
    await expect(fx.swap.connect(fx.bench).postRateJump(2, apr(-0.5), 3)).to.emit(fx.swap, "RatePosted").withArgs(2, apr(-0.5), 3, true);
  });
  it("is fresh until staleAfter passes", async () => {
    const fx = await loadFixture(deployFixture);
    expect(await fx.swap.isFresh()).to.equal(false);
    await fx.swap.connect(fx.bench).postRate(1, apr(0.1), 1);
    expect(await fx.swap.isFresh()).to.equal(true);
    await time.increase(Number(CAPS.staleAfter) + 1);
    expect(await fx.swap.isFresh()).to.equal(false);
  });
});
