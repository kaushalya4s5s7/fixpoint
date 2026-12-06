"use client";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { alwaysWideTiles, pauseRuns, regimeChanges, type ReplayFile, type ReplayRow } from "@/lib/replay";
import { fusd } from "./format";

type Meta = ReplayFile["meta"] & { hash: string; tapeModel: string | null };
const PASSIVE = "var(--color-series-1)";
const AGENT = "var(--color-series-2)";
const axis = { stroke: "var(--color-faint)", tick: { fill: "var(--color-muted)", fontSize: 11 }, tickLine: false } as const;
const tip = { contentStyle: { background: "var(--color-raised)", border: "1px solid var(--color-rule)", borderRadius: 4, fontSize: 12 }, labelStyle: { color: "var(--color-muted)" }, cursor: { stroke: "var(--color-rule)" } } as const;
/** Legend names wear text ink; the swatch carries identity. */
const legendText = (v: string) => <span style={{ color: "var(--color-muted)" }}>{v}</span>;
const fmt0 = (v: unknown) => Math.round(Number(v)).toLocaleString("en-US");

export function ReplayCharts({ rows, summary, meta, mock }: { rows: ReplayRow[]; summary: ReplayFile["summary"]; meta: Meta; mock: boolean }) {
  const [k, setK] = useState(rows.length);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setK((x) => { if (x >= rows.length) { setPlaying(false); return x; } return x + 1; }), 250);
    return () => clearInterval(id);
  }, [playing, rows.length]);
  const shown = rows.slice(0, Math.max(1, k));
  const pauses = pauseRuns(shown);
  const regimes = regimeChanges(shown);
  const at = shown.at(-1);
  const wide = alwaysWideTiles(summary);

  return (
    <main className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4 sm:p-6">
      {mock && (
        <p role="note" className="rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          MOCK DATA. The October 2025 replay has not been generated yet; these curves are a placeholder shape, not results.
        </p>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">October 2025 replay: passive market maker against Fixpoint</h1>
        <p className="text-sm text-muted">Same taker flow, same contract maths, {meta.windowStart.slice(0, 10)} to {meta.windowEnd.slice(0, 10)}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Passive PnL" swatch={PASSIVE}>{fusd(summary.passive.pnl)}</Tile>
        <Tile label="Fixpoint PnL" swatch={AGENT}>{fusd(summary.agent.pnl)}</Tile>
        <Tile label="Fixpoint minus passive" note="Mostly spread width: noise takers here trade at any spread, so widening is nearly free.">
          {summary.agentMinusPassive >= 0 ? "+" : ""}{fusd(summary.agentMinusPassive)}
        </Tile>
        <Tile label="Passive max drawdown" swatch={PASSIVE}>{fusd(summary.passive.maxDrawdown)}</Tile>
        <Tile label="Fixpoint max drawdown" swatch={AGENT}>{fusd(summary.agent.maxDrawdown)}</Tile>
        {wide && (
          <>
            <Tile label="LLM timing vs always-wide">{wide.timing === null ? "n/a" : `${wide.timing >= 0 ? "+" : ""}${fusd(wide.timing)}`}</Tile>
            <Tile label="Always-wide max drawdown (×2.5 spread, ×0.5 size, no LLM)">{fusd(wide.wideMaxDrawdown)}</Tile>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-md border border-rule bg-panel p-3">
        <button type="button" onClick={() => { if (k >= rows.length) setK(1); setPlaying((p) => !p); }}
          className="w-20 rounded border border-rule px-3 py-1 text-sm hover:bg-raised">{playing ? "Pause" : "Play"}</button>
        <label className="flex min-w-[240px] flex-1 items-center gap-3 text-sm text-muted">
          <span className="sr-only">Replay position</span>
          <input type="range" min={1} max={rows.length} value={k} onChange={(e) => { setPlaying(false); setK(Number(e.target.value)); }}
            className="flex-1 accent-[var(--color-series-2)]" />
        </label>
        <span className="num text-right text-sm">{at ? `${at.t}:00 UTC, ${at.decision}${at.regime ? `, ${at.regime}` : ""}` : ""}</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Chart title="Cumulative PnL (fUSD)">
          <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-rule)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="t" {...axis} minTickGap={40} />
            <YAxis {...axis} width={64} tickFormatter={fmt0} />
            <Tooltip {...tip} formatter={(v, n) => [`${fmt0(v)} fUSD`, n]} />
            <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
            <Line name="Passive" dataKey="passive" stroke={PASSIVE} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="Fixpoint" dataKey="agent" stroke={AGENT} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </Chart>
        <Chart title="Benchmark APR (%), Fixpoint pauses shaded, regime changes marked">
          <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-rule)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="t" {...axis} minTickGap={40} />
            <YAxis {...axis} width={48} tickFormatter={(v) => `${Number(v).toFixed(0)}`} />
            <Tooltip {...tip} formatter={(v) => [v === null ? "no rate" : `${Number(v).toFixed(2)}%`, "benchmark"]} />
            {pauses.map((p) => <ReferenceArea key={p.from} x1={p.from} x2={p.to} fill="var(--color-warn)" fillOpacity={0.15} stroke="none" ifOverflow="extendDomain" />)}
            {regimes.map((r, j) => (
              <ReferenceLine key={r.t} x={r.t} stroke="var(--color-faint)" strokeDasharray="3 3"
                label={{ value: r.regime, position: j % 2 ? "insideBottomLeft" : "insideTopLeft", fill: "var(--color-muted)", fontSize: 10 }} />
            ))}
            <Line dataKey="apr" stroke="var(--color-text)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          </LineChart>
        </Chart>
        <Chart title="Inventory (fUSD notional)">
          <LineChart data={shown} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-rule)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="t" {...axis} minTickGap={40} />
            <YAxis {...axis} width={64} tickFormatter={fmt0} />
            <ReferenceLine y={0} stroke="var(--color-faint)" />
            <Tooltip {...tip} formatter={(v, n) => [`${fmt0(v)} fUSD`, n]} />
            <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
            <Line name="Passive" dataKey="passiveInv" stroke={PASSIVE} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="Fixpoint" dataKey="agentInv" stroke={AGENT} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </Chart>
      </div>

      <footer className="flex flex-col gap-1 border-t border-rule pt-3 text-xs text-muted">
        <span>Replay hash <code className="num break-all text-text">{meta.hash}</code></span>
        <span>Venues: {meta.venues.join(", ")}. Periods of {meta.periodSeconds / 3600} h, tenor {meta.nPeriods} periods.</span>
        <span>LLM: {meta.tapeModel ? <>recorded tape from {meta.tapeModel}, replayed only when the prompt input hash matches</> : "no tape recorded yet"}.</span>
        <span>Reproduce: <code className="num text-text">pnpm replay -- --check</code></span>
      </footer>
    </main>
  );
}

function Tile({ label, swatch, note, children }: { label: string; swatch?: string; note?: string; children: ReactNode }) {
  return (
    <div className="rounded-md border border-rule bg-panel p-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        {swatch && <span className="h-2 w-3 rounded-sm" style={{ background: swatch }} aria-hidden="true" />}{label}
      </div>
      <div className="num mt-1 text-lg">{children}</div>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

function Chart({ title, children }: { title: string; children: ReactElement }) {
  return (
    <figure className="flex flex-col gap-2 rounded-md border border-rule bg-panel p-3">
      <figcaption className="text-sm">{title}</figcaption>
      <div className="h-64 w-full"><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>
    </figure>
  );
}
