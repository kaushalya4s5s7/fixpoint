import type { RateView } from "@/lib/types";
import { pct } from "./format";
import { Badge, Empty, Panel, RecordLink } from "./Panel";
import { Sparkline } from "./Sparkline";

const statusTone = (s: string) => (s === "OK" ? "calm" : s === "DEGRADED" ? "warn" : "serious") as "calm" | "warn" | "serious";

export function BenchmarkPanel({ rate, history }: { rate: RateView | null; history: { period: number; apr: number }[] }) {
  return (
    <Panel id="benchmark" title="Benchmark" aside={rate && <>RATE #{rate.seq}, period {rate.period}</>}>
      {!rate ? <Empty>No RATE message yet. Start the benchmark agent.</Empty> : (
        <>
          <div className="flex items-center gap-3">
            <span className="num text-3xl font-medium">{pct(rate.apr)}</span>
            <RecordLink href={rate.link} />
            <Badge tone={statusTone(rate.status)}>{rate.status}</Badge>
          </div>
          {rate.status === "DEGRADED" && <p className="text-xs text-warn">Fewer than 3 usable venues: no rate posted on-chain.</p>}
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-1 font-normal">Venue</th><th className="py-1 text-right font-normal">APR</th><th className="py-1 text-right font-normal">Age</th><th className="py-1" /></tr>
            </thead>
            <tbody>
              {rate.venues.map((v) => (
                <tr key={v.id} className={`border-t border-rule/60 ${v.stale ? "text-faint" : ""}`}>
                  <td className="py-1">{v.id}</td>
                  <td className="num py-1 text-right">{pct(v.apr)}</td>
                  <td className="num py-1 text-right">{v.ageS}s</td>
                  <td className="py-1 pl-2 text-right">
                    {v.outlier && <Badge tone="critical">outlier, rejected</Badge>}
                    {v.stale && <Badge>stale</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {history.length > 1 && (
            <div>
              <div className="text-xs text-muted">Posted rate, last {history.length} periods</div>
              <Sparkline data={history} />
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
