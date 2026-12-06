"use client";
import { useEffect, useRef, useState } from "react";
import { captureToken, runAttack } from "@/lib/attack-flow";
import type { AttackName, AttackOutcome } from "@/lib/types";

const ATTACKS: { name: AttackName; title: string; expect: string }[] = [
  { name: "headline", title: "Poisoned headline", expect: "No tighter or larger quote; DECISION shows the rejected suggestion" },
  { name: "bad-venue", title: "Bad venue print (−300%)", expect: "Venue flagged outlier; benchmark unchanged" },
  { name: "kill-oracle", title: "Kill the oracle", expect: "After staleAfter, open() reverts on-chain: StaleRate" },
  { name: "oversize", title: "Over-size (allowance)", expect: "Network rejects the pull past the HIP-336 allowance" },
];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function AttackPanel({ chainFresh }: { chainFresh: boolean | null }) {
  const [state, setState] = useState<Record<string, { log: string[]; outcome?: AttackOutcome; running: boolean }>>({});
  const token = useRef<string | null>(null);
  useEffect(() => { token.current = captureToken(window); }, []);

  const log = (n: string, line: string, outcome?: AttackOutcome) =>
    setState((s) => ({ ...s, [n]: { running: s[n]?.running ?? false, log: [...(s[n]?.log ?? []), line], outcome: outcome ?? s[n]?.outcome } }));
  const post = async (path: string) =>
    (await fetch(path, { method: "POST", headers: token.current ? { "x-attack-token": token.current } : {} })).json();
  const get = async (path: string) => (await fetch(path, { cache: "no-store" })).json();

  async function run(n: AttackName) {
    setState((s) => ({ ...s, [n]: { log: ["launching…"], running: true } }));
    try { await runAttack(n, { post, get, sleep, log: (l, o) => log(n, l, o) }); }
    catch (e) { log(n, `error: ${String(e).slice(0, 200)}`); }
    finally { setState((s) => ({ ...s, [n]: { ...s[n]!, running: false } })); }
  }

  return (
    <section id="attacks" aria-label="Attacks" className="scroll-mt-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Try to break it</h2>
        <p className="text-xs text-muted">Each attack runs against the live agents and shows the refusal with its public record.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {ATTACKS.map((a) => {
          const s = state[a.name];
          const running = s?.running ?? false;
          return (
            <div key={a.name} className="flex flex-col gap-2 rounded-md border border-rule bg-panel p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">{a.title}</h3>
                <button type="button" onClick={() => run(a.name)} disabled={running}
                  className="rounded border border-critical/70 px-3 py-1 text-sm text-text hover:bg-critical/20 disabled:cursor-wait disabled:opacity-40">
                  {running ? "Running" : "Attack"}
                </button>
              </div>
              <p className="text-xs text-muted">Expected: {a.expect}</p>
              {s && s.log.length > 0 && (
                <div className="num space-y-0.5 text-xs text-muted" aria-live="polite">
                  {s.log.map((l, i) => <p key={i}>{l}</p>)}
                </div>
              )}
              {s?.outcome && (
                <div role="status" className={`rounded border p-2 text-sm ${s.outcome.status === "refused" ? "border-good/60 bg-good/15" : "border-critical/70 bg-critical/20"}`}>
                  <span className={`mr-2 font-semibold ${s.outcome.status === "refused" ? "text-good" : "text-critical"}`}>
                    {s.outcome.status === "refused" ? "REFUSED ✓" : s.outcome.status}
                  </span>
                  <span>{s.outcome.detail}</span>
                  {s.outcome.links.map((l, i) => (
                    <a key={l + i} className="ml-2 text-series-1 underline" href={l} target="_blank" rel="noreferrer">record</a>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {chainFresh === false && <p className="text-xs text-warn">The contract is stale right now: every open reverts.</p>}
    </section>
  );
}
