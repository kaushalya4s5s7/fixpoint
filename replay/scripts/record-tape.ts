import fs from "node:fs";
import path from "node:path";
import { perceive } from "@fixpoint/market-maker";
import { loadEnvFiles, sha256Hex } from "@fixpoint/shared";
import { REPLAY_CONFIG } from "../src/config";
import { loadHeadlines, loadVenues, REPLAY_DIR } from "../src/data";
import { runReplay } from "../src/engine";
import { TAPE_PROMPT_HASH, type Tape } from "../src/tape";

// Records replay/llm-tape.json: one real LLM call per agent decision, in the order the replay will make them. The agent's
// inventory (and so the next prompt) depends on earlier answers, so recording follows the same sequential path as the replay.
// No retries: a failed call is stored as ok: false and replays as the cautious default, exactly as live. The API key is read by
// askStructured from the environment and never printed (askStructured also scrubs it from error strings).
loadEnvFiles();
const model = REPLAY_CONFIG.model;
if (process.env.LLM_MODEL && process.env.LLM_MODEL !== model) {
  console.error(`LLM_MODEL=${process.env.LLM_MODEL} differs from the replay's model ${model} (the live default); unset it or change both`);
  process.exit(1);
}
if (!process.env.GEMINI_API_KEY?.trim()) { console.error("GEMINI_API_KEY is not set (.env)"); process.exit(1); }

// Pacing, not retrying: a fixed gap before every call keeps under the API's per-minute request limit. The first recording attempt
// (2026-12-06) sent calls back to back and got HTTP 429 on 27 of 42 after the first 14; that tape was discarded (docs/04-cruxes.md).
const PACE_MS = 6_000; // 10 requests per minute
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tape: Tape = { model, promptHash: TAPE_PROMPT_HASH, recordedAt: new Date().toISOString(), entries: {} };
let calls = 0;
await runReplay({ venues: loadVenues(), headlines: loadHeadlines(), cfg: REPLAY_CONFIG }, async (ts, input) => {
  if (calls > 0) await sleep(PACE_MS);
  const r = await perceive(input, { model, timeoutMs: 30_000 });
  calls++;
  tape.entries[String(ts)] = { inputHash: sha256Hex(input), ok: r.raw !== null, raw: r.raw, error: r.error };
  if (r.raw === null) console.log(`\n${new Date(ts * 1000).toISOString()} failed: ${r.error}`);
  if (calls % 5 === 0) process.stdout.write(`${calls} `);
  return r.raw;
});
fs.writeFileSync(path.join(REPLAY_DIR, "llm-tape.json"), JSON.stringify(tape, null, 1) + "\n");
const failed = Object.values(tape.entries).filter((e) => !e.ok).length;
console.log(`\ntape: ${calls} calls, ${Object.keys(tape.entries).length} entries, ${failed} failed (ok: false → cautious default), model ${model}`);
