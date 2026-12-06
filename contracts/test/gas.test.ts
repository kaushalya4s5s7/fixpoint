import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { apr, quote, readyFixture, sign, U } from "./fixture";

describe("gas", () => {
  it("settle with MAX_LIVE (32) live swaps stays under 6 000 000 gas (Hedera per-tx limit is 15M)", async () => {
    const fx = await loadFixture(readyFixture);
    const maxLive = await fx.swap.MAX_LIVE();
    for (let i = 1n; i <= maxLive; i++) {
      const q = await quote(fx, { nonce: i });
      await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 10_000n * U, 1);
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
