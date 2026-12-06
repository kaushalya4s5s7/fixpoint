import type { ChainView, EventView } from "@/lib/types";
import { clock, fusd } from "./format";
import { Badge, Empty, Panel, RecordLink, Stat } from "./Panel";

export function ChainPanel({ chain, events }: { chain: ChainView | null; events: EventView[] }) {
  return (
    <Panel id="contract" title="FundingSwap contract" aside="JSON-RPC reads, mirror-node events">
      {!chain ? <Empty>Contract state unavailable (JSON-RPC read failed).</Empty> : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Stat label="Rate">{chain.fresh ? <Badge tone="calm">fresh</Badge> : <Badge tone="warn">stale: opens revert</Badge>}</Stat>
          <Stat label="Last period">{chain.lastPeriod}</Stat>
          <Stat label="MM paused">{chain.paused ? <Badge tone="warn">paused</Badge> : "no"}</Stat>
          <Stat label="Live swaps">{chain.liveSwaps}</Stat>
          <Stat label="MM inventory">{fusd(chain.mmInventory)}</Stat>
        </div>
      )}
      <div>
        <div className="mb-1 text-xs text-muted">Events, last 6 h</div>
        {events.length === 0 ? <Empty>No contract events in the window.</Empty> : (
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-1 text-sm">
            {events.map((e, i) => (
              <li key={`${e.link}-${i}`} className="flex items-center gap-2 border-t border-rule/60 pt-1">
                <span className="num w-16 shrink-0 text-xs text-faint">{clock(e.ts)}</span>
                <span className="w-28 shrink-0 font-medium">{e.name}</span>
                <span className="num min-w-0 truncate text-muted" title={e.summary}>{e.summary}</span>
                <span className="ml-auto flex items-center gap-1">
                  <a href={e.hashscan} target="_blank" rel="noreferrer" className="text-xs text-faint underline hover:text-series-1">HashScan</a>
                  <RecordLink href={e.link} label="mirror contract result" />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
