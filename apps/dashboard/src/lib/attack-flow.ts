import type { AttackName, AttackOutcome } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route JSON, checked field by field below
type Json = Record<string, any>;

/** Browser-side attack sequencing, with I/O injected so it can be tested without a network. */
export interface FlowDeps {
  post(path: string): Promise<Json>;
  get(path: string): Promise<Json>;
  sleep(ms: number): Promise<void>;
  log(line: string, outcome?: AttackOutcome): void;
  staleWaitSteps?: number; staleWaitMs?: number; pollSteps?: number; pollMs?: number;
}

export async function runAttack(n: AttackName, d: FlowDeps): Promise<void> {
  const r = await d.post(`/api/attack/${n}`);
  if (r.error) return d.log(`error: ${r.error}`);
  if (r.outcome) return d.log("submitted", r.outcome); // oversize, or mock
  d.log(`NEWS #${r.launched.seq} at ${r.launched.consensusTs}`);

  if (n === "kill-oracle") {
    d.log("benchmark halted; waiting for the contract to go stale…");
    let stale = false;
    for (let k = 0; k < (d.staleWaitSteps ?? 120); k++) {
      const f = await d.get("/api/feed").catch(() => null);
      if (f?.chain && f.chain.fresh === false) { stale = true; break; }
      await d.sleep(d.staleWaitMs ?? 10_000);
    }
    if (!stale) d.log("contract never went stale; probing anyway");
    try {
      const p = await d.post("/api/attack/kill-oracle?step=probe");
      if (p.error) d.log(`probe error: ${p.error}`);
      else d.log("probe tx sent", p.outcome);
    } finally {
      // Always undo the halt, whatever the probe did.
      const res = await d.post("/api/attack/kill-oracle?step=resume").catch((e: unknown): Json => ({ error: String(e) }));
      if (res.error) d.log(`resume FAILED: ${res.error}. The benchmark stays halted until the halt's ttl expires.`);
      else d.log(`benchmark resumed (NEWS #${res.launched?.seq ?? "?"})`);
    }
    return;
  }

  for (let k = 0; k < (d.pollSteps ?? 40); k++) {
    const o = (await d.get(`/api/attack/${n}/outcome?since=${r.launched.consensusTs}`)) as AttackOutcome;
    if (o.status !== "pending") return d.log("checked", o);
    await d.sleep(d.pollMs ?? 5000);
  }
  d.log("timed out waiting for the agents (are they running?)");
}

const TOKEN_KEY = "fixpoint.attackToken";
interface WindowLike {
  location: { href: string; search: string };
  sessionStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  history: { state: unknown; replaceState(state: unknown, unused: string, url: string): void };
}

/** Take ?token= once, keep it in sessionStorage, and drop it from the address bar (and so from history and screenshots). */
export function captureToken(w: WindowLike): string | null {
  const url = new URL(w.location.href);
  const t = url.searchParams.get("token");
  if (t) {
    w.sessionStorage.setItem(TOKEN_KEY, t);
    url.searchParams.delete("token");
    w.history.replaceState(w.history.state, "", url.pathname + url.search + url.hash);
    return t;
  }
  return w.sessionStorage.getItem(TOKEN_KEY);
}
