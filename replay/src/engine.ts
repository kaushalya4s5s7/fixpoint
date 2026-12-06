import { mulberry32, type QuoteSide } from "@fixpoint/quant";
import { buildPerceptionInput, decideMm, recentHeadlines } from "@fixpoint/market-maker";
import { fusdToUnits, sha256Hex, unitsToFusd, wadToApr } from "@fixpoint/shared";
import { Book } from "./book";
import { passiveQuotes } from "./passive";
import { buildBenchmarkSeries, makeGrid } from "./series";
import { drawTakers, takerChoice } from "./takers";
import type { Perceiver } from "./tape";
import type { Headline, ReplayConfig, VenueSeries } from "./types";

const YEAR = 31_536_000;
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
export interface PeriodRow { i: number; ts: number; apr: number | null; status: string; passive: SideRow; agent: AgentRow }
export interface MmSummary { pnl: number; maxDrawdown: number; fills: number; volume: number; openAtEnd: number }
export interface ReplayResult {
  meta: { windowStart: string; windowEnd: string; periodSeconds: number; nPeriods: number; venues: string[]; dataHash: string; cfg: ReplayConfig };
  periods: PeriodRow[];
  summary: { passive: MmSummary; agent: MmSummary; agentMinusPassive: number };
  hash: string;
}
type Quotes = { receiver: QuoteSide | null; payer: QuoteSide | null };

/**
 * Passive LP vs the Fixpoint MM over the same benchmark series and the same seeded taker flow. The Fixpoint MM is the live
 * agent's `buildPerceptionInput` + `decideMm`, unchanged; `perceive` supplies the raw LLM output (tape, or a mock in tests).
 */
export async function runReplay(input: { venues: VenueSeries[]; headlines: Headline[]; cfg: ReplayConfig }, perceive: Perceiver): Promise<ReplayResult> {
  const { venues, headlines, cfg } = input;
  const P = cfg.periodSeconds, n = cfg.nPeriods, dt = P / YEAR;
  const tailEnd = cfg.windowEndS + (n + 1) * P; // quotes stop at windowEnd; settle until every swap has matured
  const series = buildBenchmarkSeries(venues, makeGrid(cfg.warmupStartS, tailEnd, P), cfg.bench, P);
  const rates = series.map((g) => g.apr);
  const heads = headlines.map((h) => ({ atS: h.ts, text: h.text }));

  const passive = new Book(), agent = new Book();
  const rngP = mulberry32(cfg.takerSeed), rngA = mulberry32(cfg.takerSeed);
  const history: number[] = [];
  // Contract pause state of the agent's FundingSwap. Only the agent itself pauses in the replay, so pausedByMm is true whenever
  // paused, and pausedSince is the replay time of its PAUSE (the live shell reads both from the PausedSet event).
  let paused = false, pausedSince: number | null = null;
  const rows: PeriodRow[] = [];

  for (const g of series) {
    passive.settle(g.i, g.apr, dt);
    agent.settle(g.i, g.apr, dt);
    if (g.apr !== null) history.push(g.apr);
    if (g.ts < cfg.windowStartS) continue;
    const quoting = g.ts < cfg.windowEndS;
    const fresh = g.apr !== null; // no posted rate this period → the contract is stale for both MMs

    // Passive LP
    const pq: Quotes = quoting && fresh
      ? passiveQuotes(history, { nPeriods: n, lookback: cfg.quote.lookback, halfSpread: cfg.passiveHalfSpread, size: cfg.quote.baseSize,
          inventory: passive.inventory(), inventoryPeriods: passive.notionalPeriods(), caps: cfg.caps, periodSeconds: P })
      : { receiver: null, payer: null };

    // Fixpoint MM: the live agent's perception input and decideMm, unchanged.
    const aq: Quotes = { receiver: null, payer: null };
    let info: Omit<AgentRow, keyof SideRow> = { decision: "-", regime: null, spreadMult: null, sizeMult: null, clamped: null, skip: null, paused };
    if (quoting) {
      const inv = agent.inventory();
      const facts = {
        recentRates: history.slice(-24), status: g.status, q: inv / cfg.caps.maxInventory,
        venues: g.venues.map((v) => ({ id: v.id, apr: v.apr, outlier: v.outlier, stale: v.stale })),
        headlines: recentHeadlines(heads, g.ts, cfg.headlineWindowS, 5),
      };
      const raw = await perceive(g.ts, buildPerceptionInput(facts));
      const d = decideMm({
        history, nowS: g.ts, lastPeriod: g.i, fresh,
        inventoryUnits: fusdToUnits(inv), notionalPeriodsUnits: fusdToUnits(agent.notionalPeriods()),
        maxInventoryUnits: fusdToUnits(cfg.caps.maxInventory), maxDv01Units: fusdToUnits(cfg.caps.maxDv01),
        chainPaused: paused, pausedSinceS: pausedSince, pausedByMm: paused, minPauseSeconds: cfg.minPauseSeconds, nPeriods: n, quoteTtlS: P,
        mmAddress: MM_ADDRESS, nonceBase: BigInt(g.i) * 10n, model: cfg.model, params: cfg.quote,
      }, raw);
      if (d.pauseAction === "pause") { paused = true; pausedSince = g.ts; }
      if (d.pauseAction === "unpause") { paused = false; pausedSince = null; }
      for (const q of d.quotes) {
        const side = { fixedApr: wadToApr(q.fixedAprWad), maxNotional: unitsToFusd(q.maxNotional) };
        if (q.side === 0) aq.receiver = side; else aq.payer = side;
      }
      const llm = d.decision.llm;
      const num = (x: unknown) => (typeof x === "number" ? x : null);
      const action = d.decision.action as { reason?: unknown };
      info = {
        decision: d.decision.decision, regime: llm?.regime ?? null,
        spreadMult: num(llm?.applied.spreadMultiplier), sizeMult: num(llm?.applied.sizeMultiplier),
        clamped: typeof d.decision.quant.clamped === "string" ? d.decision.quant.clamped : null,
        skip: d.decision.decision === "SKIP" && typeof action.reason === "string" ? action.reason : null,
        paused,
      };
    }

    // Same taker stream against both books. Each quote fills at most once (nonce). Draw k is taker account k (a fixed population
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
    const af = fill(agent, rngA, aq);

    rows.push({
      i: g.i, ts: g.ts, apr: g.apr, status: g.status,
      passive: { bid: nz(pq.receiver?.fixedApr), ask: nz(pq.payer?.fixedApr), inv: r6(passive.inventory()), pnl: r6(passive.cash), fills: pf },
      agent: { bid: nz(aq.receiver?.fixedApr), ask: nz(aq.payer?.fixedApr), inv: r6(agent.inventory()), pnl: r6(agent.cash), fills: af, ...info },
    });
  }

  const summarize = (b: Book, key: "passive" | "agent"): MmSummary => {
    let peak = 0, mdd = 0;
    for (const r of rows) { peak = Math.max(peak, r[key].pnl); mdd = Math.max(mdd, peak - r[key].pnl); }
    return { pnl: r6(b.cash), maxDrawdown: r6(mdd), fills: b.fills, volume: b.volume, openAtEnd: b.live().length };
  };
  const summary = { passive: summarize(passive, "passive"), agent: summarize(agent, "agent"), agentMinusPassive: r6(agent.cash - passive.cash) };
  const meta = {
    windowStart: new Date(cfg.windowStartS * 1000).toISOString(), windowEnd: new Date(cfg.windowEndS * 1000).toISOString(),
    periodSeconds: P, nPeriods: n, venues: venues.map((v) => v.id), dataHash: sha256Hex(venues), cfg,
  };
  return { meta, periods: rows, summary, hash: sha256Hex({ meta, periods: rows, summary }) };
}
