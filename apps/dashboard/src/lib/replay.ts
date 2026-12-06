/** The subset of W6's `replay/results/oct2025.json` (ReplayResult) the replay tab reads. */
export interface ReplaySide { bid: number | null; ask: number | null; inv: number; pnl: number; fills: number }
export interface ReplayPeriod {
  i: number; ts: number; apr: number | null; status: string;
  passive: ReplaySide;
  agent: ReplaySide & { decision: string; regime: string | null; spreadMult: number | null; sizeMult: number | null; clamped: string | null };
}
export interface ReplaySummarySide { pnl: number; maxDrawdown: number; fills: number; volume: number; openAtEnd: number }
/** W6 D30 decomposition (`summary.decomposition`). Optional: older results files and the mock do not carry it. */
export interface ReplayDecomposition {
  passiveIsFreshPnl: number; passiveNoPostNoTradePnl: number; failClosedCost: number; quantSkewSigma: number;
  agentQuantOnlyPnl: number; agentTapePnl: number | null; llmContribution: number | null;
  agentAlwaysWidePnl: number; agentAlwaysWideMaxDrawdown: number; llmTimingOverAlwaysWide: number | null;
}
export interface ReplayFile {
  meta: { windowStart: string; windowEnd: string; periodSeconds: number; nPeriods: number; venues: string[]; dataHash: string };
  periods: ReplayPeriod[];
  summary: { passive: ReplaySummarySide; agent: ReplaySummarySide; agentMinusPassive: number; decomposition?: ReplayDecomposition };
  hash: string;
}

export interface ReplayRow {
  i: number; t: string; apr: number | null;
  passive: number; agent: number; passiveInv: number; agentInv: number;
  regime: string | null; decision: string;
}

/** Period rows for the charts: APR in percent, a UTC "MM-DD HH" label. */
export const replayRows = (r: ReplayFile): ReplayRow[] =>
  r.periods.map((x, i) => ({
    i, t: new Date(x.ts * 1000).toISOString().slice(5, 13).replace("T", " "), apr: x.apr === null ? null : x.apr * 100,
    passive: x.passive.pnl, agent: x.agent.pnl, passiveInv: x.passive.inv, agentInv: x.agent.inv, regime: x.agent.regime, decision: x.agent.decision,
  }));

/** Contiguous runs of PAUSE periods, as [from, to] row labels for shading. */
export function pauseRuns(rows: readonly ReplayRow[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let k = 0; k < rows.length; k++) {
    if (rows[k]!.decision !== "PAUSE") continue;
    let j = k;
    while (j + 1 < rows.length && rows[j + 1]!.decision === "PAUSE") j++;
    out.push({ from: rows[k]!.t, to: rows[j]!.t });
    k = j;
  }
  return out;
}

/** Rows where the agent's regime differs from the last known regime (null periods are skipped). */
export function regimeChanges(rows: readonly ReplayRow[]): { t: string; regime: string }[] {
  const out: { t: string; regime: string }[] = [];
  let last: string | null = null;
  for (const r of rows) {
    if (r.regime === null) continue;
    if (last !== null && r.regime !== last) out.push({ t: r.t, regime: r.regime });
    last = r.regime;
  }
  return out;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const isSide = (x: unknown) => isObj(x) && isNum(x.pnl) && isNum(x.inv);
const isSummarySide = (x: unknown) => isObj(x) && isNum(x.pnl) && isNum(x.maxDrawdown);

const isNumOrNull = (x: unknown) => x === null || isNum(x);
const isDecomposition = (x: unknown) => isObj(x)
  && ["passiveIsFreshPnl", "passiveNoPostNoTradePnl", "failClosedCost", "quantSkewSigma", "agentQuantOnlyPnl", "agentAlwaysWidePnl", "agentAlwaysWideMaxDrawdown"].every((k) => isNum(x[k]))
  && ["agentTapePnl", "llmContribution", "llmTimingOverAlwaysWide"].every((k) => isNumOrNull(x[k]));

/** The always-wide comparison tiles (LLM timing over widening all the time, and that book's drawdown), or null if the file has none. */
export function alwaysWideTiles(s: ReplayFile["summary"]): { timing: number | null; wideMaxDrawdown: number } | null {
  const d = s.decomposition;
  return d ? { timing: d.llmTimingOverAlwaysWide, wideMaxDrawdown: d.agentAlwaysWideMaxDrawdown } : null;
}

/** Minimal shape check before the replay tab trusts a parsed results file (the fields the charts and tiles read). */
export function isReplayFile(x: unknown): x is ReplayFile {
  if (!isObj(x) || typeof x.hash !== "string" || !isObj(x.meta) || !isObj(x.summary) || !Array.isArray(x.periods)) return false;
  const m = x.meta, s = x.summary;
  if (typeof m.windowStart !== "string" || typeof m.windowEnd !== "string" || !isNum(m.periodSeconds) || !isNum(m.nPeriods)
    || !Array.isArray(m.venues) || !m.venues.every((v) => typeof v === "string")) return false;
  if (!isSummarySide(s.passive) || !isSummarySide(s.agent) || !isNum(s.agentMinusPassive)) return false;
  if (s.decomposition !== undefined && !isDecomposition(s.decomposition)) return false;
  return x.periods.every((p) => isObj(p) && isNum(p.ts) && (p.apr === null || isNum(p.apr)) && isSide(p.passive) && isSide(p.agent)
    && isObj(p.agent) && typeof p.agent.decision === "string" && (p.agent.regime === null || typeof p.agent.regime === "string"));
}
