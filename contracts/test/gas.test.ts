import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { apr, post, quote, readyFixture, sign, U } from "./fixture";

const BOUND = 4_000_000n; // shared GAS.settle request (docs/08-interface-requests.md); Hedera per-tx limit is 15M

/** 4 takers × MAX_LIVE_PER_TAKER (D27) = MAX_LIVE swaps of `notional`, each taker depositing `deposit`. */
async function fill32(fx: Awaited<ReturnType<typeof readyFixture>>, deposit: bigint, notional: bigint) {
  let nonce = 1n;
  for (const t of fx.extra) {
    await fx.swap.connect(t).deposit(deposit);
    for (let i = 0; i < 8; i++) { const q = await quote(fx, { nonce: nonce++ }); await fx.swap.connect(t).open(q, await sign(fx, q), notional, 1); }
  }
  expect((await fx.swap.liveSwapIds()).length).to.equal(Number(await fx.swap.MAX_LIVE()));
}

describe("gas", () => {
  it(`settle with MAX_LIVE (32) live swaps, all kept, stays under ${BOUND}`, async () => {
    const fx = await loadFixture(readyFixture);
    await fill32(fx, 100_000n * U, 10_000n * U);
    await fx.swap.settle(fx.p0);
    await post(fx, fx.p0 + 1n, apr(0.07), 2);
    const rc = await (await fx.swap.settle(fx.p0 + 1n)).wait();
    console.log(`      settle(32 live, none closed) gasUsed = ${rc!.gasUsed}`);
    expect(rc!.gasUsed).to.be.lessThan(BOUND);
    expect((await fx.swap.liveSwapIds()).length).to.equal(32);
  });

  it(`settle with 32 live swaps, all liquidated with close-outs, stays under ${BOUND}`, async () => {
    const fx = await loadFixture(readyFixture);
    await fill32(fx, 5n * U, 10_000n * U); // IM 4.57 fUSD per taker: thin on purpose
    await fx.swap.settle(fx.p0);
    await post(fx, fx.p0 + 1n, apr(5.0), 2, true);
    const rc = await (await fx.swap.settle(fx.p0 + 1n)).wait();
    console.log(`      settle(32 live, all liquidated) gasUsed = ${rc!.gasUsed}`);
    expect(rc!.gasUsed).to.be.lessThan(BOUND);
    expect((await fx.swap.liveSwapIds()).length).to.equal(0);
    for (const t of fx.extra) expect(await fx.swap.margin(t.address)).to.equal(0);
  });
});
