import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { quoteDomain, quoteToWire, signQuote, type Quote } from "@fixpoint/shared";
import { bestReceiverQuote } from "../src/quotes";

const mm = ethers.Wallet.createRandom();
const domain = quoteDomain(296, "0x" + "22".repeat(20));
const NOW = 1_765_000_000;
const q = (over: Partial<Quote>): Quote => ({ mm: mm.address, side: 0, fixedAprWad: 10n ** 17n, maxNotional: 10n ** 10n, tenorPeriods: 12n, startPeriod: 101n, expiry: BigInt(NOW + 60), nonce: 1n, ...over });
async function entry(quote: Quote, seq: bigint, signer: ethers.HDNodeWallet = mm) {
  return { seq, consensusTs: `${NOW}.0`, payer: "0.0.1", msg: { v: 1, ts: 0, nonce: "n", kind: "QUOTE", agent: "market-maker", decisionSeq: 5, quote: quoteToWire(quote), sig: await signQuote(signer, domain, quote) } } as any;
}

describe("bestReceiverQuote", () => {
  it("picks the highest fixed rate among valid RECEIVER quotes", async () => {
    const es = [await entry(q({ fixedAprWad: 9n * 10n ** 16n, nonce: 1n }), 1n), await entry(q({ fixedAprWad: 11n * 10n ** 16n, nonce: 2n }), 2n), await entry(q({ side: 1, fixedAprWad: 5n * 10n ** 17n, nonce: 3n }), 3n)];
    const b = await bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10 });
    expect(b).toMatchObject({ quoteSeq: 2n, decisionSeq: 5 });
    expect(b!.quote.fixedAprWad).toBe(11n * 10n ** 16n);
  });
  it("rejects expired, too-soon-expiring, stale-start, wrong-signer quotes", async () => {
    const other = ethers.Wallet.createRandom();
    const es = [
      await entry(q({ expiry: BigInt(NOW - 1), nonce: 1n }), 1n),
      await entry(q({ expiry: BigInt(NOW + 5), nonce: 2n }), 2n),
      await entry(q({ startPeriod: 100n, nonce: 3n }), 3n),
      await entry(q({ nonce: 4n }), 4n, other),
    ];
    expect(await bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10 })).toBeNull();
  });
  it("rejects a quote claiming another MM, a malformed signature, and non-QUOTE / undecodable entries", async () => {
    const other = ethers.Wallet.createRandom();
    const good = await entry(q({ nonce: 7n }), 7n);
    const es = [
      await entry(q({ mm: other.address, nonce: 5n }), 5n, other),
      { ...good, seq: 6n, msg: { ...good.msg, sig: "0x" + "00".repeat(65) } },
      { seq: 8n, consensusTs: `${NOW}.0`, payer: "0.0.1", msg: null },
      { seq: 9n, consensusTs: `${NOW}.0`, payer: "0.0.1", msg: { kind: "RATE" } },
    ] as any[];
    expect(await bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10 })).toBeNull();
  });
  it("accepts a quote starting right after the last posted period (startPeriod == lastPeriod + 1)", async () => {
    const b = await bestReceiverQuote([await entry(q({ startPeriod: 101n }), 1n)], { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10 });
    expect(b?.quoteSeq).toBe(1n);
  });
  it("skips quotes whose nonce is already used on-chain and falls back to the next best", async () => {
    const es = [await entry(q({ fixedAprWad: 9n * 10n ** 16n, nonce: 1n }), 1n), await entry(q({ fixedAprWad: 11n * 10n ** 16n, nonce: 2n }), 2n)];
    const checked: bigint[] = [];
    const isNonceUsed = async (n: bigint) => { checked.push(n); return n === 2n; };
    const b = await bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10, isNonceUsed });
    expect(b?.quote.nonce).toBe(1n);
    expect(checked).toEqual([2n, 1n]); // best first, stops at the first unused
    expect(await bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10, isNonceUsed: async () => true })).toBeNull();
  });
  it("a failing nonce lookup fails closed (throws, so the tick takes no action)", async () => {
    const es = [await entry(q({ nonce: 1n }), 1n)];
    await expect(bestReceiverQuote(es, { nowS: NOW, domain, mm: mm.address, lastPeriod: 100, minTtlS: 10, isNonceUsed: async () => { throw new Error("rpc"); } })).rejects.toThrow();
  });
});
