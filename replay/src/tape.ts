import type { MmPerceptionRaw } from "@fixpoint/quant";
import { sha256Hex } from "@fixpoint/shared";

export interface TapeEntry { inputHash: string; raw: MmPerceptionRaw | null; error: string | null }
export interface Tape { model: string; recordedAt: string; entries: Record<string, TapeEntry> }
/** Gives the raw LLM perception for the decision at `ts` from the exact prompt input (`buildPerceptionInput`). */
export type Perceiver = (ts: number, input: string) => Promise<MmPerceptionRaw | null>;
export class TapeMismatchError extends Error {}

/** Replays recorded LLM output. A changed prompt input means the tape is stale: stop rather than replay a mismatched answer. */
export function tapePerceiver(tape: Tape, o: { allowMissing: boolean }): Perceiver {
  return async (ts, input) => {
    const e = tape.entries[String(ts)];
    if (!e) { if (o.allowMissing) return null; throw new Error(`no tape entry for ${new Date(ts * 1000).toISOString()} (re-record: pnpm --filter @fixpoint/replay record-tape)`); }
    if (e.inputHash !== sha256Hex(input)) throw new TapeMismatchError(`tape input mismatch at ${new Date(ts * 1000).toISOString()}: re-record the tape`);
    return e.raw;
  };
}

/**
 * Deterministic stand-in for the LLM until the tape is recorded (W6 Task 6): always "calm, no change", so the agent runs on
 * the quant core alone (A–S skew and caps, no LLM widening or pause). Never used for a published result.
 */
export const mockCalmPerceiver: Perceiver = async () => ({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "mock perceiver: no LLM" });
