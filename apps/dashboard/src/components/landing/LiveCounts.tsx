"use client";
import { clock, pct } from "../format";
import { useLandingFeed } from "./FeedContext";

/** Three live numbers read from the same feed as the desk. Dashes until the first read. */
export function LiveCounts() {
  const { feed, error } = useLandingFeed();
  const chain = feed?.chain ?? null;
  const rows: { label: string; value: string; tone?: string }[] = [
    { label: "Live swaps on the contract", value: chain ? String(chain.liveSwaps) : "–" },
    {
      label: "Benchmark rate on-chain",
      value: chain ? (chain.fresh ? "fresh, trading allowed" : "stale, every open reverts") : "–",
      tone: chain && !chain.fresh ? "text-warn" : undefined,
    },
    { label: "Last RATE message", value: feed?.rate ? `${pct(feed.rate.apr)} at ${clock(feed.rate.ts)}` : "–" },
  ];
  return (
    <div>
      <dl className="grid gap-px overflow-hidden rounded-md border border-rule bg-rule sm:grid-cols-3">
        {rows.map((r) => (
          <div key={r.label} className="bg-ink px-4 py-3">
            <dt className="text-xs text-muted">{r.label}</dt>
            <dd className={`num mt-1 text-sm ${r.tone ?? "text-text"}`}>{r.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted">
        {feed?.mock ? "Mock mode: these numbers are generated fixtures, not testnet records."
          : error && !feed ? "The live feed is unavailable right now."
          : error ? "Last read failed; showing the previous one."
          : "Read from the Hedera testnet mirror node and the contract, refreshed every 10 s."}
      </p>
    </div>
  );
}
