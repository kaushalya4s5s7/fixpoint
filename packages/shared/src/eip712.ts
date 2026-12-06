import { ethers } from "ethers";
import type { QuoteWire } from "./schemas";

/** Must match FundingSwap.QUOTE_TYPEHASH and its EIP712("Fixpoint","1") constructor. */
export const QUOTE_TYPES = {
  Quote: [
    { name: "mm", type: "address" },
    { name: "side", type: "uint8" },
    { name: "fixedAprWad", type: "int256" },
    { name: "maxNotional", type: "uint256" },
    { name: "tenorPeriods", type: "uint64" },
    { name: "startPeriod", type: "uint64" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
} as const satisfies Record<string, ethers.TypedDataField[]>;

export const SIDE_RECEIVER = 0 as const; // taker receives fixed (hedger), MM pays fixed
export const SIDE_PAYER = 1 as const;

export interface Quote {
  mm: string;
  side: 0 | 1;
  fixedAprWad: bigint;
  maxNotional: bigint;
  tenorPeriods: bigint;
  startPeriod: bigint;
  expiry: bigint;
  nonce: bigint;
}

export function quoteDomain(chainId: number | bigint, verifyingContract: string): ethers.TypedDataDomain {
  return { name: "Fixpoint", version: "1", chainId, verifyingContract };
}

export function quoteToWire(q: Quote): QuoteWire {
  return { mm: q.mm, side: q.side, fixedAprWad: q.fixedAprWad.toString(), maxNotional: q.maxNotional.toString(),
    tenorPeriods: Number(q.tenorPeriods), startPeriod: Number(q.startPeriod), expiry: Number(q.expiry), nonce: q.nonce.toString() };
}

export function quoteFromWire(w: QuoteWire): Quote {
  return { mm: w.mm, side: w.side, fixedAprWad: BigInt(w.fixedAprWad), maxNotional: BigInt(w.maxNotional),
    tenorPeriods: BigInt(w.tenorPeriods), startPeriod: BigInt(w.startPeriod), expiry: BigInt(w.expiry), nonce: BigInt(w.nonce) };
}

export async function signQuote(wallet: ethers.Signer, domain: ethers.TypedDataDomain, q: Quote): Promise<string> {
  return wallet.signTypedData(domain, QUOTE_TYPES, q);
}

export function recoverQuoteSigner(domain: ethers.TypedDataDomain, q: Quote, sig: string): string {
  return ethers.verifyTypedData(domain, QUOTE_TYPES, q, sig);
}
