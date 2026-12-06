import type { ContractEvent, DecisionMsg, QuoteMsg, RateMsg, TopicEntry } from "@fixpoint/shared";
import { evmTxLink, hashscanTx, topicMsgLink } from "./links";
import type { DecisionView, EventView, FeedView, QuoteView, RateView, RefusalView } from "./types";

export interface RawFeed {
  mirror: string;
  topics: { rate: string; quotes: string; decisions: string; news: string };
  rate: TopicEntry[]; quotes: TopicEntry[]; decisions: TopicEntry[]; news: TopicEntry[];
  events: ContractEvent[];
  chain: { fresh: boolean; lastPeriod: bigint; paused: boolean; liveSwaps: number; mmInventory: bigint } | null;
}

const num = (x: unknown) => (typeof x === "bigint" ? Number(x) : x);
const plain = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, num(v)]));

function rateView(e: TopicEntry, raw: RawFeed): RateView {
  const m = e.msg as RateMsg;
  return { seq: Number(e.seq), ts: e.consensusTs, period: m.period, apr: m.aprBenchmark, status: m.status,
    venues: m.venues.map((v) => ({ id: v.id, apr: v.apr, ageS: v.ageS, outlier: v.outlier, stale: v.stale })), link: topicMsgLink(raw.mirror, raw.topics.rate, e.seq) };
}
function decisionView(e: TopicEntry, raw: RawFeed): DecisionView {
  const m = e.msg as DecisionMsg;
  return {
    seq: Number(e.seq), ts: e.consensusTs, agent: m.agent, decision: m.decision,
    regime: m.llm?.regime ?? null, fallback: m.llm?.fallback ?? false, reason: m.llm?.reason ?? null,
    proposed: m.llm?.proposed ?? {}, applied: m.llm?.applied ?? {}, clamped: (m.quant.clamped as string | null) ?? null,
    quant: m.quant, action: m.action, failedChecks: m.policy.checks.filter((c) => !c.ok).map((c) => c.name),
    link: topicMsgLink(raw.mirror, raw.topics.decisions, e.seq),
  };
}
function eventView(ev: ContractEvent, mirror: string): EventView {
  const a = plain(ev.args);
  const summary =
    ev.name === "Opened" ? `#${a.id} ${a.takerSide === 0 ? "RECEIVER" : "PAYER"} ${(Number(a.notional) / 1e6).toLocaleString("en-US")} fUSD @ ${(Number(a.fixedAprWad) / 1e18 * 100).toFixed(2)}% (decision #${a.decisionSeq})`
    : ev.name === "RatePosted" ? `period ${a.period} ${(Number(a.aprWad) / 1e18 * 100).toFixed(2)}% (RATE #${a.hcsSeq}${a.jumpConfirmed ? ", jump" : ""})`
    : ev.name === "PausedSet" ? `${a.paused ? "paused" : "unpaused"} (decision #${a.decisionSeq})`
    : ev.name === "LargeApproved" ? `human approved ${(Number(a.maxNotional) / 1e6).toLocaleString("en-US")} fUSD (decision #${a.decisionSeq})`
    : JSON.stringify(a, (_k, v) => (typeof v === "bigint" ? v.toString() : v)); // other events (CapsSet tuple, Deposited, …) can nest bigints
  return { name: ev.name, ts: ev.timestamp, summary, link: evmTxLink(mirror, ev.txHash), hashscan: hashscanTx(ev.timestamp) };
}

export const rateViews = (raw: RawFeed): RateView[] => raw.rate.filter((e) => e.msg?.kind === "RATE").map((e) => rateView(e, raw));

export function buildFeed(raw: RawFeed, mock: boolean): FeedView {
  const decs = raw.decisions.filter((e) => e.msg?.kind === "DECISION").map((e) => decisionView(e, raw));
  const quotes: QuoteView[] = raw.quotes.filter((e) => e.msg?.kind === "QUOTE").map((e) => {
    const m = e.msg as QuoteMsg;
    return { seq: Number(e.seq), ts: e.consensusTs, side: m.quote.side === 0 ? "RECEIVER" : "PAYER", apr: Number(m.quote.fixedAprWad) / 1e18,
      size: Number(m.quote.maxNotional) / 1e6, expiry: m.quote.expiry, decisionSeq: m.decisionSeq, link: topicMsgLink(raw.mirror, raw.topics.quotes, e.seq) };
  });
  const rates = rateViews(raw);
  const refusals: RefusalView[] = [];
  for (const d of decs) {
    if (d.clamped) for (const f of d.clamped.split(",")) refusals.push({ ts: d.ts, source: d.agent, what: `LLM clamped ${f} ${d.proposed[f]} → ${d.applied[f]}`, link: d.link });
    if (d.decision === "SKIP" && d.failedChecks.length) refusals.push({ ts: d.ts, source: d.agent, what: `SKIP: ${d.failedChecks.join(", ")}`, link: d.link });
    if (d.fallback) refusals.push({ ts: d.ts, source: d.agent, what: "LLM unavailable → cautious default", link: d.link });
  }
  for (const r of rates) {
    for (const v of r.venues.filter((v) => v.outlier)) refusals.push({ ts: r.ts, source: "benchmark", what: `${v.id} flagged outlier (${(v.apr * 100).toFixed(0)}% APR)`, link: r.link });
    if (r.status === "DEGRADED") refusals.push({ ts: r.ts, source: "benchmark", what: "DEGRADED: < 3 venues, no postRate", link: r.link });
  }
  refusals.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  return {
    mock, asOf: new Date().toISOString(),
    rate: rates.at(-1) ?? null,
    rateHistory: rates.filter((r) => r.apr !== null && r.status !== "JUMP_PENDING").map((r) => ({ period: r.period, apr: r.apr! })),
    mm: decs.filter((d) => d.agent === "market-maker").at(-1) ?? null,
    hedger: decs.filter((d) => d.agent === "hedger").at(-1) ?? null,
    decisions: decs.slice(-30).reverse(),
    quotes: quotes.slice(-6).reverse(),
    events: raw.events.slice(-30).reverse().map((e) => eventView(e, raw.mirror)),
    chain: raw.chain && { fresh: raw.chain.fresh, lastPeriod: Number(raw.chain.lastPeriod), paused: raw.chain.paused, liveSwaps: raw.chain.liveSwaps, mmInventory: Number(raw.chain.mmInventory) / 1e6 },
    refusals: refusals.slice(0, 30),
  };
}
