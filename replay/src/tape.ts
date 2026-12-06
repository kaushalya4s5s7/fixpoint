import type { MmPerceptionRaw } from "@fixpoint/quant";
import { SYSTEM_PROMPT } from "@fixpoint/market-maker";
import { sha256Hex } from "@fixpoint/shared";

/** One recorded call. ok: false = the call failed (error says why; raw is null) and replays as null, i.e. the cautious default. */
export interface TapeEntry { inputHash: string; ok: boolean; raw: MmPerceptionRaw | null; error: string | null }
/**
 * Recorded LLM output. Header: the model id and the hash of the MM's perception system prompt it was recorded with. The replay
 * refuses a tape whose header differs from the code it runs, as it refuses an entry whose prompt input differs.
 */
export interface Tape { model: string; promptHash: string; recordedAt: string; entries: Record<string, TapeEntry> }
/**
 * Gives the raw LLM perception for the decision at `ts` from the exact prompt input (`buildPerceptionInput`). Provider-neutral:
 * the replay never calls an LLM itself; only the tape recorder does, through the MM's own `perceive`.
 */
export type Perceiver = (ts: number, input: string) => Promise<MmPerceptionRaw | null>;
export class TapeMismatchError extends Error {}

/** sha256Hex of the market maker's perception system prompt: what a tape must have been recorded with. */
export const TAPE_PROMPT_HASH = sha256Hex(SYSTEM_PROMPT);

/**
 * Replays recorded LLM output. A tape recorded with another system prompt or model, or a changed prompt input, means the tape is
 * stale: stop (TapeMismatchError) rather than replay a mismatched answer. The header is checked here, before any period runs.
 */
export function tapePerceiver(tape: Tape, o: { allowMissing: boolean; model: string; promptHash: string }): Perceiver {
  if (tape.promptHash !== o.promptHash) throw new TapeMismatchError(`tape system prompt hash ${String(tape.promptHash)} != ${o.promptHash}: the MM prompt changed, re-record the tape`);
  if (tape.model !== o.model) throw new TapeMismatchError(`tape model ${String(tape.model)} != ${o.model}: re-record the tape with the configured model`);
  return async (ts, input) => {
    const e = tape.entries[String(ts)];
    if (!e) { if (o.allowMissing) return null; throw new Error(`no tape entry for ${new Date(ts * 1000).toISOString()} (re-record: pnpm --filter @fixpoint/replay record-tape)`); }
    if (e.inputHash !== sha256Hex(input)) throw new TapeMismatchError(`tape input mismatch at ${new Date(ts * 1000).toISOString()}: re-record the tape`);
    return e.ok ? e.raw : null; // a failed call replays exactly as live: no output → decideMm's cautious default
  };
}

/**
 * The quant-only perceiver: always "calm, no change", so the agent runs on the quant core alone (A–S skew and caps, no LLM
 * widening or pause). The engine uses it for the quant-only line of the decomposition (D30) and for `pnpm replay -- --mock`.
 */
export const mockCalmPerceiver: Perceiver = async () => ({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "mock perceiver: no LLM" });

/**
 * The always-wide perceiver: constant "stressed", spread ×2.5, size ×0.5, never pause. The engine runs it as a fifth book to
 * separate the LLM's timing from plain spread width (D30). ×2.5/×0.5 is the recorded tape's most common answer (28 of 42), not tuned.
 */
export const alwaysWidePerceiver: Perceiver = async () => ({ regime: "stressed", spreadMultiplier: 2.5, sizeMultiplier: 0.5, pause: false, reason: "always wide: no LLM" });
