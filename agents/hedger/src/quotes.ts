import type { ethers } from "ethers";
import { quoteFromWire, recoverQuoteSigner, type Quote, type QuoteMsg, type TopicEntry } from "@fixpoint/shared";

export interface BestQuote { quote: Quote; sig: string; quoteSeq: bigint; decisionSeq: number }
export interface QuoteFilter {
  nowS: number; domain: ethers.TypedDataDomain; mm: string; lastPeriod: number; minTtlS: number;
  /** On-chain nonceUsed. Checked best-first, so a used top quote falls through to the next valid one. */
  isNonceUsed?: (nonce: bigint) => Promise<boolean>;
}

/** Highest-K RECEIVER quote that is signed by the MM, starts after the last posted period, has ≥ minTtlS left and an unused nonce. */
export async function bestReceiverQuote(entries: readonly TopicEntry[], o: QuoteFilter): Promise<BestQuote | null> {
  const valid: BestQuote[] = [];
  for (const e of entries) {
    if (e.msg?.kind !== "QUOTE") continue;
    const m = e.msg as QuoteMsg;
    const quote = quoteFromWire(m.quote);
    if (quote.side !== 0 || quote.expiry < BigInt(o.nowS + o.minTtlS) || quote.startPeriod <= BigInt(o.lastPeriod)) continue;
    if (quote.mm.toLowerCase() !== o.mm.toLowerCase()) continue;
    let signer: string;
    try { signer = recoverQuoteSigner(o.domain, quote, m.sig); } catch { continue; }
    if (signer.toLowerCase() !== o.mm.toLowerCase()) continue;
    valid.push({ quote, sig: m.sig, quoteSeq: e.seq, decisionSeq: m.decisionSeq });
  }
  // Highest K first; ties keep the earlier message (stable sort).
  valid.sort((a, b) => (b.quote.fixedAprWad > a.quote.fixedAprWad ? 1 : b.quote.fixedAprWad < a.quote.fixedAprWad ? -1 : 0));
  for (const v of valid) {
    if (o.isNonceUsed && (await o.isNonceUsed(v.quote.nonce))) continue;
    return v;
  }
  return null;
}
