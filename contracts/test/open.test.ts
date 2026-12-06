import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, MIN_NOTIONAL, quote, readyFixture, sign, U } from "./fixture";

describe("open", () => {
  it("pins the EIP-712 type string shared with packages/shared", async () => {
    const fx = await loadFixture(readyFixture);
    expect(await fx.swap.QUOTE_TYPEHASH()).to.equal(ethers.id(
      "Quote(address mm,uint8 side,int256 fixedAprWad,uint256 maxNotional,uint64 tenorPeriods,uint64 startPeriod,uint64 expiry,uint256 nonce)"));
    const q = await quote(fx);
    expect(await fx.swap.hashQuote(q)).to.equal(ethers.TypedDataEncoder.hash(fx.domain, (await import("./fixture")).QUOTE_TYPES, q));
  });

  it("opens a RECEIVER swap for the taker and emits Opened with decisionSeq", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 42))
      .to.emit(fx.swap, "Opened").withArgs(1, fx.taker.address, fx.mm.address, 0, 100_000n * U, apr(0.10), fx.p0 + 1n, 12, 42);
    const s = await fx.swap.getSwap(1);
    expect(s.receiver).to.equal(fx.taker.address);
    expect(s.payer).to.equal(fx.mm.address);
    expect(await fx.swap.mmInventory()).to.equal(100_000n * U);
    expect(await fx.swap.nonceUsed(1)).to.equal(true);
  });

  it("checks staleness first: a stale rate reverts StaleRate even for a bad quote", async () => {
    const fx = await loadFixture(readyFixture);
    await time.increase(Number(CAPS.staleAfter) + 1);
    const q = await quote(fx, { expiry: 1n });
    await expect(fx.swap.connect(fx.taker).open(q, "0x", 1n, 0)).to.be.revertedWithCustomError(fx.swap, "StaleRate");
  });

  const cases: [string, (fx: any) => Promise<[any, string, bigint, number, any?]>][] = [
    ["MissingDecision", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), MIN_NOTIONAL, 0]; }],
    ["WrongMm", async (fx) => { const q = await quote(fx, { mm: fx.other.address }); return [q, await sign(fx, q), MIN_NOTIONAL, 1]; }],
    ["BadSide", async (fx) => { const q = await quote(fx, { side: 2 }); return [q, await sign(fx, q), MIN_NOTIONAL, 1]; }],
    ["QuoteExpired", async (fx) => { const q = await quote(fx, { expiry: 1n }); return [q, await sign(fx, q), MIN_NOTIONAL, 1]; }],
    ["ExceedsQuoteSize", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), q.maxNotional + 1n, 1]; }],
    ["ExceedsQuoteSize", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), 0n, 1]; }],
    ["WrongStartPeriod", async (fx) => { const q = await quote(fx, { startPeriod: fx.p0 }); return [q, await sign(fx, q), MIN_NOTIONAL, 1]; }],
    ["WrongStartPeriod", async (fx) => { const q = await quote(fx, { tenorPeriods: 0n }); return [q, await sign(fx, q), MIN_NOTIONAL, 1]; }],
    ["BadSignature", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q, fx.other), MIN_NOTIONAL, 1]; }],
    ["BadSignature", async (fx) => { const q = await quote(fx); const sig = await sign(fx, q); return [{ ...q, fixedAprWad: apr(0.2) }, sig, MIN_NOTIONAL, 1]; }],
  ];
  for (const [err, build] of cases) {
    it(`reverts ${err}`, async () => {
      const fx = await loadFixture(readyFixture);
      const [q, sig, notional, seq] = await build(fx);
      await expect(fx.swap.connect(fx.taker).open(q, sig, notional, seq)).to.be.revertedWithCustomError(fx.swap, err);
    });
  }

  it("reverts NonceUsed on replay and after cancelNonce", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    const sig = await sign(fx, q);
    await fx.swap.connect(fx.taker).open(q, sig, MIN_NOTIONAL, 1);
    await expect(fx.swap.connect(fx.taker).open(q, sig, MIN_NOTIONAL, 2)).to.be.revertedWithCustomError(fx.swap, "NonceUsed");
    const q2 = await quote(fx, { nonce: 2n });
    await fx.swap.connect(fx.mm).cancelNonce(2);
    await expect(fx.swap.connect(fx.taker).open(q2, await sign(fx, q2), MIN_NOTIONAL, 3)).to.be.revertedWithCustomError(fx.swap, "NonceUsed");
  });

  it("reverts MmPaused while paused", async () => {
    const fx = await loadFixture(readyFixture);
    await fx.swap.connect(fx.mm).setPaused(true, 5);
    const q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), MIN_NOTIONAL, 1)).to.be.revertedWithCustomError(fx.swap, "MmPaused");
  });

  it("enforces the inventory cap and the DV01 cap", async () => {
    const fx = await loadFixture(readyFixture);
    await fx.swap.setCaps({ ...CAPS, maxInventoryNotional: 50_000n * U });
    let q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 60_000n * U, 1)).to.be.revertedWithCustomError(fx.swap, "InventoryCap");
    // 1M notional × 12 periods → 11 415 units/bp. largeNotional raised so the large-trade gate (checked first) does not fire.
    await fx.swap.setCaps({ ...CAPS, maxDv01: 10_000n, largeNotional: 2_000_000n * U });
    q = await quote(fx, { nonce: 9n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1_000_000n * U, 1)).to.be.revertedWithCustomError(fx.swap, "Dv01Cap");
  });

  it("requires approveLarge above largeNotional and consumes the allowance", async () => {
    const fx = await loadFixture(readyFixture);
    const big = 600_000n * U;
    let q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), big, 7)).to.be.revertedWithCustomError(fx.swap, "LargeNotApproved").withArgs(7);
    await expect(fx.swap.connect(fx.other).approveLarge(fx.taker.address, big, 7)).to.be.revertedWithCustomError(fx.swap, "NotApprover");
    await expect(fx.swap.connect(fx.approver).approveLarge(fx.taker.address, big, 7)).to.emit(fx.swap, "LargeApproved").withArgs(fx.taker.address, big, 7);
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), big, 8);
    expect(await fx.swap.largeAllowance(fx.taker.address)).to.equal(0);
  });

  it("reverts InsufficientMargin when the taker cannot cover IM", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    // IM for 100k × 12 periods × 300 s at 50% stress = 5 707 762 units; `other` has deposited nothing.
    // (Kept under largeNotional so the large-trade gate, which is checked first, does not fire.)
    await expect(fx.swap.connect(fx.other).open(q, await sign(fx, q), 100_000n * U, 1))
      .to.be.revertedWithCustomError(fx.swap, "InsufficientMargin").withArgs(fx.other.address);
  });

  it("caps live swaps at MAX_LIVE (4 takers × 8)", async () => {
    const fx = await loadFixture(readyFixture);
    let nonce = 1n;
    for (const t of [fx.taker, ...fx.extra.slice(0, 3)]) {
      if (t !== fx.taker) await fx.swap.connect(t).deposit(1_000n * U);
      for (let i = 0; i < 8; i++) { const q = await quote(fx, { nonce: nonce++ }); await fx.swap.connect(t).open(q, await sign(fx, q), MIN_NOTIONAL, 1); }
    }
    expect((await fx.swap.liveSwapIds()).length).to.equal(32);
    await fx.swap.connect(fx.extra[3]!).deposit(1_000n * U);
    const q = await quote(fx, { nonce: 99n });
    await expect(fx.swap.connect(fx.extra[3]!).open(q, await sign(fx, q), MIN_NOTIONAL, 1)).to.be.revertedWithCustomError(fx.swap, "TooManySwaps");
  });

  describe("C1 / D27: no dust griefing", () => {
    it("rejects a fill below MIN_NOTIONAL (100 fUSD), even a 1-unit dust fill with no margin", async () => {
      const fx = await loadFixture(readyFixture);
      const q = await quote(fx);
      const sig = await sign(fx, q);
      expect(await fx.swap.MIN_NOTIONAL()).to.equal(MIN_NOTIONAL);
      await expect(fx.swap.connect(fx.other).open(q, sig, 1n, 1)).to.be.revertedWithCustomError(fx.swap, "ExceedsQuoteSize");
      await expect(fx.swap.connect(fx.taker).open(q, sig, MIN_NOTIONAL - 1n, 1)).to.be.revertedWithCustomError(fx.swap, "ExceedsQuoteSize");
      await fx.swap.connect(fx.taker).open(q, sig, MIN_NOTIONAL, 1);
    });
    it("rejects a fill whose IM rounds to zero (InsufficientMargin)", async () => {
      const fx = await loadFixture(readyFixture);
      await fx.swap.setCaps({ ...CAPS, stressMoveWad: 1n }); // IM of a 100 fUSD swap truncates to 0
      const q = await quote(fx);
      await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), MIN_NOTIONAL, 1))
        .to.be.revertedWithCustomError(fx.swap, "InsufficientMargin").withArgs(fx.taker.address);
    });
    it("limits one taker to 8 live swaps; a 9th reverts TooManySwaps, another taker still fills", async () => {
      const fx = await loadFixture(readyFixture);
      expect(await fx.swap.MAX_LIVE_PER_TAKER()).to.equal(8);
      for (let i = 1n; i <= 8n; i++) { const q = await quote(fx, { nonce: i }); await fx.swap.connect(fx.taker).open(q, await sign(fx, q), MIN_NOTIONAL, 1); }
      let q = await quote(fx, { nonce: 9n });
      await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), MIN_NOTIONAL, 1)).to.be.revertedWithCustomError(fx.swap, "TooManySwaps");
      await fx.swap.connect(fx.other).deposit(1_000n * U);
      await fx.swap.connect(fx.other).open(q, await sign(fx, q), MIN_NOTIONAL, 1);
    });
  });
});
