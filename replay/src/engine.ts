import { mulberry32, type QuoteSide } from "@fixpoint/quant";
import { buildPerceptionInput, decideMm, recentHeadlines } from "@fixpoint/market-maker";
import { fusdToUnits, sha256Hex, unitsToFusd, wadToApr } from "@fixpoint/shared";
import { Book } from "./book";
import { passiveQuotes } from "./passive";
import { buildBenchmarkSeries, makeGrid } from "./series";
import { drawTakers, takerChoice } from "./takers";
import { alwaysWidePerceiver, mockCalmPerceiver, type Perceiver } from "./tape";
import type { Headline, ReplayConfig, VenueSeries } from "./types";

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const nz = (x: number | null | undefined) => (x === null || x === undefined ? null : r6(x));
const MM_ADDRESS = "0x" + "00".repeat(20);

export interface SideRow { bid: number | null; ask: number | null; inv: number; pnl: number; fills: number }
export interface AgentRow extends SideRow {
  decision: string; regime: string | null; spreadMult: number | null; sizeMult: number | null; clamped: string | null;
  /** SKIP reason (decideMm `action.reason`), else null. */
  skip: string | null;
  /** Contract paused() after this period's decision (an MM pause). */
  paused: boolean;
}
export interface PeriodRow {
  i: number; ts: number; apr: number | null; status: string;
  /** Contract isFresh() at this period's decision time: a posted rate within staleAfter. Gates the passive LP (D30 amendment). */
  contractFresh: boolean;
  passive: SideRow; agent: AgentRow;
}
export interface MmSummary { pnl: number; maxDrawdown: number; fills: number; volume: number; openAtEnd: number }
/**
 * D30 PnL decomposition, whole fUSD, all books from one run (one hash). Two passive books share the quoting rule and differ only in
 * when they may quote: `passiveIsFreshPnl` quotes whenever the contract accepts opens (the headline baseline), and
 * `passiveNoPostNoTradePnl` quotes only in periods with a posted rate, as the agent does. Then:
 * - failClosedCost = passive(isFresh) − passive(no post, no trade): what the fail-closed rule (rule 3) costs, measured on the passive.
 * - quantSkewSigma = quant-only − passive(no post, no trade): A–S skew, caps and the σ path, with the same freshness rule on both.
 * - llmContribution = tape − quant-only.
 * - agentAlwaysWide*: the agent with a constant ×2.5 spread / ×0.5 size perceiver (no LLM; the tape's most common answer, not
 *   tuned), on its own taker stream. llmTimingOverAlwaysWide = tape − always-wide: what the LLM's timing adds over widening all
 *   the time. Most of llmContribution is spread width, which price-insensitive noise takers make nearly free (README "Result").
 * So agent − passive(isFresh) = quantSkewSigma + llmContribution − failClosedCost. With no LLM perceiver (mock run) the tape line
 * and llmContribution are null (and agent = quant-only).
 */
export interface Decomposition {
  passiveIsFreshPnl: number; passiveNoPostNoTradePnl: number; failClosedCost: number; quantSkewSigma: number;
  agentQuantOnlyPnl: number; agentTapePnl: number | null; llmContribution: number | null;
  agentAlwaysWidePnl: number; agentAlwaysWideMaxDrawdown: number; llmTimingOverAlwaysWide: number | null;
}
export interface ReplayResult {
  meta: { windowStart: string; windowEnd: string; periodSeconds: number; nPeriods: number; venues: string[]; dataHash: string; cfg: ReplayConfig };
  periods: PeriodRow[];
  summary: { passive: MmSummary; agent: MmSummary; agentMinusPassive: number; decomposition: Decomposition };
  hash: string;
}
type Quotes = { receiver: QuoteSide | null; payer: QuoteSide | null };
type Info = Omit<AgentRow, keyof SideRow>;
type Facts = Parameters<typeof buildPerceptionInput>[0];

/**
 * One Fixpoint MM: its own book, its own copy of the taker stream, and the contract's pause state of its FundingSwap. Only the
 * agent itself pauses in the replay, so pausedByMm is true whenever paused, and pausedSince is the replay time of its PAUSE (the
 * live shell reads both from the PausedSet event).
 */
function makeAgent(perceive: Perceiver, cfg: ReplayConfig) {
  const book = new Book(), rng = mulberry32(cfg.takerSeed);
  let paused = false, pausedSince: number | null = null;
  const idle = (): Info => ({ decision: "-", regime: null, spreadMult: null, sizeMult: null, clamped: null, skip: null, paused });
  const step = async (g: { i: number; ts: number }, history: number[], fresh: boolean, facts: Omit<Facts, "q">): Promise<{ quotes: Quotes; info: Info }> => {
    const inv = book.inventory();
    const raw = await perceive(g.ts, buildPerceptionInput({ ...facts, q: inv / cfg.caps.maxInventory }));
    const d = decideMm({
      history, nowS: g.ts, lastPeriod: g.i, fresh,
      inventoryUnits: fusdToUnits(inv), notionalPeriodsUnits: fusdToUnits(book.notionalPeriods()),
      maxInventoryUnits: fusdToUnits(cfg.caps.maxInventory), maxDv01Units: fusdToUnits(cfg.caps.maxDv01),
      chainPaused: paused, pausedSinceS: pausedSince, pausedByMm: paused, minPauseSeconds: cfg.minPauseSeconds, nPeriods: cfg.nPeriods,
      quoteTtlS: cfg.quoteTtlS, mmAddress: MM_ADDRESS, nonceBase: BigInt(g.i) * 10n, model: cfg.model, params: cfg.quote,
    }, raw);
    if (d.pauseAction === "pause") { paused = true; pausedSince = g.ts; }
    if (d.pauseAction === "unpause") { paused = false; pausedSince = null; }
    const quotes: Quotes = { receiver: null, payer: null };
    for (const q of d.quotes) {
      const side = { fixedApr: wadToApr(q.fixedAprWad), maxNotional: unitsToFusd(q.maxNotional) };
      if (q.side === 0) quotes.receiver = side; else quotes.payer = side;
    }
    const llm = d.decision.llm;
    const num = (x: unknown) => (typeof x === "number" ? x : null);
    const action = d.decision.action as { reason?: unknown };
    return {
      quotes,
      info: {
        decision: d.decision.decision, regime: llm?.regime ?? null,
        spreadMult: num(llm?.applied.spreadMultiplier), sizeMult: num(llm?.applied.sizeMultiplier),
        clamped: typeof d.decision.quant.clamped === "string" ? d.decision.quant.clamped : null,
        skip: d.decision.decision === "SKIP" && typeof action.reason === "string" ? action.reason : null,
        paused,
      },
    };
  };
  return { book, rng, step, idle };
}

/**
 * Passive LP vs the Fixpoint MM over the same benchmark series and the same seeded taker flow. The Fixpoint MM is the live
 * agent's `buildPerceptionInput` + `decideMm`, unchanged. `perceive` supplies the raw LLM output (the tape, or a stand-in in
 * tests); null means no LLM: the agent runs on the quant core alone (`mockCalmPerceiver`). With a perceiver, a second, quant-only
 * agent runs alongside on its own book and taker stream; an old-rule passive always does. Both feed only the D30 decomposition
 * (they are not in the per-period rows).
 */
export async function runReplay(input: { venues: VenueSeries[]; headlines: Headline[]; cfg: ReplayConfig }, perceive: Perceiver | null): Promise<ReplayResult> {
  const { venues, headlines, cfg } = input;
  const P = cfg.periodSeconds, n = cfg.nPeriods;
  const tailEnd = cfg.windowEndS + (n + 1) * P; // quotes stop at windowEnd; settle until every swap has matured
  const series = buildBenchmarkSeries(venues, makeGrid(cfg.warmupStartS, tailEnd, P), cfg.bench, P);
  const rates = series.map((g) => g.apr);
  const heads = headlines.map((h) => ({ atS: h.ts, text: h.text }));

  const passive = new Book(), rngP = mulberry32(cfg.takerSeed);
  // The passive under the old "no post, no trade" rule (the agent's freshness rule), for failClosedCost. Own stream, same seed.
  const passiveOld = new Book(), rngPO = mulberry32(cfg.takerSeed);
  const agent = makeAgent(perceive ?? mockCalmPerceiver, cfg);
  const quantOnly = perceive === null ? null : makeAgent(mockCalmPerceiver, cfg);
  const alwaysWide = makeAgent(alwaysWidePerceiver, cfg);
  let widePeak = 0, wideMdd = 0; // same drawdown rule as summarize(), over the same rows
  const books = [passive, passiveOld, agent.book, alwaysWide.book, ...(quantOnly ? [quantOnly.book] : [])];
  const history: number[] = [];
  const rows: PeriodRow[] = [];
  let lastPostS: number | null = null; // postedAt of the contract's last posted period (posts land on the grid time)

  for (const g of series) {
    for (const b of books) b.settle(g.i, g.apr, P);
    if (g.apr !== null) { history.push(g.apr); lastPostS = g.ts; }
    if (g.ts < cfg.windowStartS) continue;
    const quoting = g.ts < cfg.windowEndS;
    // D30 amendment, conservative against the agent. The agent keeps its fail-closed rule (rule 3): no posted rate this period →
    // decideMm SKIPs "stale-rate". The passive LP is a naive baseline that quotes whenever the contract would accept an open, i.e.
    // FundingSwap.isFresh(): now − postedAt(last posted period) ≤ staleAfter (2 periods), so it keeps quoting through a short
    // DEGRADED or JUMP_PENDING gap. A period with no post pays nothing for either book (Book.settle).
    const fresh = g.apr !== null;
    const contractFresh = lastPostS !== null && g.ts - lastPostS <= cfg.staleAfterS;

    // Passive LP (D30): the agent's calm, flat A–S half-spread around theo; no skew, no LLM, no pause.
    const pq: Quotes = quoting && contractFresh
      ? passiveQuotes(history, { nPeriods: n, params: cfg.quote, inventory: passive.inventory(), inventoryPeriods: passive.notionalPeriods(), caps: cfg.caps })
      : { receiver: null, payer: null };
    const poq: Quotes = quoting && fresh
      ? passiveQuotes(history, { nPeriods: n, params: cfg.quote, inventory: passiveOld.inventory(), inventoryPeriods: passiveOld.notionalPeriods(), caps: cfg.caps })
      : { receiver: null, payer: null };

    // Fixpoint MM(s): the live agent's perception input and decideMm, unchanged.
    const facts = {
      recentRates: history.slice(-24), status: g.status,
      venues: g.venues.map((v) => ({ id: v.id, apr: v.apr, outlier: v.outlier, stale: v.stale })),
      headlines: recentHeadlines(heads, g.ts, cfg.headlineWindowS, 5),
    };
    const a = quoting ? await agent.step(g, history, fresh, facts) : { quotes: { receiver: null, payer: null }, info: agent.idle() };
    const qo = quoting && quantOnly ? await quantOnly.step(g, history, fresh, facts) : null;
    const aw = quoting ? await alwaysWide.step(g, history, fresh, facts) : null;

    // Same taker stream against every book. Each quote fills at most once (nonce). Draw k is taker account k (a fixed population
    // of cfg.takers.perPeriod accounts), so the contract's 8-live-swaps-per-taker limit applies as it would on-chain.
    const future = Array.from({ length: n }, (_, k) => rates[g.i + 1 + k] ?? null);
    const fill = (book: Book, rng: () => number, q: Quotes) => {
      const live = { ...q };
      let fills = 0;
      drawTakers(rng, cfg.takers).forEach((d, taker) => {
        const side = takerChoice(d, live, future);
        if (side === null) return;
        const quote = side === 0 ? live.receiver! : live.payer!;
        const notional = Math.min(quote.maxNotional, cfg.takers.notional);
        if (!book.canOpen(side, notional, n, cfg.caps, P, taker)) return; // contract revert: caps, MIN_NOTIONAL, TooManySwaps
        book.open({ side, notional, K: quote.fixedApr, start: g.i + 1, tenor: n, taker });
        fills++;
        if (side === 0) live.receiver = null; else live.payer = null;
      });
      return fills;
    };
    const pf = fill(passive, rngP, pq);
    fill(passiveOld, rngPO, poq);
    const af = fill(agent.book, agent.rng, a.quotes);
    if (quantOnly) fill(quantOnly.book, quantOnly.rng, qo ? qo.quotes : { receiver: null, payer: null });
    fill(alwaysWide.book, alwaysWide.rng, aw ? aw.quotes : { receiver: null, payer: null });
    const wp = r6(alwaysWide.book.cash);
    widePeak = Math.max(widePeak, wp); wideMdd = Math.max(wideMdd, widePeak - wp);

    rows.push({
      i: g.i, ts: g.ts, apr: g.apr, status: g.status, contractFresh,
      passive: { bid: nz(pq.receiver?.fixedApr), ask: nz(pq.payer?.fixedApr), inv: r6(passive.inventory()), pnl: r6(passive.cash), fills: pf },
      agent: { bid: nz(a.quotes.receiver?.fixedApr), ask: nz(a.quotes.payer?.fixedApr), inv: r6(agent.book.inventory()), pnl: r6(agent.book.cash), fills: af, ...a.info },
    });
  }

  const summarize = (b: Book, key: "passive" | "agent"): MmSummary => {
    let peak = 0, mdd = 0;
    for (const r of rows) { peak = Math.max(peak, r[key].pnl); mdd = Math.max(mdd, peak - r[key].pnl); }
    return { pnl: r6(b.cash), maxDrawdown: r6(mdd), fills: b.fills, volume: b.volume, openAtEnd: b.live().length };
  };
  const qoCash = (quantOnly ?? agent).book.cash;
  const decomposition: Decomposition = {
    passiveIsFreshPnl: r6(passive.cash), passiveNoPostNoTradePnl: r6(passiveOld.cash),
    failClosedCost: r6(passive.cash - passiveOld.cash), quantSkewSigma: r6(qoCash - passiveOld.cash),
    agentQuantOnlyPnl: r6(qoCash), agentTapePnl: quantOnly ? r6(agent.book.cash) : null,
    llmContribution: quantOnly ? r6(agent.book.cash - qoCash) : null,
    agentAlwaysWidePnl: r6(alwaysWide.book.cash), agentAlwaysWideMaxDrawdown: r6(wideMdd),
    llmTimingOverAlwaysWide: quantOnly ? r6(agent.book.cash - alwaysWide.book.cash) : null,
  };
  const summary = { passive: summarize(passive, "passive"), agent: summarize(agent.book, "agent"), agentMinusPassive: r6(agent.book.cash - passive.cash), decomposition };
  const meta = {
    windowStart: new Date(cfg.windowStartS * 1000).toISOString(), windowEnd: new Date(cfg.windowEndS * 1000).toISOString(),
    periodSeconds: P, nPeriods: n, venues: venues.map((v) => v.id), dataHash: sha256Hex(venues), cfg,
  };
  return { meta, periods: rows, summary, hash: sha256Hex({ meta, periods: rows, summary }) };
}
