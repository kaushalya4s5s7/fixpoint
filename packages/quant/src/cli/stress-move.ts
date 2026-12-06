import fs from "node:fs";
import { stressMove } from "../risk";

const file = process.argv[2];
const n = Number(process.argv[3] ?? 12);
const horizon = Number(process.argv[4] ?? 12);
if (!file) { console.error("usage: stress-move <series.json> [n=12] [horizon=12]"); process.exit(2); }
const raw = JSON.parse(fs.readFileSync(file, "utf8"));
const series: number[] = Array.isArray(raw) ? raw : raw.apr;
const v = stressMove(series, n, horizon, 0.99);
console.log(`CAP_STRESS_MOVE_APR=${v.toFixed(6)}`);
