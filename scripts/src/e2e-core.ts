/** Pure helpers for `pnpm e2e`: polling with a deadline, and an ordered step runner that stops at the first failure. */

/** Poll fn until it returns a truthy value. A throwing probe (e.g. a mirror 5xx) counts as "not yet". */
export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, o: { timeoutMs: number; everyMs: number; label?: string }): Promise<T> {
  const end = Date.now() + o.timeoutMs;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timeout: ${o.label ?? "condition"}`);
    await new Promise((r) => setTimeout(r, o.everyMs));
  }
}

export interface Step { name: string; run: () => Promise<string> }
export interface StepResult { name: string; ok: boolean; detail: string; ms: number }

/** Run steps in order; log each result as it lands; stop after the first failure (later steps depend on earlier ones). */
export async function runSteps(steps: readonly Step[], log: (r: StepResult) => void): Promise<StepResult[]> {
  const out: StepResult[] = [];
  for (const s of steps) {
    const t = Date.now();
    let r: StepResult;
    try { r = { name: s.name, ok: true, detail: await s.run(), ms: Date.now() - t }; }
    catch (e) { r = { name: s.name, ok: false, detail: String(e).slice(0, 400), ms: Date.now() - t }; }
    out.push(r);
    log(r);
    if (!r.ok) break;
  }
  return out;
}
