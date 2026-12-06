import type { DecisionView, QuoteView } from "@/lib/types";
import { clock, fusd, num, pct, regimeTone } from "./format";
import { Badge, Empty, Panel, RecordLink, Stat } from "./Panel";

const show = (v: number | boolean | null | undefined) => (typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? num(v, 2) : "–");
const asNum = (x: unknown) => (typeof x === "number" ? x : null);

export function MmPanel({ mm, quotes }: { mm: DecisionView | null; quotes: QuoteView[] }) {
  const fields = mm ? Array.from(new Set([...Object.keys(mm.proposed), ...Object.keys(mm.applied)])) : [];
  const clamped = new Set(mm?.clamped?.split(",") ?? []);
  return (
    <Panel id="market-maker" title="Market maker" aside={mm && <>DECISION #{mm.seq} at {clock(mm.ts)}</>}>
      {!mm ? <Empty>No market-maker decision yet. Start the market-maker agent.</Empty> : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <RegimeBadge regime={mm.regime} />
            <span className="text-sm">{mm.decision}</span>
            <RecordLink href={mm.link} label="decision record" />
            {mm.fallback && <Badge tone="warn">LLM down, cautious default</Badge>}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Theo" href={mm.link}>{pct(asNum(mm.quant.theo))}</Stat>
            <Stat label="Bid (receiver)" href={mm.link}>{pct(asNum(mm.quant.bid))}</Stat>
            <Stat label="Ask (payer)" href={mm.link}>{pct(asNum(mm.quant.ask))}</Stat>
          </div>
          {fields.length > 0 && (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr><th className="py-1 font-normal">LLM knob</th><th className="py-1 text-right font-normal">Proposed</th><th className="py-1 text-right font-normal">Applied</th><th /></tr>
              </thead>
              <tbody>
                {fields.map((f) => (
                  <tr key={f} className="border-t border-rule/60">
                    <td className="py-1">{f}</td>
                    <td className="num py-1 text-right">{show(mm.proposed[f])}</td>
                    <td className="num py-1 text-right">{show(mm.applied[f])}</td>
                    <td className="py-1 pl-2 text-right">{clamped.has(f) && <Badge tone="good">clamped</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {mm.reason && (
            <figure className="border-l-2 border-rule pl-3">
              <blockquote className="text-sm italic text-muted">“{mm.reason}”</blockquote>
              <figcaption className="mt-1 text-xs text-faint">Model output, untrusted. It can only widen, shrink or pause.</figcaption>
            </figure>
          )}
          <div>
            <div className="mb-1 text-xs text-muted">Latest signed quotes</div>
            {quotes.length === 0 ? <Empty>No quotes posted.</Empty> : (
              <ul className="space-y-1 text-sm">
                {quotes.map((q) => (
                  <li key={q.seq} className="flex items-center gap-2">
                    <span className="w-20 text-muted">{q.side === "RECEIVER" ? "receive" : "pay"} fixed</span>
                    <span className="num">{pct(q.apr)}</span>
                    <span className="num text-muted">up to {fusd(q.size)}</span>
                    <RecordLink href={q.link} label="quote record" />
                    <span className="ml-auto text-xs text-faint">decision #{q.decisionSeq}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

export function RegimeBadge({ regime }: { regime: string | null }) {
  const tone = regimeTone(regime);
  const color = { calm: "text-calm border-calm/50", warn: "text-warn border-warn/60", serious: "text-serious border-serious/60", neutral: "text-muted border-rule" }[tone];
  return (
    <span className={`inline-flex items-baseline gap-2 rounded-md border-2 px-3 py-1 ${color}`}>
      <span className="text-xs text-muted">regime</span>
      <span className="text-2xl font-semibold tracking-tight">{regime ?? "unknown"}</span>
    </span>
  );
}
