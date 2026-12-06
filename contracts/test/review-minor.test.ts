import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, deployFixture, PERIOD, quote, readyFixture, sign, U } from "./fixture";

describe("review minor fixes (D29)", () => {
  it("M1: a malformed signature reverts BadSignature, not an OpenZeppelin error", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, "0x1234", 100n * U, 1)).to.be.revertedWithCustomError(fx.swap, "BadSignature");
    const junk = "0x" + "ff".repeat(65); // high-s, bad v
    await expect(fx.swap.connect(fx.taker).open(q, junk, 100n * U, 1)).to.be.revertedWithCustomError(fx.swap, "BadSignature");
  });

  it("M3: approveLarge needs a decisionSeq", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.approver).approveLarge(fx.taker.address, 1n, 0)).to.be.revertedWithCustomError(fx.swap, "MissingDecision");
  });

  it("M4: setCaps and the constructor reject out-of-bounds caps", async () => {
    const fx = await loadFixture(deployFixture);
    const bad: [string, Partial<typeof CAPS>][] = [
      ["zero cap", { maxInventoryNotional: 0n }],
      ["zero cap", { maxDv01: 0n }],
      ["zero cap", { largeNotional: 0n }],
      ["maxJumpWad", { maxJumpWad: 0n }],
      ["maxJumpWad", { maxJumpWad: -1n }],
      ["staleAfter", { staleAfter: PERIOD - 1n }],
      ["staleAfter", { staleAfter: 24n * PERIOD + 1n }], // M-E: the gate cannot be switched off
      ["stressMoveWad", { stressMoveWad: 0n }],
      ["stressMoveWad", { stressMoveWad: apr(5.0) + 1n }],
    ];
    for (const [msg, over] of bad) {
      await expect(fx.swap.setCaps({ ...CAPS, ...over })).to.be.revertedWith(`caps: ${msg}`);
    }
    await fx.swap.setCaps({ ...CAPS, staleAfter: PERIOD, stressMoveWad: apr(5.0) }); // the bounds themselves are fine
    await fx.swap.setCaps({ ...CAPS, staleAfter: 24n * PERIOD });
    const F = await ethers.getContractFactory("FundingSwap");
    await expect(F.deploy(await fx.token.getAddress(), fx.bench.address, fx.mm.address, fx.approver.address, PERIOD, { ...CAPS, maxJumpWad: 0n }))
      .to.be.revertedWith("caps: maxJumpWad");
    await expect(F.deploy(await fx.token.getAddress(), fx.bench.address, fx.mm.address, fx.approver.address, 0, CAPS))
      .to.be.revertedWith("periodSeconds = 0");
  });

  it("M5: a fill that reduces |inventory| is allowed above a lowered cap; one that grows it is not", async () => {
    const fx = await loadFixture(readyFixture);
    let q = await quote(fx, { nonce: 1n });
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 1); // inventory +100k
    await fx.swap.setCaps({ ...CAPS, maxInventoryNotional: 50_000n * U });
    q = await quote(fx, { nonce: 2n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100n * U, 1)).to.be.revertedWithCustomError(fx.swap, "InventoryCap");
    q = await quote(fx, { nonce: 3n, side: 1 });
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 30_000n * U, 1); // → +70k: still above 50k, but smaller
    expect(await fx.swap.mmInventory()).to.equal(70_000n * U);
    q = await quote(fx, { nonce: 4n, side: 1 });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 200_000n * U, 1)) // → −130k: |inv| grows
      .to.be.revertedWithCustomError(fx.swap, "InventoryCap");
  });

  it("M5: the same holds for DV01", async () => {
    const fx = await loadFixture(readyFixture);
    let q = await quote(fx, { nonce: 1n });
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 1); // DV01 1 141
    await fx.swap.setCaps({ ...CAPS, maxDv01: 100n });
    q = await quote(fx, { nonce: 2n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100n * U, 1)).to.be.revertedWithCustomError(fx.swap, "Dv01Cap");
    q = await quote(fx, { nonce: 3n, side: 1 });
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 30_000n * U, 1);
    expect(await fx.swap.mmDv01()).to.be.lessThan(1_141n);
  });

  it("M6: notional above MAX_NOTIONAL (1e18 units) reverts ExceedsQuoteSize before any int cast", async () => {
    const fx = await loadFixture(readyFixture);
    expect(await fx.swap.MAX_NOTIONAL()).to.equal(10n ** 18n);
    const q = await quote(fx, { maxNotional: 2n ** 255n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 10n ** 18n + 1n, 1)).to.be.revertedWithCustomError(fx.swap, "ExceedsQuoteSize");
  });
});
