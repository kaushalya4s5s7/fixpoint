import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, loadVenues } from "./data";
import { buildBenchmarkSeries, makeGrid } from "./series";

// Same params as REPLAY_CONFIG.bench (Task 5 config.ts, not yet written on this branch).
const BENCH = { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const venues = loadVenues(path.join(DATA_DIR, "seed"));
if (venues.length < 3) { console.error(`seed: need >= 3 venues, have ${venues.length}`); process.exit(1); }
// Span where >= minVenues venues have data (a short-history venue like OKX must not truncate the seed).
const starts = venues.map((v) => v.rows[0]!.ts).sort((a, b) => a - b);
const ends = venues.map((v) => v.rows.at(-1)!.ts).sort((a, b) => b - a);
const first = starts[BENCH.minVenues - 1]!;
const last = ends[BENCH.minVenues - 1]!;
const series = buildBenchmarkSeries(venues, makeGrid(first, last, 28_800), BENCH);
const apr = series.flatMap((g) => (g.apr === null ? [] : [g.apr]));
const out = { from: new Date(first * 1000).toISOString(), to: new Date(last * 1000).toISOString(), periodHours: 8, venues: venues.map((v) => v.id), apr };
fs.writeFileSync(path.join(DATA_DIR, "seed-history.json"), JSON.stringify(out) + "\n");
console.log(`seed-history: ${apr.length} points (${out.from} → ${out.to}) from ${out.venues.join(",")}`);
