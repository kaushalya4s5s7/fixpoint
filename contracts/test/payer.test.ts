import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { apr, PERIOD, post, quote, readyFixture, sign, U, WAD, YEAR } from "./fixture";

const pay = (n: bigint, k: bigint, f: bigint) => (n * (k - f) * PERIOD) / (YEAR * WAD);
const N = 100_000n * U;

describe("PAYER-side swaps (I3)", () => {
  it("a PAYER fill makes the MM the receiver and its inventory −N", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx, { side: 1 });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), N, 4))
      .to.emit(fx.swap, "Opened").withArgs(1, fx.taker.address, fx.mm.address, 1, N, apr(0.10), fx.p0 + 1n, 12, 4);
    const s = await fx.swap.getSwap(1);
    expect(s.receiver).to.equal(fx.mm.address);
    expect(s.payer).to.equal(fx.taker.address);
    expect(await fx.swap.mmInventory()).to.equal(-N);
    expect(await fx.swap.mmNotionalPeriods()).to.equal(-N * 12n);
    expect(await fx.swap.mmDv01()).to.equal((N * 12n * PERIOD) / YEAR / 10_000n);
  });

  it("a RECEIVER and a PAYER of the same size and tenor net inventory and DV01 to zero, and both return to 0 at maturity", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    const qr = await quote(fx, { nonce: 1n, tenorPeriods: 2n });
    const qp = await quote(fx, { nonce: 2n, tenorPeriods: 2n, side: 1 });
    await fx.swap.connect(fx.taker).open(qr, await sign(fx, qr), N, 1);
    expect(await fx.swap.mmInventory()).to.equal(N);
    await fx.swap.connect(fx.other).deposit(1_000n * U);
    await fx.swap.connect(fx.other).open(qp, await sign(fx, qp), N, 2);
    expect(await fx.swap.mmInventory()).to.equal(0);
    expect(await fx.swap.mmNotionalPeriods()).to.equal(0);
    expect(await fx.swap.mmDv01()).to.equal(0);
    // F = 30% > K = 10%: the PAYER taker (`other`) gains from the MM, the RECEIVER taker pays the MM. The MM is flat.
    await fx.swap.settle(P);
    await post(fx, P + 1n, apr(0.30), 2);
    const mm0 = await fx.swap.margin(fx.mm.address);
    const per = pay(N, apr(0.10), apr(0.30)); // negative: receivers lose
    await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, per)
      .and.to.emit(fx.swap, "Settled").withArgs(P + 1n, 2, per);
    expect(await fx.swap.margin(fx.mm.address)).to.equal(mm0);
    expect(await fx.swap.margin(fx.other.address)).to.equal(1_000n * U - per);
    await post(fx, P + 2n, apr(0.30), 3);
    await expect(fx.swap.settle(P + 2n)).to.emit(fx.swap, "Matured").withArgs(1).and.to.emit(fx.swap, "Matured").withArgs(2);
    expect(await fx.swap.mmInventory()).to.equal(0);
    expect(await fx.swap.mmNotionalPeriods()).to.equal(0);
    expect((await fx.swap.liveSwapIds()).length).to.equal(0);
  });

  it("a PAYER swap's IM counts for both the taker and the MM", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx, { side: 1 });
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), N, 1);
    const im = (N * 12n * PERIOD * apr(0.5)) / (YEAR * WAD);
    expect(await fx.swap.requiredIM(fx.taker.address)).to.equal(im);
    expect(await fx.swap.requiredIM(fx.mm.address)).to.equal(im);
  });
});
