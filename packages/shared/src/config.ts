import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

export class ConfigError extends Error {}

const hederaId = z.string().regex(/^0\.0\.\d+$/, "expected 0.0.N");
const hexKey = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, "expected 32-byte hex key");
const evmAddr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected 0x address");
// Number knobs. loadConfig drops empty values first, so `KEY=` falls back to the default instead of coercing to 0.
const num = () => z.coerce.number().finite();
const posInt = (d: number) => z.coerce.number().int().positive().default(d);
const pos = (d: number) => num().positive().default(d);
const nonneg = (d: number) => num().nonnegative().default(d);
const nonnegInt = (d: number) => z.coerce.number().int().nonnegative().default(d);
/** Paging builds MIRROR_URL + links.next (which starts with "/"), so a trailing slash would double it. */
const mirrorUrl = z.string().url().transform((s) => s.replace(/\/+$/, ""));
const csv = z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const bool = z.enum(["0", "1", "true", "false"]).default("0").transform((s) => s === "1" || s === "true");

const Base = z.object({
  HEDERA_NETWORK: z.literal("testnet"),
  MIRROR_URL: mirrorUrl,
  JSON_RPC_URL: z.string().url(),
  CHAIN_ID: posInt(296),
  TOPIC_RATE: hederaId, TOPIC_QUOTES: hederaId, TOPIC_DECISIONS: hederaId, TOPIC_NEWS: hederaId,
  FUNDING_SWAP_ADDRESS: evmAddr,
  FUSD_TOKEN_ID: hederaId,
  FUSD_EVM_ADDRESS: evmAddr,
  PERIOD_SECONDS: posInt(300),
  N_PERIODS: posInt(12),
  MAX_DATA_AGE_S: z.coerce.number().int().positive().max(900, "MAX_DATA_AGE_S must be <= 900").default(120),
  DEMO_MODE: bool,
});

const Llm = { ANTHROPIC_API_KEY: z.string().optional(), LLM_MODEL: z.string().default("claude-sonnet-5-5"), LLM_TIMEOUT_MS: posInt(8000) };
const History = { HISTORY_LOOKBACK: posInt(540), SEED_HISTORY_FILE: z.string().default("replay/data/seed-history.json") };

const Schemas = {
  operator: z.object({ OPERATOR_ID: hederaId, OPERATOR_KEY: hexKey }),
  benchmark: Base.extend({
    BENCHMARK_ID: hederaId, BENCHMARK_KEY: hexKey,
    VENUES: csv.pipe(z.array(z.string()).min(3, "need >= 3 venues")).prefault("binance,bybit,okx,hyperliquid"),
    RATE_POLL_SECONDS: posInt(60), VENUE_STALE_SECONDS: posInt(900),
    MIN_VENUES: z.coerce.number().int().min(3, "MIN_VENUES must be >= 3").default(3),
    OUTLIER_MAD: pos(5), MAD_FLOOR_APR: pos(0.01), MAX_JUMP_APR: pos(0.5), JUMP_CONFIRM_TOL_APR: nonneg(0.1),
  }).refine((c) => c.MIN_VENUES <= c.VENUES.length, { message: "MIN_VENUES must be <= the number of VENUES", path: ["MIN_VENUES"] }),
  mm: Base.extend({
    MM_ID: hederaId, MM_KEY: hexKey, ...Llm, ...History,
    MM_TICK_SECONDS: posInt(30), QUOTE_TTL_SECONDS: posInt(60),
    AS_GAMMA: pos(0.5), AS_K: pos(50), MIN_HALF_SPREAD_APR: nonneg(0.01), BASE_QUOTE_SIZE: nonneg(10_000), INV_BUFFER: nonneg(0.1),
    MIN_PAUSE_SECONDS: nonnegInt(600), NEWS_RSS_URLS: csv.prefault("") /* zod 4: prefault runs the transform; default("") would not */,
  }),
  hedger: Base.extend({
    HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HUMAN_APPROVER_ID: hederaId, ...Llm, ...History,
    HEDGER_TICK_SECONDS: posInt(60), CARRY_NOTIONAL: nonneg(100_000), CVAR_LIMIT_APR: nonneg(0), HEDGE_PATHS: posInt(2000), HEDGE_SEED: nonnegInt(7), HEDGE_BLOCK: posInt(4),
    MIN_TRADE: nonneg(1000), LARGE_TRADE_THRESHOLD: nonneg(50_000), TARGET_MARGIN: nonneg(20_000),
  }),
  approver: Base.extend({ HUMAN_APPROVER_ID: hederaId, HUMAN_APPROVER_KEY: hexKey }),
  /** D24: posts demo NEWS (headline scripts). Never the operator/owner key. */
  newsPoster: z.object({ NEWS_POSTER_ID: hederaId, NEWS_POSTER_KEY: hexKey, TOPIC_NEWS: hederaId }),
  /** D24: the hosted dashboard holds only the NEWS poster and hedger keys (hedger for attack 4, disclosed). Never OPERATOR_*. */
  dashboard: Base.extend({ NEWS_POSTER_ID: hederaId, NEWS_POSTER_KEY: hexKey, HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HEDGER_EVM_ADDRESS: evmAddr }),
  verify: z.object({ MIRROR_URL: mirrorUrl.default("https://testnet.mirrornode.hedera.com") }),
} as const;

export type Role = keyof typeof Schemas;
export type Config<R extends Role> = z.infer<(typeof Schemas)[R]>;

/** Walk up from cwd to the repo root (the dir holding pnpm-workspace.yaml) and load .env.local, then .env. */
export function loadEnvFiles(start = process.cwd()): void {
  let dir = start;
  while (!fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
    const up = path.dirname(dir);
    if (up === dir) return;
    dir = up;
  }
  dotenv.config({ path: [path.join(dir, ".env.local"), path.join(dir, ".env")], quiet: true });
}

export function loadConfig<R extends Role>(role: R, env: Record<string, string | undefined> = process.env): Config<R> {
  // An empty or blank value (`KEY=` in a dotenv file) counts as unset: defaults apply, required keys fail.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const res = Schemas[role].safeParse(present);
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new ConfigError(`invalid config for ${role}: ${msg}`);
  }
  return res.data as Config<R>;
}
