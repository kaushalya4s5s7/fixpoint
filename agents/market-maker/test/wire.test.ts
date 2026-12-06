import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { encodeMessage, quoteDomain, quoteToWire, recoverQuoteSigner, signQuote } from "@fixpoint/shared";
import { decideMm, type MmState } from "../src/decide";

describe("decided quotes on the wire", () => {
  it("sign with EIP-712, recover to the MM, and encode as valid QUOTE messages", async () => {
    const wallet = ethers.Wallet.createRandom();
    const s: MmState = {
      history: Array.from({ length: 300 }, (_, i) => 0.1 + 0.02 * Math.sin(i / 7)), nowS: 1_765_000_000, lastPeriod: 5_883_333, fresh: true,
      inventoryUnits: 0n, notionalPeriodsUnits: 0n, maxInventoryUnits: 500_000n * 10n ** 6n, maxDv01Units: 50_000n, chainPaused: false,
      pausedSinceS: null, pausedByMm: false, minPauseSeconds: 600, nPeriods: 12, quoteTtlS: 60, mmAddress: wallet.address, nonceBase: 1_765_000_000_000_010n, model: "m",
      params: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 300, lookback: 540 },
    };
    const domain = quoteDomain(296, "0x" + "11".repeat(20));
    const d = decideMm(s, null);
    expect(d.quotes).toHaveLength(2);
    for (const q of d.quotes) {
      const sig = await signQuote(wallet, domain, q);
      expect(recoverQuoteSigner(domain, q, sig)).toBe(wallet.address);
      expect(encodeMessage({ v: 1, ts: 1, nonce: "abcd1234", kind: "QUOTE", agent: "market-maker", decisionSeq: 11, quote: quoteToWire(q), sig }).length).toBeLessThanOrEqual(1024);
    }
  });
});
