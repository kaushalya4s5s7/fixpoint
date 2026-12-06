import path from "node:path";
import { DATA_DIR, writeVenueCsv } from "../data";
import { FETCHERS, inferIntervals } from "./venues";

const DAY = 86_400;
const iso = (s: string) => Math.floor(Date.parse(s) / 1000);
// Warmup from 2025-07-01 gives the OU fit ~270 8h points before the window. The tail covers the last swap's maturity.
const START = iso("2025-07-01T00:00:00Z");
const END = iso("2025-10-21T00:00:00Z");
const DEFAULT_H: Record<string, number> = { binance: 8, bybit: 8, okx: 8, hyperliquid: 1 };

const mode = process.argv.includes("--seed") ? "seed" : "window";
const now = Math.floor(Date.now() / 1000);
const [from, to, dir] = mode === "seed" ? [now - 180 * DAY, now, path.join(DATA_DIR, "seed")] : [START, END, DATA_DIR];

for (const [id, fetcher] of Object.entries(FETCHERS)) {
  try {
    const prints = await fetcher(from, to);
    if (prints.length === 0) { console.log(`${id}: no data in range, skipped`); continue; }
    writeVenueCsv(path.join(dir, `${id}.csv`), inferIntervals(prints, DEFAULT_H[id]));
    console.log(`${id}: ${prints.length} prints ${new Date(prints[0]!.ts * 1000).toISOString()} → ${new Date(prints.at(-1)!.ts * 1000).toISOString()}`);
  } catch (e) {
    console.log(`${id}: FAILED ${String(e).slice(0, 160)}`);
  }
}
if (mode === "seed") console.log("next: pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts");
