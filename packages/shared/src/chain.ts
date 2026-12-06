import { AccountId, Client, PrivateKey, TokenId, TransactionId, TransferTransaction } from "@hashgraph/sdk";
import { ethers } from "ethers";
import abi from "./abi/IFundingSwap.json";

export const FUNDING_SWAP_ABI = abi as ethers.InterfaceAbi;
export const fundingSwapInterface = new ethers.Interface(FUNDING_SWAP_ABI);

export function hederaClient(accountId: string, keyHex: string): Client {
  const c = Client.forTestnet();
  c.setOperator(AccountId.fromString(accountId), PrivateKey.fromStringECDSA(keyHex.replace(/^0x/, "")));
  return c;
}

/** Pass the config's CHAIN_ID; it defaults to Hedera testnet (296) so existing two-argument callers are unchanged. */
export function evmWallet(keyHex: string, rpcUrl: string, chainId: number = 296): ethers.Wallet {
  return new ethers.Wallet("0x" + keyHex.replace(/^0x/, ""), new ethers.JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true }));
}

export function fundingSwap(address: string, runner: ethers.ContractRunner): ethers.Contract {
  return new ethers.Contract(address, FUNDING_SWAP_ABI, runner);
}

/** Hedera JSON-RPC estimates are unreliable, so every write sets gas explicitly. */
export const GAS = { open: 2_500_000n, postRate: 400_000n, settle: 4_000_000n, small: 300_000n } as const;

/** Decode a revert from a thrown ethers error into a custom-error name such as "StaleRate". */
export function revertName(err: unknown): string {
  const data = (err as { data?: string; info?: { error?: { data?: string } } })?.data ?? (err as any)?.info?.error?.data;
  if (typeof data === "string" && data.startsWith("0x")) {
    try { return fundingSwapInterface.parseError(data)?.name ?? "UnknownRevert"; } catch { /* fallthrough */ }
  }
  return (err as Error)?.message?.match(/reverted with custom error '(\w+)/)?.[1] ?? "UnknownRevert";
}

/** D18: the hedger, as spender, pulls fUSD from the treasury under its HIP-336 allowance. The network rejects anything above it. */
export async function pullFromTreasury(hedgerClient: Client, tokenId: string, treasuryId: string, hedgerId: string, units: bigint): Promise<string> {
  const tx = await new TransferTransaction()
    .addApprovedTokenTransfer(TokenId.fromString(tokenId), AccountId.fromString(treasuryId), -Number(units))
    .addTokenTransfer(TokenId.fromString(tokenId), AccountId.fromString(hedgerId), Number(units))
    .setTransactionId(TransactionId.generate(AccountId.fromString(hedgerId)))
    .execute(hedgerClient);
  const receipt = await tx.getReceipt(hedgerClient);
  return receipt.status.toString();
}
