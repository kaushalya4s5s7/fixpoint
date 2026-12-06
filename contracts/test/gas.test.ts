import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { apr, quote, readyFixture, sign, U } from "./fixture";

describe("gas", () => {
  it("settle with MAX_LIVE (32) live swaps stays under 6 000 000 gas (Hedera per-tx limit is 15M)", async () => {
    const fx = await loadFixture(readyFixture);
    const maxLive = await fx.swap.MAX_LIVE();
    let nonce = 1n;
    for (const t of [fx.taker, ...fx.extra.slice(0, 3)]) { // 4 takers × MAX_LIVE_PER_TAKER (D27)
      if (t !== fx.taker) await fx.swap.connect(t).deposit(100_000n * U);
      for (let i = 0; i < 8; i++) { const q = await quote(fx, { nonce: nonce++ }); await fx.swap.connect(t).open(q, await sign(fx, q), 10_000n * U, 1); }
    }
    expect((await fx.swap.liveSwapIds()).length).to.equal(Number(maxLive));
    await fx.swap.settle(100);
    await fx.swap.connect(fx.bench).postRate(101, apr(0.07), 2);
    const rc = await (await fx.swap.settle(101)).wait();
    console.log(`      settle(32 live) gasUsed = ${rc!.gasUsed}`);
    expect(rc!.gasUsed).to.be.lessThan(6_000_000n);
    expect((await fx.swap.liveSwapIds()).length).to.equal(Number(maxLive)); // all still live, paid once each
  });
});
