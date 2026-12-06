import type { DecisionView } from "@/lib/types";
import { clock, fusd, num, pct, regimeTone } from "./format";
import { Badge, Empty, Panel, RecordLink, Stat } from "./Panel";

const asNum = (x: unknown) => (typeof x === "number" ? x : null);

export function HedgerPanel({ hedger }: { hedger: DecisionView | null }) {
  const q = hedger?.quant ?? {};
  return (
    <Panel id="hedger" title="Hedger" aside={hedger && <>DECISION #{hedger.seq} at {clock(hedger.ts)}</>}>
      {!hedger ? <Empty>No hedger decision yet. Start the hedger agent.</Empty> : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-2xl font-semibold tracking-tight">{hedger.decision}</span>
            <RecordLink href={hedger.link} label="decision record" />
            {hedger.regime && <Badge tone={regimeTone(hedger.regime)}>{hedger.regime}</Badge>}
            {hedger.fallback && <Badge tone="warn">LLM down, cautious default</Badge>}
          </div>
          {hedger.failedChecks.length > 0 && hedger.decision === "SKIP" && (
            <p className="text-sm text-muted">Skipped: {hedger.failedChecks.join(", ")}</p>
          )}
          {"K" in q ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Fixed rate K" href={hedger.link}>{pct(asNum(q.K))}</Stat>
              <Stat label="Hedge ratio" href={hedger.link}>{num(asNum(q.ratio), 2)}</Stat>
              <Stat label="CVaR 95 vs limit" href={hedger.link}>{pct(asNum(q.cvar))} / −{pct(asNum(q.cvarLimit))}</Stat>
              <Stat label="Target" href={hedger.link}>{fusd(asNum(q.target))}</Stat>
              <Stat label="Already hedged" href={hedger.link}>{fusd(asNum(q.hedged))}</Stat>
              <Stat label="This trade" href={hedger.link}>{fusd(asNum(q.notional))}</Stat>
            </div>
          ) : <Empty>No sizing on this decision.</Empty>}
          {hedger.decision === "SCHEDULE" && (
            <p className="rounded border border-warn/50 bg-warn/10 p-2 text-sm text-warn">
              Large trade: waiting for the human approver to co-sign the scheduled transaction.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
