import fs from "node:fs";
import path from "node:path";
import { REPLAY_CONFIG } from "./config";
import { loadHeadlines, loadVenues, REPLAY_DIR, RESULTS_DIR } from "./data";
import { runReplay } from "./engine";
import { mockCalmPerceiver, tapePerceiver, type Perceiver, type Tape } from "./tape";

// --mock: run without the recorded LLM tape (always-calm perceiver, quant core only). Writes oct2025.mock.json and never
// touches the committed hash, so a mock run can never pass for the published result.
const check = process.argv.includes("--check");
const mock = process.argv.includes("--mock");
if (check && mock) { console.error("--check compares the tape run against the committed hash; it cannot be combined with --mock"); process.exit(1); }

let perceive: Perceiver;
let model: string;
if (mock) {
  perceive = mockCalmPerceiver;
  model = "mock-calm";
} else {
  const tapePath = path.join(REPLAY_DIR, "llm-tape.json");
  if (!fs.existsSync(tapePath)) { console.error("missing replay/llm-tape.json: run `pnpm --filter @fixpoint/replay record-tape` once (or `pnpm replay -- --mock` for a no-LLM run)"); process.exit(1); }
  const tape = JSON.parse(fs.readFileSync(tapePath, "utf8")) as Tape;
  perceive = tapePerceiver(tape, { allowMissing: false });
  model = tape.model;
}
const venues = loadVenues();
if (venues.length < 3) { console.error(`need >= 3 venue CSVs in replay/data, found ${venues.length}`); process.exit(1); }

const r = await runReplay({ venues, headlines: loadHeadlines(), cfg: { ...REPLAY_CONFIG, model } }, perceive);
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
