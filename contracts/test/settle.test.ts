import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, deployFixture, PERIOD, post, quote, readyFixture, sign, U, WAD, YEAR } from "./fixture";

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
    const tx = await fx.swap.settle(P + 10n);
    await expect(tx).to.emit(fx.swap, "Matured").withArgs(1);
    await expect(tx).not.to.emit(fx.swap, "Settled"); // all of its periods were skipped: nothing paid (D26)
  });

  async function thinTaker(fx: any, deposit = 60n * U) {
    // `other` deposits only just enough IM (57.08 fUSD) for a 1M × 12-period RECEIVER swap (start P+1, end P+13).
    await fx.swap.connect(fx.other).deposit(deposit);
    const q = await quote(fx);
    await fx.swap.connect(fx.approver).approveLarge(fx.other.address, 1_000_000n * U, 1);
    await fx.swap.connect(fx.other).open(q, await sign(fx, q), 1_000_000n * U, 1);
  }

  describe("I1 / D26: liquidation is a close-out at the posted rate", () => {
    it("taker loses: pays the period, then the close-out for the 11 remaining periods, capped by margin", async () => {
      const fx = await loadFixture(readyFixture);
      const P = fx.p0;
      await thinTaker(fx);
      // +500% APR: period loss 46.61 fUSD leaves 13.39 < remaining IM 52.3 → liquidate.
      // Close-out = |pay| × 11 = 512.7 fUSD, capped by the 13.39 fUSD left: the MM receives all 60 fUSD.
      await post(fx, P + 1n, apr(5.0), 2, true);
      await fx.swap.settle(P);
      const per = pay(1_000_000n * U, apr(0.10), apr(5.0));
      expect(-per * 11n).to.be.greaterThan(60n * U + per);
      const mmBefore = await fx.swap.margin(fx.mm.address);
      await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n)
        .and.to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, -(60n * U)); // amount actually moved, incl. close-out
      expect(await fx.swap.margin(fx.other.address)).to.equal(0);
      expect(await fx.swap.margin(fx.mm.address)).to.equal(mmBefore + 60n * U);
      expect((await fx.swap.getSwap(1)).live).to.equal(false);
      expect(await fx.swap.requiredIM(fx.other.address)).to.equal(0);
      expect(await fx.swap.mmInventory()).to.equal(0);
    });

    it("taker loses with margin to spare: the winner receives exactly |pay| × remaining (same truncation as periodPaymentUnits)", async () => {
      const fx = await loadFixture(readyFixture);
      const P = fx.p0;
      await thinTaker(fx, 100n * U);
      await fx.swap.setCaps({ ...CAPS, stressMoveWad: apr(5.0) }); // IM now 523 fUSD > 100 → liquidated at the next settle
      await post(fx, P + 1n, apr(0.20), 2);
      await fx.swap.settle(P);
      const per = pay(1_000_000n * U, apr(0.10), apr(0.20)); // −951 293 units
      const closeOut = -per * 11n;
      const mmBefore = await fx.swap.margin(fx.mm.address);
      await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, per - closeOut)
        .and.to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n);
      expect(await fx.swap.margin(fx.other.address)).to.equal(100n * U + per - closeOut);
      expect(await fx.swap.margin(fx.mm.address)).to.equal(mmBefore - per + closeOut);
    });

    it("MM loses (taker PAYER, MM receiver, F jumps above K): the taker receives the period and the capped close-out", async () => {
      const fx = await loadFixture(deployFixture);
      const P = fx.p0;
      await fx.swap.connect(fx.bench).postRate(P, apr(0.05), 1);
      await fx.swap.connect(fx.mm).deposit(60n * U);
      await fx.swap.connect(fx.taker).deposit(1_000_000n * U);
      await fx.swap.connect(fx.approver).approveLarge(fx.taker.address, 1_000_000n * U, 1);
      const q = await quote(fx, { side: 1 });
      await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1_000_000n * U, 1);
      expect((await fx.swap.getSwap(1)).receiver).to.equal(fx.mm.address);
      await post(fx, P + 1n, apr(5.0), 2, true);
      await fx.swap.settle(P);
      const takerBefore = await fx.swap.margin(fx.taker.address);
      await expect(fx.swap.settle(P + 1n)).to.emit(fx.swap, "Liquidated").withArgs(1, fx.mm.address, P + 1n)
        .and.to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, -(60n * U));
      expect(await fx.swap.margin(fx.mm.address)).to.equal(0);
      expect(await fx.swap.margin(fx.taker.address)).to.equal(takerBefore + 60n * U);
      expect(await fx.swap.mmInventory()).to.equal(0);
      expect(await fx.swap.mmNotionalPeriods()).to.equal(0);
    });

    it("the outcome does not depend on the order of the live swaps (3 swaps, two takers)", async () => {
      // `other` holds A (1M) and B (400k); extra[0] holds C (300k). F = 100% APR: `other` pays 11.99 fUSD,
      // leaving 70.01 < its IM of 73.25 over A+B, so both A and B must be liquidated whatever the order.
      const legs = { A: [() => 0, 1_000_000n * U], B: [() => 0, 400_000n * U], C: [() => 1, 300_000n * U] } as const;
      async function run(order: (keyof typeof legs)[]) {
        const fx = await loadFixture(readyFixture);
        const P = fx.p0;
        const u = fx.extra[0]!;
        await fx.swap.connect(fx.other).deposit(82n * U);
        await fx.swap.connect(u).deposit(1_000n * U);
        await fx.swap.connect(fx.approver).approveLarge(fx.other.address, 1_000_000n * U, 1);
        let nonce = 1n;
        for (const k of order) {
          const who = legs[k][0]() === 0 ? fx.other : u;
          const q = await quote(fx, { nonce: nonce++ });
          await fx.swap.connect(who).open(q, await sign(fx, q), legs[k][1], 1);
        }
        await post(fx, P + 1n, apr(1.0), 2, true);
        await fx.swap.settle(P);
        await fx.swap.settle(P + 1n);
        const live = await fx.swap.liveSwapIds();
        const liveNotionals = (await Promise.all(live.map(async (id) => (await fx.swap.getSwap(id)).notional))).sort();
        return {
          other: await fx.swap.margin(fx.other.address), u: await fx.swap.margin(u.address), mm: await fx.swap.margin(fx.mm.address),
          inv: await fx.swap.mmInventory(), liveNotionals,
        };
      }
      const r1 = await run(["A", "B", "C"]);
      const r2 = await run(["C", "B", "A"]);
      const r3 = await run(["B", "C", "A"]);
      expect(r1.liveNotionals).to.deep.equal([300_000n * U]); // only C survives
      expect(r1.other).to.equal(0);
      expect(r2).to.deep.equal(r1);
      expect(r3).to.deep.equal(r1);
    });
  });

  describe("M-D / D26 edge cases", () => {
    for (const first of ["A", "B"] as const) {
      it(`two liquidated swaps of one loser share a short close-out in ascending id (${first} opened first)`, async () => {
        const fx = await loadFixture(readyFixture);
        const P = fx.p0;
        const nA = 1_000_000n * U, nB = 400_000n * U;
        await fx.swap.connect(fx.other).deposit(82n * U);
        await fx.swap.connect(fx.approver).approveLarge(fx.other.address, nA, 1);
        const order = first === "A" ? [nA, nB] : [nB, nA];
        for (const [i, n] of order.entries()) {
          const q = await quote(fx, { nonce: BigInt(i + 1) });
          await fx.swap.connect(fx.other).open(q, await sign(fx, q), n, 1);
        }
        await post(fx, P + 1n, apr(1.0), 2, true);
        await fx.swap.settle(P);
        const per = order.map((n) => pay(n, apr(0.10), apr(1.0))); // both negative: `other` loses
        let m = 82n * U + per[0]! + per[1]!; // after pass 1: 70.01 fUSD < IM over both
        const paid = per.map((p) => { const co = -p * 11n; const x = co < m ? co : m; m -= x; return x; }); // id 1 first
        const tx = await fx.swap.settle(P + 1n);
        await expect(tx).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, per[0]! - paid[0]!);
        await expect(tx).to.emit(fx.swap, "Settled").withArgs(P + 1n, 2, per[1]! - paid[1]!);
        await expect(tx).to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n);
        await expect(tx).to.emit(fx.swap, "Liquidated").withArgs(2, fx.other.address, P + 1n);
        expect(paid[0]).to.be.greaterThan(0n); // the older swap is served first
        expect(await fx.swap.margin(fx.other.address)).to.equal(0);
      });
    }

    it("pnl == 0 with the loser under IM keeps the swap (no loser, no liquidation)", async () => {
      const fx = await loadFixture(readyFixture);
      const P = fx.p0;
      await thinTaker(fx, 100n * U);
      await fx.swap.setCaps({ ...CAPS, stressMoveWad: apr(5.0) }); // `other` is now under IM
      expect(await fx.swap.margin(fx.other.address)).to.be.lessThan(await fx.swap.requiredIM(fx.other.address));
      await post(fx, P + 1n, apr(0.10), 2); // F == K
      await fx.swap.settle(P);
      const tx = await fx.swap.settle(P + 1n);
      await expect(tx).to.emit(fx.swap, "Settled").withArgs(P + 1n, 1, 0);
      await expect(tx).not.to.emit(fx.swap, "Liquidated");
      expect((await fx.swap.getSwap(1)).live).to.equal(true);
    });

    it("maturity and liquidation in one settle; a loser short on the last period is Matured, not Liquidated", async () => {
      const fx = await loadFixture(readyFixture);
      const P = fx.p0;
      await thinTaker(fx); // id 1: `other`, 12 periods, 60 fUSD
      const u = fx.extra[0]!;
      await fx.swap.connect(u).deposit(5n * U); // IM of a 1-period 1M swap is 4.76 fUSD
      await fx.swap.connect(fx.approver).approveLarge(u.address, 1_000_000n * U, 1);
      const q = await quote(fx, { nonce: 2n, tenorPeriods: 1n });
      await fx.swap.connect(u).open(q, await sign(fx, q), 1_000_000n * U, 1); // id 2: ends after P+1
      await post(fx, P + 1n, apr(5.0), 2, true); // loss 46.6 fUSD per swap
      await fx.swap.settle(P);
      const tx = await fx.swap.settle(P + 1n);
      await expect(tx).to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, P + 1n);
      await expect(tx).to.emit(fx.swap, "Matured").withArgs(2);
      await expect(tx).to.emit(fx.swap, "Settled").withArgs(P + 1n, 2, -(5n * U)); // short: paid what it had
      const rc = await tx.wait();
      const liquidated = rc!.logs.map((l) => fx.swap.interface.parseLog(l)).filter((e) => e?.name === "Liquidated").map((e) => e!.args[0]);
      expect(liquidated).to.deep.equal([1n]); // only swap 1; swap 2 was short on its last period → Matured
      expect(await fx.swap.margin(u.address)).to.equal(0);
      expect((await fx.swap.liveSwapIds()).length).to.equal(0);
    });
  });

  it("settle waits (does not run) on a stale feed: nothing posted means nothing to settle", async () => {
    const fx = await loadFixture(readyFixture);
    const P = fx.p0;
    await fx.swap.settle(P);
    await time.increase(10_000);
    await expect(fx.swap.settle(P + 1n)).to.be.revertedWithCustomError(fx.swap, "NoRate");
  });
});
