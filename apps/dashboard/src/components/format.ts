/** Display-only formatting. No money logic lives in components. */
export const pct = (apr: number | null | undefined, dp = 2) => (apr === null || apr === undefined || !Number.isFinite(apr) ? "–" : `${(apr * 100).toFixed(dp)}%`);
export const num = (x: unknown, dp = 2) => (typeof x === "number" && Number.isFinite(x) ? x.toFixed(dp) : "–");
export const fusd = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? `${Math.round(x).toLocaleString("en-US")} fUSD` : "–");
/** Consensus timestamp "seconds.nanos" → local HH:MM:SS. */
export const clock = (ts: string) => new Date(Number(ts) * 1000).toLocaleTimeString("en-GB", { hour12: false });
export const regimeTone = (r: string | null) => (r === "panic" ? "serious" : r === "stressed" ? "warn" : r === "calm" ? "calm" : "neutral") as "serious" | "warn" | "calm" | "neutral";
