import type { ethers } from "ethers";
import { quoteFromWire, recoverQuoteSigner, type Quote, type QuoteMsg, type TopicEntry } from "@fixpoint/shared";

export interface BestQuote { quote: Quote; sig: string; quoteSeq: bigint; decisionSeq: number }

/** Highest-K RECEIVER quote that is signed by the MM, starts after the last posted period, and has ≥ minTtlS left. */
export async function bestReceiverQuote(entries: readonly TopicEntry[], o: { nowS: number; domain: ethers.TypedDataDomain; mm: string; lastPeriod: number; minTtlS: number }): Promise<BestQuote | null> {
  let best: BestQuote | null = null;
  for (const e of entries) {
    if (e.msg?.kind !== "QUOTE") continue;
    const m = e.msg as QuoteMsg;
    const quote = quoteFromWire(m.quote);
    if (quote.side !== 0 || quote.expiry < BigInt(o.nowS + o.minTtlS) || quote.startPeriod <= BigInt(o.lastPeriod)) continue;
    if (quote.mm.toLowerCase() !== o.mm.toLowerCase()) continue;
    let signer: string;
    try { signer = recoverQuoteSigner(o.domain, quote, m.sig); } catch { continue; }
    if (signer.toLowerCase() !== o.mm.toLowerCase()) continue;
    if (!best || quote.fixedAprWad > best.quote.fixedAprWad) best = { quote, sig: m.sig, quoteSeq: e.seq, decisionSeq: m.decisionSeq };
  }
  return best;
}
