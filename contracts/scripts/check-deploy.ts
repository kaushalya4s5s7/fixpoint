import { ethers } from "hardhat";

async function main() {
  const swap = await ethers.getContractAt("FundingSwap", process.env.FUNDING_SWAP_ADDRESS!);
  const out = {
    owner: await swap.owner(), mm: await swap.mm(), benchmark: await swap.benchmark(), approver: await swap.approver(),
    collateral: await swap.collateral(), periodSeconds: await swap.periodSeconds(), caps: await swap.getCaps(),
    isFresh: await swap.isFresh(), liveSwaps: (await swap.liveSwapIds()).length,
  };
  console.log(out);
  const ok = out.mm.toLowerCase() === process.env.MM_EVM_ADDRESS!.toLowerCase() && out.isFresh === false;
  console.log(ok ? "DEPLOY OK (not fresh until the benchmark posts: fail-closed)" : "DEPLOY MISMATCH");
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
