import fs from "node:fs";
import { stressMove } from "../risk";
import { parseStressMoveInput } from "./stress-move-args";

const USAGE = "usage: stress-move <series.json> [n=12] [horizon=12]   (series: [apr, ...] or { \"apr\": [...] })";
const file = process.argv[2];
if (!file) { console.error(USAGE); process.exit(2); }
try {
  const { series, n, horizon } = parseStressMoveInput(JSON.parse(fs.readFileSync(file, "utf8")), process.argv.slice(3));
  const v = stressMove(series, n, horizon, 0.99);
  console.log(`CAP_STRESS_MOVE_APR=${v.toFixed(6)}`);
} catch (e) {
  console.error(`stress-move: ${(e as Error).message}\n${USAGE}`);
  process.exit(2);
}
