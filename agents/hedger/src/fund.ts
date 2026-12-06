import { ethers } from "ethers";
import { pullFromTreasury, type Config } from "@fixpoint/shared";
import type { Client } from "@hashgraph/sdk";

const HTS_APPROVE_GAS = 1_000_000n;
const HTS_DEPOSIT_GAS = 1_500_000n;
const ERC20 = ["function approve(address,uint256) returns (bool)"];

/** D18: pull from the treasury under the HIP-336 allowance, approve the contract, deposit. Over-allowance is refused by the network. */
export async function topUpMargin(cfg: Config<"hedger">, client: Client, wallet: ethers.Wallet, swap: ethers.Contract, targetUnits: bigint): Promise<bigint> {
  const have: bigint = await swap.margin!(wallet.address);
  if (have >= targetUnits) return 0n;
  const need = targetUnits - have;
  const status = await pullFromTreasury(client, cfg.FUSD_TOKEN_ID, cfg.TREASURY_ID, cfg.HEDGER_ID, need);
  if (status !== "SUCCESS") throw new Error(`allowance pull failed: ${status}`);
  // HTS facade approve measured at ~771k gas on testnet (crux: GAS.small = 300k reverted INSUFFICIENT_GAS)
  await (await new ethers.Contract(cfg.FUSD_EVM_ADDRESS, ERC20, wallet).approve!(cfg.FUNDING_SWAP_ADDRESS, need, { gasLimit: HTS_APPROVE_GAS })).wait();
  await (await swap.deposit!(need, { gasLimit: HTS_DEPOSIT_GAS })).wait();
  return need;
}
