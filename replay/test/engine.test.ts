import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { MmPerceptionRaw } from "@fixpoint/quant";
import { sha256Hex } from "@fixpoint/shared";
import { runReplay } from "../src/engine";
import { alwaysWidePerceiver, mockCalmPerceiver, TAPE_PROMPT_HASH, tapePerceiver, TapeMismatchError, type Tape } from "../src/tape";
import type { ReplayConfig, VenueSeries } from "../src/types";

const H = 28_800;
const T0 = 1_750_000_000 - (1_750_000_000 % H);
// Synthetic: 3 venues, calm sine, a crash to −150% APR at k=230..235, then recovery.
const rateAt = (k: number) => (k >= 230 && k < 236 ? -1.5 : 0.1 + 0.05 * Math.sin(k / 9)) / 1095;
const venue = (id: string, wobble: number): VenueSeries => ({ id, rows: Array.from({ length: 290 }, (_, k) => ({ ts: T0 + k * H, rate: rateAt(k) * (1 + wobble), intervalH: 8 })) });
const VENUES = [venue("a", 0), venue("b", 0.01), venue("c", -0.01)];
const CFG: ReplayConfig = {
  warmupStartS: T0, windowStartS: T0 + 200 * H, windowEndS: T0 + 270 * H, periodSeconds: H, nPeriods: 9,
  bench: { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
  quote: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: H, lookback: 540 },
  caps: { maxInventory: 100_000, maxDv01: 1_000 },
  takers: { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 }, takerSeed: 20251010,
  minPauseSeconds: H, headlineWindowS: 86_400, quoteTtlS: H, staleAfterS: 2 * H, model: "test",
};
const panicNearCrash = async (ts: number): Promise<MmPerceptionRaw | null> =>
  ts >= T0 + 229 * H && ts < T0 + 240 * H ? { regime: "panic", spreadMultiplier: 3, sizeMultiplier: 0.2, pause: ts < T0 + 232 * H, reason: "crash" } : { regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "calm" };

describe("runReplay", () => {
  it("is deterministic (same inputs → same hash)", async () => {
    const a = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    const b = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it("matches the golden hash (UPDATE_GOLDEN=1 rewrites it after an intended change; a missing file fails)", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    const p = path.join(import.meta.dirname, "golden.hash");
    if (process.env.UPDATE_GOLDEN === "1") fs.writeFileSync(p, r.hash + "\n");
    expect(fs.existsSync(p), "test/golden.hash is missing: run with UPDATE_GOLDEN=1 once, after an intended change").toBe(true);
    expect(r.hash).toBe(fs.readFileSync(p, "utf8").trim());
  });
  it("D30 amendment: the passive quotes through a DEGRADED gap while the contract is fresh (≤ staleAfter), the agent does not", async () => {
    // Venue c misses k = 250..252: 2 venues < MIN_VENUES → DEGRADED, no post for 3 periods (last post at k = 249).
    const gap = [VENUES[0]!, VENUES[1]!, { id: "c", rows: VENUES[2]!.rows.filter((_, k) => k < 250 || k > 252) }];
    const r = await runReplay({ venues: gap, headlines: [], cfg: CFG }, null);
    const at = (k: number) => r.periods.find((p) => p.ts === T0 + k * H)!;
    for (const k of [250, 251, 252]) { expect(at(k).status).toBe("DEGRADED"); expect(at(k).apr).toBeNull(); }
    for (const k of [250, 251, 252]) { expect(at(k).agent.skip).toBe("stale-rate"); expect(at(k).agent.bid).toBeNull(); expect(at(k).agent.fills).toBe(0); }
    // 8h and 16h after the last post: the contract still accepts opens (isFresh is ≤ staleAfter), so the passive quotes.
    for (const k of [250, 251]) { expect(at(k).contractFresh).toBe(true); expect(at(k).passive.bid).not.toBeNull(); expect(at(k).passive.ask).not.toBeNull(); }
    // 24h after the last post: stale, the contract refuses every open, so the passive stands aside.
    expect(at(252).contractFresh).toBe(false);
    expect(at(252).passive.bid).toBeNull();
    expect(at(252).passive.ask).toBeNull();
    expect(at(252).passive.fills).toBe(0);
    // Posting resumes: fresh again.
    expect(at(253).contractFresh).toBe(true);
  });
  it("passive and agent quote the same prices while both are flat and calm (D30: no base-spread gap)", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, null);
    const at = r.periods.findIndex((p) => p.agent.decision === "QUOTE");
    const first = r.periods[at]!;
    // Rows hold post-fill inventory: nothing filled before the first QUOTE, so both books are flat when it is made.
    for (const p of r.periods.slice(0, at)) { expect(p.agent.inv).toBe(0); expect(p.passive.inv).toBe(0); }
    expect(first.agent.bid).not.toBeNull();
    expect(first.passive.bid).toBe(first.agent.bid);
    expect(first.passive.ask).toBe(first.agent.ask);
  });
  it("decomposes PnL in one run: two passive rules, quant-only, tape; the parts add up to agent − passive (D30)", async () => {
    // A DEGRADED gap (venue c misses k = 250..251) so the two passive rules differ.
    const gap = [VENUES[0]!, VENUES[1]!, { id: "c", rows: VENUES[2]!.rows.filter((_, k) => k < 250 || k > 251) }];
    const llm = await runReplay({ venues: gap, headlines: [], cfg: CFG }, panicNearCrash);
    const quantOnly = await runReplay({ venues: gap, headlines: [], cfg: CFG }, null);
    const calmLlm = await runReplay({ venues: gap, headlines: [], cfg: CFG }, mockCalmPerceiver);
    const d = llm.summary.decomposition;
    expect(d.passiveIsFreshPnl).toBe(llm.summary.passive.pnl);
    expect(d.agentTapePnl).toBe(llm.summary.agent.pnl);
    expect(d.agentQuantOnlyPnl).toBe(quantOnly.summary.agent.pnl);
    // The old-rule passive is a separate book: it never quotes without a post, so it differs from the isFresh passive here.
    expect(d.passiveNoPostNoTradePnl).not.toBe(d.passiveIsFreshPnl);
    expect(d.failClosedCost).toBeCloseTo(d.passiveIsFreshPnl - d.passiveNoPostNoTradePnl, 6);
    expect(d.quantSkewSigma).toBeCloseTo(d.agentQuantOnlyPnl - d.passiveNoPostNoTradePnl, 6);
    expect(d.llmContribution).toBeCloseTo(d.agentTapePnl! - d.agentQuantOnlyPnl, 6);
    expect(d.llmContribution).not.toBe(0); // the panic perceiver pauses through the crash
    // agent − passive(isFresh) = quant skew/σ + LLM − fail-closed cost.
    expect(llm.summary.agentMinusPassive).toBeCloseTo(d.quantSkewSigma + d.llmContribution! - d.failClosedCost, 5);
    // The same numbers whatever else runs alongside: the old-rule passive has its own taker stream.
    expect(quantOnly.summary.decomposition.passiveNoPostNoTradePnl).toBe(d.passiveNoPostNoTradePnl);
    expect(quantOnly.summary.decomposition.passiveIsFreshPnl).toBe(d.passiveIsFreshPnl);
    // The always-wide book (constant ×2.5 spread, ×0.5 size): what the agent makes by widening all the time, no LLM timing.
    const wide = await runReplay({ venues: gap, headlines: [], cfg: CFG }, alwaysWidePerceiver);
    expect(d.agentAlwaysWidePnl).toBe(wide.summary.agent.pnl);
    expect(d.agentAlwaysWideMaxDrawdown).toBe(wide.summary.agent.maxDrawdown);
    expect(d.llmTimingOverAlwaysWide).toBeCloseTo(d.agentTapePnl! - d.agentAlwaysWidePnl, 6);
    expect(quantOnly.summary.decomposition.agentAlwaysWidePnl).toBe(d.agentAlwaysWidePnl); // own stream: same in every run
    expect(quantOnly.summary.decomposition.llmTimingOverAlwaysWide).toBeNull();
    // No LLM (null): the agent is the quant-only run and the tape line stays empty.
    expect(quantOnly.summary.decomposition).toMatchObject({ agentQuantOnlyPnl: quantOnly.summary.agent.pnl, agentTapePnl: null, llmContribution: null });
    // An always-calm "LLM" adds nothing over the quant core.
    expect(calmLlm.summary.decomposition.llmContribution).toBe(0);
    expect(calmLlm.summary.agent).toEqual(quantOnly.summary.agent);
  });
  it("records both MMs per period; the agent never trades without a posted rate; all swaps run off", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    expect(r.periods.length).toBeGreaterThan(70);
    for (const p of r.periods.filter((x) => x.apr === null)) expect(p.agent.fills).toBe(0);
    for (const p of r.periods.filter((x) => !x.contractFresh)) expect(p.passive.fills).toBe(0);
    expect(r.periods.some((p) => p.agent.decision === "PAUSE")).toBe(true);
    expect(r.summary.passive.openAtEnd).toBe(0);
    expect(r.summary.agent.openAtEnd).toBe(0);
  });
  it("lifts its own pause once the LLM stops asking and MIN_PAUSE has passed (pausedByMm + pausedSinceS reach decideMm)", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, panicNearCrash);
    const decisions = r.periods.map((p) => p.agent.decision);
    const pauseAt = decisions.indexOf("PAUSE");
    const unpauseAt = decisions.indexOf("UNPAUSE");
    expect(pauseAt).toBeGreaterThanOrEqual(0);
    expect(unpauseAt).toBeGreaterThan(pauseAt);
    const skips = r.periods.map((p) => p.agent.skip);
    expect(skips).not.toContain("pause-origin-unknown");
    expect(skips).not.toContain("owner-paused");
    // While paused the agent publishes nothing and nothing fills; the row says it is paused.
    for (const p of r.periods.slice(pauseAt, unpauseAt + 1)) { expect(p.agent.bid).toBeNull(); expect(p.agent.ask).toBeNull(); expect(p.agent.fills).toBe(0); }
    for (const p of r.periods.slice(pauseAt, unpauseAt)) expect(p.agent.paused).toBe(true);
    expect(r.periods[unpauseAt]!.agent.paused).toBe(false);
    // After the unpause it quotes again.
    expect(r.periods.slice(unpauseAt + 1).some((p) => p.agent.decision === "QUOTE")).toBe(true);
  });
  it("an LLM asking to tighten cannot make the agent quote tighter than calm", async () => {
    const tighten = async () => ({ regime: "calm" as const, spreadMultiplier: 0.01, sizeMultiplier: 10, pause: false, reason: "tighten" });
    const calm = async () => ({ regime: "calm" as const, spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "calm" });
    const a = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, tighten);
    const b = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, calm);
    expect(a.summary.agent).toEqual(b.summary.agent);
  });
  it("a broken LLM (null) gives the cautious default: wider, smaller quotes than calm", async () => {
    const r = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, async () => null);
    const q = r.periods.find((p) => p.agent.decision === "QUOTE")!;
    expect(q.agent.spreadMult).toBe(1.5);
    expect(q.agent.sizeMult).toBe(0.5);
  });
});

describe("tapePerceiver", () => {
  const want = { model: "m", promptHash: TAPE_PROMPT_HASH };
  it("replays recorded raw output only when the prompt input hash matches", async () => {
    const raw = { regime: "calm" as const, spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "r" };
    const tape: Tape = { model: "m", promptHash: TAPE_PROMPT_HASH, recordedAt: "x", entries: { "100": { inputHash: sha256Hex("hello"), ok: true, raw, error: null }, "300": { inputHash: sha256Hex("x"), ok: false, raw: null, error: "api 503" } } };
    const p = tapePerceiver(tape, { allowMissing: false, ...want });
    expect(await p(100, "hello")).toEqual(raw);
    expect(await p(300, "x")).toBeNull(); // a failed call (ok: false) replays as no output → the cautious default
    await expect(p(100, "changed")).rejects.toBeInstanceOf(TapeMismatchError);
    await expect(p(200, "x")).rejects.toThrow(/no tape entry/);
    expect(await tapePerceiver(tape, { allowMissing: true, ...want })(200, "x")).toBeNull();
  });
  it("refuses a tape recorded with another system prompt or another model (TapeMismatchError)", () => {
    const tape: Tape = { model: "m", promptHash: TAPE_PROMPT_HASH, recordedAt: "x", entries: {} };
    expect(TAPE_PROMPT_HASH).toMatch(/^0x[0-9a-f]{64}$/);
    expect(() => tapePerceiver({ ...tape, promptHash: sha256Hex("an older prompt") }, { allowMissing: false, ...want })).toThrow(TapeMismatchError);
    expect(() => tapePerceiver({ ...tape, model: "other-model" }, { allowMissing: false, ...want })).toThrow(TapeMismatchError);
    const legacy = { model: "m", recordedAt: "x", entries: {} } as unknown as Tape; // no header hash at all
    expect(() => tapePerceiver(legacy, { allowMissing: false, ...want })).toThrow(TapeMismatchError);
    expect(() => tapePerceiver(tape, { allowMissing: false, ...want })).not.toThrow();
  });
  it("a tape recorded from one run replays it exactly, and a changed headline stops the replay", async () => {
    const tape: Tape = { model: "m", promptHash: TAPE_PROMPT_HASH, recordedAt: "x", entries: {} };
    const recorded = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, async (ts, input) => {
      const raw = await panicNearCrash(ts);
      tape.entries[String(ts)] = { inputHash: sha256Hex(input), ok: true, raw, error: null };
      return raw;
    });
    const replayed = await runReplay({ venues: VENUES, headlines: [], cfg: CFG }, tapePerceiver(tape, { allowMissing: false, ...want }));
    expect(replayed.hash).toBe(recorded.hash);
    const headlines = [{ ts: T0 + 210 * H - 60, text: "a headline the tape never saw", url: "https://example.invalid" }];
    await expect(runReplay({ venues: VENUES, headlines, cfg: CFG }, tapePerceiver(tape, { allowMissing: false, ...want }))).rejects.toBeInstanceOf(TapeMismatchError);
  });
});
