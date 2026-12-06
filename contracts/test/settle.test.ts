import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, PERIOD, post, quote, readyFixture, sign, U, WAD, YEAR } from "./fixture";

const pay = (n: bigint, k: bigint, f: bigint) => (n * (k - f) * PERIOD) / (YEAR * WAD);

async function openOne(fx: any, notional = 1_000_000n * U, over = {}) {
  const q = await quote(fx, over);
  // Above largeNotional the human gate (D13) must approve first.
  if (notional > CAPS.largeNotional) await fx.swap.connect(fx.approver).approveLarge(fx.taker.address, notional, 1);
  await fx.swap.connect(fx.taker).open(q, await sign(fx, q), notional, 1);
}

describe("settle", () => {
  it("pays receiver (K − F) × τ: 1M fUSD, K=10%, F=5% → 475 646 units", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx);
    await post(fx, P + 1n, apr(0.05), 2);
    await fx.swap.settle(P); // period P is before the swap starts: nothing moves
    const before = await fx.swap.margin(fx.taker.address);
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, 475_646n);
    expect(await fx.swap.margin(fx.taker.address)).to.equal(before + 475_646n);
    expect(pay(1_000_000n * U, apr(0.10), apr(0.05))).to.equal(475_646n);
  });

  it("handles negative funding: F = −20% → receiver gains (K − F) = 30% APR", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx);
    await post(fx, P + 1n, apr(-0.20), 2);
    await fx.swap.settle(P);
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, 2_853_881n);
  });

  it("moves money from receiver to payer when F > K (negative receiverPnl)", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx);
    await post(fx, P + 1n, apr(0.30), 2);
    await fx.swap.settle(P);
    const mmBefore = await fx.swap.margin(fx.mm.address);
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, pay(1_000_000n * U, apr(0.10), apr(0.30)));
    expect(await fx.swap.margin(fx.mm.address)).to.equal(mmBefore - pay(1_000_000n * U, apr(0.10), apr(0.30)));
  });

  it("settles posted periods strictly in order and never a period without a rate", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await expect(fx.swap.settle(P + 1n)).to.be.revertedWithCustomError(fx.swap, "NoRate");
    await post(fx, P + 3n, apr(0.05), 2); // P+1, P+2 skipped (benchmark DEGRADED)
    await expect(fx.swap.settle(P + 3n)).to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(P, P + 3n);
    await fx.swap.settle(P);
    await fx.swap.settle(P + 3n);
    expect(await fx.swap.lastSettled()).to.equal(P + 3n);
  });

  it("IM falls as the tenor runs down, and withdraw respects it", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx);
    const im0 = await fx.swap.requiredIM(fx.taker.address);
    expect(im0).to.equal((1_000_000n * U * 12n * PERIOD * apr(0.5)) / (YEAR * WAD)); // 57 077 625
    await post(fx, P + 1n, apr(0.10), 2);
    await fx.swap.settle(P);
    await fx.swap.settle(P + 1n);
    expect(await fx.swap.requiredIM(fx.taker.address)).to.be.lessThan(im0);
    const m = await fx.swap.margin(fx.taker.address);
    const im = await fx.swap.requiredIM(fx.taker.address);
    await expect(fx.swap.connect(fx.taker).withdraw(m - im + 1n)).to.be.revertedWithCustomError(fx.swap, "InsufficientMargin");
    await fx.swap.connect(fx.taker).withdraw(m - im);
  });

  it("matures after the last tenor period and unwinds MM inventory", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx, 1_000n * U, { tenorPeriods: 2n });
    await fx.swap.settle(P);
    await post(fx, P + 1n, apr(0.05), 2);
    await fx.swap.settle(P + 1n);
    await post(fx, P + 2n, apr(0.05), 3);
    await expect(fx.swap.settle(P + 2n)).to.emit(fx.swap, "Matured").withArgs(1);
    expect(await fx.swap.mmInventory()).to.equal(0);
    expect((await fx.swap.liveSwapIds()).length).to.equal(0);
  });

  it("matures a swap whose remaining periods were all skipped", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await openOne(fx, 1_000n * U, { tenorPeriods: 2n });
    await fx.swap.settle(P);
    await post(fx, P + 10n, apr(0.05), 2);
    await expect(fx.swap.settle(P + 10n)).to.emit(fx.swap, "Matured").withArgs(1);
  });

  async function thinTaker(fx: any) {
    // `other` deposits only just enough IM (57.08 fUSD) for a 1M × 12-period RECEIVER swap.
    await fx.swap.connect(fx.other).deposit(60n * U);
    const q = await quote(fx);
    await fx.swap.connect(fx.approver).approveLarge(fx.other.address, 1_000_000n * U, 1);
    await fx.swap.connect(fx.other).open(q, await sign(fx, q), 1_000_000n * U, 1);
  }

  it("liquidates when the loser's margin drops below IM, closing at the posted rate (no seizure, spec §5.3)", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await thinTaker(fx);
    // +500% APR print (a confirmed jump): pays 46.61 fUSD, leaves 13.39 fUSD < remaining IM of 52.3 fUSD.
    await post(fx, P + 1n, apr(5.0), 2, true);
    await fx.swap.settle(P);
    const loss = -pay(1_000_000n * U, apr(0.10), apr(5.0));
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n)
      .and.to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, -loss);
    expect(await fx.swap.margin(fx.other.address)).to.equal(60n * U - loss);
    expect((await fx.swap.getSwap(1)).live).to.equal(false);
    expect(await fx.swap.requiredIM(fx.other.address)).to.equal(0);
    expect(await fx.swap.mmInventory()).to.equal(0);
  });

  it("pays only what exists when the loss exceeds the loser's margin, then liquidates", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await thinTaker(fx);
    // +800% APR: the loss (74.9 fUSD) exceeds the 60 fUSD margin, so only 60 fUSD moves.
    await post(fx, P + 1n, apr(8.0), 2, true);
    await fx.swap.settle(P);
    expect(-pay(1_000_000n * U, apr(0.10), apr(8.0))).to.be.greaterThan(60n * U);
    const mmBefore = await fx.swap.margin(fx.mm.address);
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, -(60n * U))
      .and.to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n);
    expect(await fx.swap.margin(fx.other.address)).to.equal(0);
    expect(await fx.swap.margin(fx.mm.address)).to.equal(mmBefore + 60n * U);
  });

  it("settle waits (does not run) on a stale feed: nothing posted means nothing to settle", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await fx.swap.settle(P);
    await time.increase(10_000);
    await expect(fx.swap.settle(P + 1n)).to.be.revertedWithCustomError(fx.swap, "NoRate");
  });
});
