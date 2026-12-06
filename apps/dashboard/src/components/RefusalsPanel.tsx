import type { RefusalView } from "@/lib/types";
import { clock } from "./format";
import { Empty, Panel, RecordLink } from "./Panel";

export function RefusalsPanel({ refusals }: { refusals: RefusalView[] }) {
  return (
    <Panel id="refusals" title="Refusals" aside="Newest first. Each one is a public record.">
      {refusals.length === 0 ? <Empty>Nothing refused yet.</Empty> : (
        <ul className="max-h-80 space-y-1 overflow-y-auto pr-1 text-sm">
          {refusals.map((r, i) => (
            <li key={`${r.link}-${i}`} className="flex items-center gap-2 border-t border-rule/60 pt-1">
              <span className="h-2 w-2 shrink-0 rounded-full bg-good" aria-hidden="true" />
              <span className="num w-16 shrink-0 text-xs text-faint">{clock(r.ts)}</span>
              <span className="w-24 shrink-0 text-muted">{r.source}</span>
              <span className="min-w-0 flex-1">{r.what}</span>
              <RecordLink href={r.link} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
