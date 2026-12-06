import fs from "node:fs";
import path from "node:path";
import type { MmPerceptionRaw } from "@fixpoint/quant";
import { REPLAY_CONFIG } from "../src/config";
import { loadHeadlines, loadVenues, REPLAY_DIR } from "../src/data";
import { runReplay } from "../src/engine";
import type { Perceiver, Tape } from "../src/tape";

// How much of the LLM line is timing, and how much is just "quote wider"? Runs the agent with constant perceivers and with the
// tape minus its pauses. Diagnostic only: not hashed, not part of the published result (README "Result").
const tape = JSON.parse(fs.readFileSync(path.join(REPLAY_DIR, "llm-tape.json"), "utf8")) as Tape;
const constant = (spreadMultiplier: number, sizeMultiplier: number): Perceiver => async () =>
  ({ regime: "stressed", spreadMultiplier, sizeMultiplier, pause: false, reason: "constant" });
const noPause: Perceiver = async (ts) => {
  const r = tape.entries[String(ts)]!.raw as MmPerceptionRaw;
  return { ...r, pause: false, sizeMultiplier: Math.max(r.sizeMultiplier, 0.1) }; // a pause came with size 0; keep the panic size
};
const runs: [string, Perceiver][] = [
  ["constant spread ×1.5, size ×0.5 (the fallback)", constant(1.5, 0.5)],
  ["constant spread ×2.5, size ×0.5", constant(2.5, 0.5)],
  ["constant spread ×2.5, size ×1", constant(2.5, 1)],
  ["constant spread ×1, size ×0.5", constant(1, 0.5)],
  ["tape with its pauses removed", noPause],
];
for (const [name, p] of runs) {
  const r = await runReplay({ venues: loadVenues(), headlines: loadHeadlines(), cfg: REPLAY_CONFIG }, p);
  const a = r.summary.agent;
  console.log(`${name.padEnd(48)} agent ${a.pnl.toFixed(2).padStart(8)}  fills ${a.fills}  volume ${a.volume}  max drawdown ${a.maxDrawdown.toFixed(2)}`);
}
