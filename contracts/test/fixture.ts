import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

export const WAD = 10n ** 18n;
export const U = 10n ** 6n; // fUSD base units
export const PERIOD = 300n;
export const YEAR = 31_536_000n;
export const MIN_NOTIONAL = 100n * U; // D27
export const apr = (x: number) => BigInt(Math.round(x * 1e9)) * 10n ** 9n;

export const CAPS = {
  maxInventoryNotional: 2_000_000n * U,
  maxDv01: 30_000n,
  maxJumpWad: apr(0.5),
  staleAfter: 600n,
  stressMoveWad: apr(0.5),
  largeNotional: 500_000n * U,
};

/** Must equal packages/shared/src/eip712.ts QUOTE_TYPES (pinned by the typehash test). */
export const QUOTE_TYPES = {
  Quote: [
    { name: "mm", type: "address" }, { name: "side", type: "uint8" }, { name: "fixedAprWad", type: "int256" },
    { name: "maxNotional", type: "uint256" }, { name: "tenorPeriods", type: "uint64" }, { name: "startPeriod", type: "uint64" },
    { name: "expiry", type: "uint64" }, { name: "nonce", type: "uint256" },
  ],
};

export async function deployFixture() {
  const signers = await ethers.getSigners();
  const [owner, bench, mm, taker, approver, other] = signers;
  const extra = signers.slice(6, 10); // more funded takers (D27 per-taker live limit)
  const token = await (await ethers.getContractFactory("MockFUSD")).deploy();
  const swap = await (await ethers.getContractFactory("FundingSwap")).deploy(
    await token.getAddress(), bench!.address, mm!.address, approver!.address, PERIOD, CAPS);
  const swapAddr = await swap.getAddress();
  for (const s of [mm!, taker!, other!, ...extra]) {
    await token.mint(s.address, 10_000_000n * U);
    await token.connect(s).approve(swapAddr, ethers.MaxUint256);
  }
  const domain = { name: "Fixpoint", version: "1", chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: swapAddr };
  return { owner: owner!, bench: bench!, mm: mm!, taker: taker!, approver: approver!, other: other!, extra, token, swap, domain };
}

export type Fx = Awaited<ReturnType<typeof deployFixture>>;

export async function quote(fx: Fx, over: Partial<Record<string, unknown>> = {}) {
  const now = BigInt(await time.latest());
  return {
    mm: fx.mm.address, side: 0, fixedAprWad: apr(0.10), maxNotional: 1_000_000n * U,
    tenorPeriods: 12n, startPeriod: 101n, expiry: now + 60n, nonce: 1n, ...over,
  };
}

export async function sign(fx: Fx, q: Awaited<ReturnType<typeof quote>>, signer = fx.mm) {
  return signer.signTypedData(fx.domain, QUOTE_TYPES, q);
}

/** Post period 100 at 5% APR and fund both sides with 1M fUSD margin. Ready to open a swap starting at 101. */
export async function readyFixture() {
  const fx = await deployFixture();
  await fx.swap.connect(fx.bench).postRate(100, apr(0.05), 1);
  await fx.swap.connect(fx.mm).deposit(1_000_000n * U);
  await fx.swap.connect(fx.taker).deposit(1_000_000n * U);
  return fx;
}
