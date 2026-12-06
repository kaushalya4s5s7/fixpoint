import { describe, expect, it, vi } from "vitest";
import { captureToken, runAttack, type FlowDeps } from "@/lib/attack-flow";
import type { AttackOutcome } from "@/lib/types";

type Res = Record<string, unknown>;
function deps(posts: Record<string, Res | Error>, feeds: Res[] = [], opts: Partial<FlowDeps> = {}) {
  const lines: string[] = [];
  let outcome: AttackOutcome | undefined;
  const posted: string[] = [];
  const d: FlowDeps = {
    post: vi.fn(async (p: string) => { posted.push(p); const r = posts[p]; if (r instanceof Error) throw r; return r ?? { error: "unexpected" }; }),
    get: vi.fn(async () => feeds.shift() ?? { chain: { fresh: true } }),
    sleep: async () => {},
    log: (l, o) => { lines.push(l); if (o) outcome = o; },
    staleWaitSteps: 3, pollSteps: 2, ...opts,
  };
  return { d, lines, posted, outcome: () => outcome };
}
const LAUNCH = { "/api/attack/kill-oracle": { launched: { seq: 3, consensusTs: "102.0" } } };
const REFUSED: AttackOutcome = { status: "refused", detail: "open() reverted on-chain: StaleRate", links: ["T"] };

describe("runAttack kill-oracle", () => {
  it("probes once stale, then resumes and confirms the resume", async () => {
    const t = deps({ ...LAUNCH, "/api/attack/kill-oracle?step=probe": { outcome: REFUSED }, "/api/attack/kill-oracle?step=resume": { launched: { seq: 4 } } }, [{ chain: { fresh: true } }, { chain: { fresh: false } }]);
    await runAttack("kill-oracle", t.d);
    expect(t.outcome()).toEqual(REFUSED);
    expect(t.lines.at(-1)).toBe("benchmark resumed (NEWS #4)");
    expect(t.lines.join("\n")).not.toMatch(/never went stale/);
  });
  it("logs when the contract never went stale and probes anyway", async () => {
    const t = deps({ ...LAUNCH, "/api/attack/kill-oracle?step=probe": { outcome: REFUSED }, "/api/attack/kill-oracle?step=resume": { launched: { seq: 4 } } });
    await runAttack("kill-oracle", t.d);
    expect(t.lines).toContain("contract never went stale; probing anyway");
    expect(t.posted).toContain("/api/attack/kill-oracle?step=probe");
  });
  it("a probe error is logged and the benchmark is still resumed", async () => {
    const t = deps({ ...LAUNCH, "/api/attack/kill-oracle?step=probe": { error: "cooldown: try again in 30 s" }, "/api/attack/kill-oracle?step=resume": { launched: { seq: 4 } } }, [{ chain: { fresh: false } }]);
    await runAttack("kill-oracle", t.d);
    expect(t.lines).toContain("probe error: cooldown: try again in 30 s");
    expect(t.posted.at(-1)).toBe("/api/attack/kill-oracle?step=resume");
    expect(t.lines.at(-1)).toBe("benchmark resumed (NEWS #4)");
  });
  it("a thrown probe still resumes, then the error propagates", async () => {
    const t = deps({ ...LAUNCH, "/api/attack/kill-oracle?step=probe": new Error("network down"), "/api/attack/kill-oracle?step=resume": { launched: { seq: 4 } } }, [{ chain: { fresh: false } }]);
    await expect(runAttack("kill-oracle", t.d)).rejects.toThrow(/network down/);
    expect(t.posted.at(-1)).toBe("/api/attack/kill-oracle?step=resume");
  });
  it("a failed resume is reported, not swallowed", async () => {
    const t = deps({ ...LAUNCH, "/api/attack/kill-oracle?step=probe": { outcome: REFUSED }, "/api/attack/kill-oracle?step=resume": { error: "attack failed; see server logs" } }, [{ chain: { fresh: false } }]);
    await runAttack("kill-oracle", t.d);
    expect(t.lines.at(-1)).toMatch(/^resume FAILED: attack failed; see server logs/);
  });
});

describe("runAttack polled attacks", () => {
  it("stops at the first non-pending outcome", async () => {
    const t = deps({ "/api/attack/headline": { launched: { seq: 1, consensusTs: "100.0" } } });
    t.d.get = vi.fn(async () => REFUSED);
    await runAttack("headline", t.d);
    expect(t.outcome()).toEqual(REFUSED);
  });
  it("reports a launch error", async () => {
    const t = deps({ "/api/attack/headline": { error: "attack token missing or wrong" } });
    await runAttack("headline", t.d);
    expect(t.lines).toEqual(["error: attack token missing or wrong"]);
  });
});

describe("captureToken", () => {
  const win = (search: string, stored: string | null = null) => {
    const store = new Map<string, string>(stored ? [["fixpoint.attackToken", stored]] : []);
    const replaced: string[] = [];
    return {
      w: {
        location: { href: `https://d.example/${search}`, search },
        sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
        history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => void replaced.push(url) },
      },
      store, replaced,
    };
  };
  it("moves ?token= into sessionStorage and strips it from the URL", () => {
    const t = win("?token=abc&x=1");
    expect(captureToken(t.w)).toBe("abc");
    expect(t.store.get("fixpoint.attackToken")).toBe("abc");
    expect(t.replaced).toEqual(["/?x=1"]);
  });
  it("falls back to the stored token and leaves the URL alone", () => {
    const t = win("", "saved");
    expect(captureToken(t.w)).toBe("saved");
    expect(t.replaced).toEqual([]);
  });
});
