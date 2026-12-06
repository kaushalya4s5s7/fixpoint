import fs from "node:fs";
import path from "node:path";
import type { Headline, VenueRow, VenueSeries } from "./types";

export const REPLAY_DIR = path.resolve(import.meta.dirname, "..");
export const DATA_DIR = path.join(REPLAY_DIR, "data");
export const RESULTS_DIR = path.join(REPLAY_DIR, "results");

export function writeVenueCsv(p: string, rows: readonly VenueRow[]): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, ["ts_s,rate,interval_h", ...rows.map((r) => `${r.ts},${r.rate},${r.intervalH}`)].join("\n") + "\n");
}
export function readVenueCsv(p: string): VenueRow[] {
  return fs.readFileSync(p, "utf8").trim().split("\n").slice(1).map((l) => {
    const [ts, rate, h] = l.split(",");
    return { ts: Number(ts), rate: Number(rate), intervalH: Number(h) };
  });
}
/** Every `replay/data/<venue>.csv`, sorted by venue id so input order (and the hash) is stable. */
export function loadVenues(dir = DATA_DIR): VenueSeries[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".csv")).sort()
    .map((f) => ({ id: f.replace(/\.csv$/, ""), rows: readVenueCsv(path.join(dir, f)) }));
}
export function loadHeadlines(p = path.join(DATA_DIR, "headlines.json")): Headline[] {
  if (!fs.existsSync(p)) return [];
  return (JSON.parse(fs.readFileSync(p, "utf8")) as { ts: string; text: string; url: string }[])
    .map((h) => ({ ts: Math.floor(Date.parse(h.ts) / 1000), text: h.text, url: h.url }))
    .sort((a, b) => a.ts - b.ts);
}
