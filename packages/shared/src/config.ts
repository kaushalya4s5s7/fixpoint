import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

export class ConfigError extends Error {}

const hederaId = z.string().regex(/^0\.0\.\d+$/, "expected 0.0.N");
const hexKey = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, "expected 32-byte hex key");
const evmAddr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected 0x address");
const n = (d: number) => z.coerce.number().finite().default(d);
const csv = z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const bool = z.enum(["0", "1", "true", "false"]).default("0").transform((s) => s === "1" || s === "true");

const Base = z.object({
  HEDERA_NETWORK: z.literal("testnet"),
  MIRROR_URL: z.string().url(),
  JSON_RPC_URL: z.string().url(),
  CHAIN_ID: n(296),
  TOPIC_RATE: hederaId, TOPIC_QUOTES: hederaId, TOPIC_DECISIONS: hederaId, TOPIC_NEWS: hederaId,
  FUNDING_SWAP_ADDRESS: evmAddr,
  FUSD_TOKEN_ID: hederaId,
  FUSD_EVM_ADDRESS: evmAddr,
  PERIOD_SECONDS: n(300),
  N_PERIODS: n(12),
  MAX_DATA_AGE_S: n(120),
  DEMO_MODE: bool,
});

const Llm = { ANTHROPIC_API_KEY: z.string().optional(), LLM_MODEL: z.string().default("claude-sonnet-5-5"), LLM_TIMEOUT_MS: n(8000) };
const History = { HISTORY_LOOKBACK: n(540), SEED_HISTORY_FILE: z.string().default("replay/data/seed-history.json") };

const Schemas = {
  operator: z.object({ OPERATOR_ID: hederaId, OPERATOR_KEY: hexKey }),
  benchmark: Base.extend({
    BENCHMARK_ID: hederaId, BENCHMARK_KEY: hexKey,
    VENUES: csv.pipe(z.array(z.string()).min(3, "need >= 3 venues")).prefault("binance,bybit,okx,hyperliquid"),
    RATE_POLL_SECONDS: n(60), VENUE_STALE_SECONDS: n(900),
    MIN_VENUES: z.coerce.number().int().min(3, "MIN_VENUES must be >= 3").default(3),
    OUTLIER_MAD: n(5), MAD_FLOOR_APR: n(0.01), MAX_JUMP_APR: n(0.5), JUMP_CONFIRM_TOL_APR: n(0.1),
  }),
  mm: Base.extend({
    MM_ID: hederaId, MM_KEY: hexKey, ...Llm, ...History,
    MM_TICK_SECONDS: n(30), QUOTE_TTL_SECONDS: n(60),
    AS_GAMMA: n(0.5), AS_K: n(50), MIN_HALF_SPREAD_APR: n(0.01), BASE_QUOTE_SIZE: n(10_000), INV_BUFFER: n(0.1),
    MIN_PAUSE_SECONDS: n(600), NEWS_RSS_URLS: csv.prefault("") /* zod 4: prefault runs the transform; default("") would not */,
  }),
  hedger: Base.extend({
    HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HUMAN_APPROVER_ID: hederaId, ...Llm, ...History,
    HEDGER_TICK_SECONDS: n(60), CARRY_NOTIONAL: n(100_000), CVAR_LIMIT_APR: n(0), HEDGE_PATHS: n(2000), HEDGE_SEED: n(7), HEDGE_BLOCK: n(4),
    MIN_TRADE: n(1000), LARGE_TRADE_THRESHOLD: n(50_000), TARGET_MARGIN: n(20_000),
  }),
  approver: Base.extend({ HUMAN_APPROVER_ID: hederaId, HUMAN_APPROVER_KEY: hexKey }),
  dashboard: Base.extend({ OPERATOR_ID: hederaId, OPERATOR_KEY: hexKey, HEDGER_ID: hederaId, HEDGER_KEY: hexKey, TREASURY_ID: hederaId, HEDGER_EVM_ADDRESS: evmAddr }),
  verify: z.object({ MIRROR_URL: z.string().url().default("https://testnet.mirrornode.hedera.com") }),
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
  const res = Schemas[role].safeParse(env);
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new ConfigError(`invalid config for ${role}: ${msg}`);
  }
  return res.data as Config<R>;
}
