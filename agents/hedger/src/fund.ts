import { ethers } from "ethers";
import { GAS, pullFromTreasury, type Config } from "@fixpoint/shared";
import type { Client } from "@hashgraph/sdk";

const ERC20 = ["function approve(address,uint256) returns (bool)"];

/** D18: pull from the treasury under the HIP-336 allowance, approve the contract, deposit. Over-allowance is refused by the network. */
export async function topUpMargin(cfg: Config<"hedger">, client: Client, wallet: ethers.Wallet, swap: ethers.Contract, targetUnits: bigint): Promise<bigint> {
  const have: bigint = await swap.margin!(wallet.address);
  if (have >= targetUnits) return 0n;
  const need = targetUnits - have;
  const status = await pullFromTreasury(client, cfg.FUSD_TOKEN_ID, cfg.TREASURY_ID, cfg.HEDGER_ID, need);
  if (status !== "SUCCESS") throw new Error(`allowance pull failed: ${status}`);
  await (await new ethers.Contract(cfg.FUSD_EVM_ADDRESS, ERC20, wallet).approve!(cfg.FUNDING_SWAP_ADDRESS, need, { gasLimit: GAS.small })).wait();
  await (await swap.deposit!(need, { gasLimit: GAS.small * 3n })).wait();
  return need;
}
