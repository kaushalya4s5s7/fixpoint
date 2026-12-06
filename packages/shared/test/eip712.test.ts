import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { QUOTE_TYPES, quoteDomain, quoteFromWire, quoteToWire, recoverQuoteSigner, type Quote } from "../src/eip712";

const q: Quote = { mm: "0x" + "11".repeat(20), side: 0, fixedAprWad: 95_000_000_000_000_000n, maxNotional: 10_000_000_000n,
  tenorPeriods: 12n, startPeriod: 100n, expiry: 1_765_000_060n, nonce: 7n };

describe("EIP-712 quote", () => {
  it("has the frozen type string", () => {
    expect(ethers.TypedDataEncoder.from(QUOTE_TYPES).encodeType("Quote")).toBe(
      "Quote(address mm,uint8 side,int256 fixedAprWad,uint256 maxNotional,uint64 tenorPeriods,uint64 startPeriod,uint64 expiry,uint256 nonce)");
  });
  it("round-trips through wire form", () => {
    expect(quoteFromWire(quoteToWire(q))).toEqual(q);
  });
  it("recovers the signer", async () => {
    const w = ethers.Wallet.createRandom();
    const domain = quoteDomain(296, "0x" + "22".repeat(20));
    const quote = { ...q, mm: w.address };
    const sig = await w.signTypedData(domain, QUOTE_TYPES, quote);
    expect(recoverQuoteSigner(domain, quote, sig)).toBe(w.address);
  });
});
