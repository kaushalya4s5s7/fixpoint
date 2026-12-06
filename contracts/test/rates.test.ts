import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, deployFixture, nowPeriod, post, quote, readyFixture, sign, toPeriod, U } from "./fixture";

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

  describe("I2 / D28: periods are tied to time", () => {
    it("rejects a period beyond currentPeriod + 1 until the clock reaches it", async () => {
      const fx = await loadFixture(deployFixture);
      const cur = await nowPeriod();
      await expect(fx.swap.connect(fx.bench).postRate(cur + 2n, apr(0.1), 1))
        .to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(cur + 1n, cur + 2n);
      await expect(fx.swap.connect(fx.bench).postRateJump(cur + 5n, apr(0.1), 1))
        .to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(cur + 1n, cur + 5n);
      await fx.swap.connect(fx.bench).postRate(cur + 1n, apr(0.1), 1); // one ahead is allowed (boundary skew)
      await toPeriod(cur + 1n);
      await fx.swap.connect(fx.bench).postRate(cur + 2n, apr(0.1), 2);
    });
    it("rejects a far-future period that would overflow the next-period arithmetic", async () => {
      const fx = await loadFixture(deployFixture);
      const max = 2n ** 64n - 1n;
      await expect(fx.swap.connect(fx.bench).postRate(max, apr(0.1), 1)).to.be.revertedWithCustomError(fx.swap, "WrongPeriod");
    });
    it("requiredIM lapses GRACE_PERIODS after a swap's end, so a dead oracle cannot lock margin", async () => {
      const fx = await loadFixture(readyFixture);
      expect(await fx.swap.GRACE_PERIODS()).to.equal(12);
      const q = await quote(fx); // start p0+1, 12 periods → end p0+13
      await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 1);
      const end = fx.p0 + 13n;
      const im = await fx.swap.requiredIM(fx.taker.address);
      expect(im).to.be.greaterThan(0);
      await toPeriod(end + 11n); // oracle dead: nothing posted or settled
      expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(im);
      await toPeriod(end + 12n);
      expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(0);
      expect(await fx.swap.requiredIM(fx.mm.address)).to.equal(0);
      const m = await fx.swap.margin(fx.taker.address);
      await fx.swap.connect(fx.taker).withdraw(m);
      expect(await fx.swap.margin(fx.taker.address)).to.equal(0);
    });
  });

  describe("M-A / D28: the IM lapse waits for a settle backlog", () => {
    it("oracle alive, settler dead: IM holds past end + GRACE until someone (anyone) settles the backlog", async () => {
      const fx = await loadFixture(readyFixture);
      const P = fx.p0;
      const q = await quote(fx); // start P+1, end P+13
      await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 1);
      const end = P + 13n;
      const im = await fx.swap.requiredIM(fx.taker.address);
      for (let p = P + 1n, seq = 2; p <= end + 13n; p++, seq++) await post(fx, p, apr(0.05), seq); // oracle keeps posting
      expect(await nowPeriod()).to.be.greaterThanOrEqual(end + 12n);
      expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(im); // nothing settled yet: still the full IM
      const m = await fx.swap.margin(fx.taker.address);
      await expect(fx.swap.connect(fx.taker).withdraw(m)).to.be.revertedWithCustomError(fx.swap, "InsufficientMargin");
      for (let p = P; p <= end; p++) await fx.swap.connect(fx.other).settle(p); // settle is permissionless
      expect((await fx.swap.liveSwapIds()).length).to.equal(0);
      expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(0);
      const m2 = await fx.swap.margin(fx.taker.address);
      await fx.swap.connect(fx.taker).withdraw(m2);
    });
    it("the lapse still applies when nothing at or after the cursor was posted (dead oracle)", async () => {
      const fx = await loadFixture(readyFixture);
      const q = await quote(fx);
      await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 1);
      await fx.swap.settle(fx.p0); // cursor P+1; last posted P < cursor
      await toPeriod(fx.p0 + 13n + 12n);
      expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(0);
    });
  });

  describe("I-A / D28: rates and quoted fixed rates are bounded by ±1000% APR", () => {
    const MAX = 10n * 10n ** 18n;
    it("rejects |aprWad| > MAX_ABS_APR_WAD on the first post, postRate and postRateJump", async () => {
      const fx = await loadFixture(deployFixture);
      expect(await fx.swap.MAX_ABS_APR_WAD()).to.equal(MAX);
      const cur = await nowPeriod();
      await expect(fx.swap.connect(fx.bench).postRate(cur, MAX + 1n, 1)).to.be.revertedWith("rate: bound");
      await expect(fx.swap.connect(fx.bench).postRateJump(cur, -MAX - 1n, 1)).to.be.revertedWith("rate: bound");
      await fx.swap.connect(fx.bench).postRateJump(cur - 2n, MAX, 1); // the bound itself is allowed
      await expect(fx.swap.connect(fx.bench).postRateJump(cur - 1n, MAX + 1n, 2)).to.be.revertedWith("rate: bound");
      await expect(fx.swap.connect(fx.bench).postRate(cur - 1n, 2n ** 255n - 1n, 2)).to.be.revertedWith("rate: bound");
      await expect(fx.swap.connect(fx.bench).postRateJump(cur - 1n, -(2n ** 255n), 2)).to.be.revertedWith("rate: bound"); // int256.min: no abs() panic
      await fx.swap.connect(fx.bench).postRateJump(cur - 1n, -MAX, 3);
    });
    it("rejects a quote with |fixedAprWad| > MAX_ABS_APR_WAD", async () => {
      const fx = await loadFixture(readyFixture);
      for (const k of [MAX + 1n, -MAX - 1n, -(2n ** 255n)]) {
        const q = await quote(fx, { fixedAprWad: k });
        await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100n * U, 1)).to.be.revertedWith("quote: apr bound");
      }
    });
  });
});
