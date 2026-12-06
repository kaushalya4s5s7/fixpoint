"use client";
import { AttackPanel } from "@/components/AttackPanel";
import { BenchmarkPanel } from "@/components/BenchmarkPanel";
import { ChainPanel } from "@/components/ChainPanel";
import { HedgerPanel } from "@/components/HedgerPanel";
import { MmPanel } from "@/components/MmPanel";
import { RefusalsPanel } from "@/components/RefusalsPanel";
import { useFeed } from "@/components/useFeed";
import { captureToken } from "@/lib/attack-flow";
import { useEffect } from "react";

/** Public repo link, set at deploy time (not a secret). Hidden until set. */
const REPO = process.env.NEXT_PUBLIC_REPO_URL;

export default function LivePage() {
  const { feed, error } = useFeed();
  // Take ?token= off the URL on first paint, not only once the feed (and so the attack panel) has loaded.
  useEffect(() => { captureToken(window); }, []);
  return (
    <main className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4 sm:p-6">
      <h1 className="sr-only">Live desk</h1>
      {feed?.mock && (
        <p role="note" className="rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          MOCK DATA. These panels show generated fixtures, not testnet records. Attack results here are not evidence.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-warn">
          Feed read failed: {error}. {feed ? "Showing the last good read." : "Retrying every 5 s."}
        </p>
      )}
      {!feed && !error && <p className="text-sm text-muted">Reading the mirror node…</p>}
      {feed && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <BenchmarkPanel rate={feed.rate} history={feed.rateHistory} />
            <MmPanel mm={feed.mm} quotes={feed.quotes} />
            <HedgerPanel hedger={feed.hedger} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <ChainPanel chain={feed.chain} events={feed.events} />
            <RefusalsPanel refusals={feed.refusals} />
          </div>
          <AttackPanel chainFresh={feed.chain?.fresh ?? null} />
        </>
      )}
      <footer className="mt-2 flex flex-wrap gap-x-6 gap-y-1 border-t border-rule pt-3 text-xs text-muted">
        <span>As of <span className="num">{feed ? new Date(feed.asOf).toLocaleTimeString("en-GB", { hour12: false }) : "–"}</span>, refreshed every 5 s</span>
        <span>Check every decision yourself: <code className="num text-text">pnpm verify</code></span>
        {REPO && <a className="underline hover:text-text" href={REPO} target="_blank" rel="noreferrer">Source code</a>}
      </footer>
    </main>
  );
}
