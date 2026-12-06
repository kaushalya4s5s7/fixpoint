import fs from "node:fs";
import path from "node:path";
import { REPLAY_CONFIG } from "./config";
import { loadHeadlines, loadVenues, REPLAY_DIR, RESULTS_DIR } from "./data";
import { runReplay } from "./engine";
import { TAPE_PROMPT_HASH, tapePerceiver, TapeMismatchError, type Perceiver, type Tape } from "./tape";

// --mock: run without the recorded LLM tape (quant core only, mockCalmPerceiver). Writes oct2025.mock.json and never
// touches the committed hash, so a mock run can never pass for the published result.
// Plain `pnpm replay` (with the tape) OVERWRITES results/oct2025.hash. CI and W8 must only run `pnpm replay -- --check`.
const check = process.argv.includes("--check");
const mock = process.argv.includes("--mock");
if (check && mock) { console.error("--check compares the tape run against the committed hash; it cannot be combined with --mock"); process.exit(1); }

let perceive: Perceiver | null = null; // null = no LLM: the agent is the quant core alone
if (!mock) {
  const tapePath = path.join(REPLAY_DIR, "llm-tape.json");
  if (!fs.existsSync(tapePath)) { console.error("missing replay/llm-tape.json: run `pnpm --filter @fixpoint/replay record-tape` once (or `pnpm replay -- --mock` for a no-LLM run)"); process.exit(1); }
  const tape = JSON.parse(fs.readFileSync(tapePath, "utf8")) as Tape;
  try {
    perceive = tapePerceiver(tape, { allowMissing: false, model: REPLAY_CONFIG.model, promptHash: TAPE_PROMPT_HASH });
  } catch (e) {
    if (e instanceof TapeMismatchError) { console.error(`FAIL: ${e.message}`); process.exit(1); }
    throw e;
  }
}
const venues = loadVenues();
if (venues.length < 3) { console.error(`need >= 3 venue CSVs in replay/data, found ${venues.length}`); process.exit(1); }

const r = await runReplay({ venues, headlines: loadHeadlines(), cfg: mock ? { ...REPLAY_CONFIG, model: "mock-calm" } : REPLAY_CONFIG }, perceive);
fs.mkdirSync(RESULTS_DIR, { recursive: true });
fs.writeFileSync(path.join(RESULTS_DIR, mock ? "oct2025.mock.json" : "oct2025.json"), JSON.stringify(r) + "\n");

const fmt = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
if (mock) console.log("MOCK PERCEIVER (always calm, no LLM): not the published result");
console.log(`Oct-2025 replay  ${r.meta.windowStart} → ${r.meta.windowEnd}  venues ${r.meta.venues.join(",")}`);
console.log(`                      PnL (fUSD)   max drawdown   fills   volume`);
for (const k of ["passive", "agent"] as const) {
  const s = r.summary[k];
  console.log(`${k.padEnd(12)} ${fmt(s.pnl).padStart(16)} ${fmt(s.maxDrawdown).padStart(14)} ${String(s.fills).padStart(7)} ${fmt(s.volume).padStart(8)}`);
}
console.log(`agent − passive: ${fmt(r.summary.agentMinusPassive)} fUSD`);
const d = r.summary.decomposition;
const opt = (x: number | null) => (x === null ? "n/a (no tape)" : `${fmt(x)} fUSD`);
console.log(`decomposition (D30): passive ${fmt(d.passivePnl)} | agent quant-only ${fmt(d.agentQuantOnlyPnl)} | agent with tape ${opt(d.agentTapePnl)}`);
console.log(`  quant contribution (quant-only − passive) ${fmt(d.quantContribution)} fUSD; LLM contribution (tape − quant-only) ${opt(d.llmContribution)}`);
console.log(`hash ${r.hash}`);

const hashFile = path.join(RESULTS_DIR, "oct2025.hash");
if (check) {
  if (!fs.existsSync(hashFile)) { console.error("FAIL: no committed replay/results/oct2025.hash (recorded with the tape, W6 Task 6)"); process.exit(1); }
  const want = fs.readFileSync(hashFile, "utf8").trim();
  if (want !== r.hash) { console.error(`FAIL: hash ${r.hash} != committed ${want}`); process.exit(1); }
  console.log("PASS: matches committed hash");
} else if (!mock) {
  fs.writeFileSync(hashFile, r.hash + "\n");
}
