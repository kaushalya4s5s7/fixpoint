import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";

const base = {
  HEDERA_NETWORK: "testnet", MIRROR_URL: "https://testnet.mirrornode.hedera.com", JSON_RPC_URL: "https://testnet.hashio.io/api",
  TOPIC_RATE: "0.0.1001", TOPIC_QUOTES: "0.0.1002", TOPIC_DECISIONS: "0.0.1003", TOPIC_NEWS: "0.0.1004",
  FUNDING_SWAP_ADDRESS: "0x" + "ab".repeat(20), FUSD_TOKEN_ID: "0.0.2000", FUSD_EVM_ADDRESS: "0x" + "cd".repeat(20),
};

describe("loadConfig", () => {
  it("applies defaults and parses the benchmark role", () => {
    const c = loadConfig("benchmark", { ...base, BENCHMARK_ID: "0.0.5", BENCHMARK_KEY: "ab".repeat(32), VENUES: "binance,bybit,okx,hyperliquid" });
    expect(c.PERIOD_SECONDS).toBe(300);
    expect(c.VENUES).toEqual(["binance", "bybit", "okx", "hyperliquid"]);
    expect(c.MIN_VENUES).toBe(3);
    expect(c.DEMO_MODE).toBe(false);
    expect(c.MAD_FLOOR_APR).toBe(0.1);
    expect(c.OUTLIER_MAD * c.MAD_FLOOR_APR).toBeCloseTo(c.MAX_JUMP_APR, 12);
  });
  it("stops startup on a missing or invalid value", () => {
    expect(() => loadConfig("benchmark", { ...base, VENUES: "binance" })).toThrow(ConfigError);
    expect(() => loadConfig("mm", { ...base, MM_ID: "nope", MM_KEY: "ab".repeat(32) })).toThrow(/MM_ID/);
  });
  it("rejects MIN_VENUES below 3 (fail closed is not configurable away)", () => {
    expect(() => loadConfig("benchmark", { ...base, BENCHMARK_ID: "0.0.5", BENCHMARK_KEY: "ab".repeat(32), VENUES: "a,b,c", MIN_VENUES: "2" })).toThrow(/MIN_VENUES/);
  });
  it("loads the operator role without contract or topic values", () => {
    expect(loadConfig("operator", { OPERATOR_ID: "0.0.9", OPERATOR_KEY: "ab".repeat(32) }).OPERATOR_ID).toBe("0.0.9");
  });
});

const bench = { ...base, BENCHMARK_ID: "0.0.5", BENCHMARK_KEY: "ab".repeat(32) };
const mm = { ...base, MM_ID: "0.0.6", MM_KEY: "ab".repeat(32) };
const hedger = { ...base, HEDGER_ID: "0.0.7", HEDGER_KEY: "ab".repeat(32), TREASURY_ID: "0.0.8", HUMAN_APPROVER_ID: "0.0.9" };

describe("loadConfig numeric validation (review I1)", () => {
  it("treats an empty value (KEY=) as missing so the default applies", () => {
    const c = loadConfig("benchmark", { ...bench, PERIOD_SECONDS: "", MAX_DATA_AGE_S: "", DEMO_MODE: "", VENUES: "" });
    expect(c.PERIOD_SECONDS).toBe(300);
    expect(c.MAX_DATA_AGE_S).toBe(120);
    expect(c.DEMO_MODE).toBe(false);
    expect(c.VENUES).toEqual(["binance", "bybit", "okx", "hyperliquid"]);
    expect(loadConfig("mm", { ...mm, BASE_QUOTE_SIZE: "  ", ANTHROPIC_API_KEY: "" }).BASE_QUOTE_SIZE).toBe(10_000);
    expect(loadConfig("mm", { ...mm, ANTHROPIC_API_KEY: "" }).ANTHROPIC_API_KEY).toBeUndefined();
  });
  it("still fails on an empty required value", () => {
    expect(() => loadConfig("benchmark", { ...bench, BENCHMARK_ID: "" })).toThrow(/BENCHMARK_ID/);
  });
  it("requires positive integers for periods, ticks, counts and timeouts", () => {
    for (const [k, v] of [["PERIOD_SECONDS", "0"], ["PERIOD_SECONDS", "-300"], ["PERIOD_SECONDS", "1.5"], ["N_PERIODS", "0"], ["MAX_DATA_AGE_S", "0"],
      ["RATE_POLL_SECONDS", "0"], ["CHAIN_ID", "-1"], ["PERIOD_SECONDS", "abc"]] as const) {
      expect(() => loadConfig("benchmark", { ...bench, [k]: v }), `${k}=${v}`).toThrow(new RegExp(k));
    }
    for (const [k, v] of [["MM_TICK_SECONDS", "0"], ["QUOTE_TTL_SECONDS", "-1"], ["LLM_TIMEOUT_MS", "0"], ["HISTORY_LOOKBACK", "0"]] as const) {
      expect(() => loadConfig("mm", { ...mm, [k]: v }), `${k}=${v}`).toThrow(new RegExp(k));
    }
    for (const [k, v] of [["HEDGER_TICK_SECONDS", "0"], ["HEDGE_PATHS", "0"], ["HEDGE_BLOCK", "0"], ["HEDGE_PATHS", "10.5"]] as const) {
      expect(() => loadConfig("hedger", { ...hedger, [k]: v }), `${k}=${v}`).toThrow(new RegExp(k));
    }
  });
  it("caps MAX_DATA_AGE_S at 900", () => {
    expect(loadConfig("benchmark", { ...bench, MAX_DATA_AGE_S: "900" }).MAX_DATA_AGE_S).toBe(900);
    expect(() => loadConfig("benchmark", { ...bench, MAX_DATA_AGE_S: "901" })).toThrow(/MAX_DATA_AGE_S/);
  });
  it("rejects negative money and size knobs but allows zero", () => {
    for (const k of ["BASE_QUOTE_SIZE", "MIN_HALF_SPREAD_APR", "INV_BUFFER", "MIN_PAUSE_SECONDS"]) {
      expect(() => loadConfig("mm", { ...mm, [k]: "-1" }), k).toThrow(new RegExp(k));
    }
    for (const k of ["CARRY_NOTIONAL", "CVAR_LIMIT_APR", "MIN_TRADE", "LARGE_TRADE_THRESHOLD", "TARGET_MARGIN"]) {
      expect(() => loadConfig("hedger", { ...hedger, [k]: "-1" }), k).toThrow(new RegExp(k));
    }
    expect(loadConfig("hedger", { ...hedger, CVAR_LIMIT_APR: "0", MIN_TRADE: "0" }).MIN_TRADE).toBe(0);
  });
  it("rejects non-positive benchmark and quoting model parameters", () => {
    for (const k of ["OUTLIER_MAD", "MAD_FLOOR_APR", "MAX_JUMP_APR"]) {
      expect(() => loadConfig("benchmark", { ...bench, [k]: "0" }), k).toThrow(new RegExp(k));
    }
    expect(() => loadConfig("benchmark", { ...bench, JUMP_CONFIRM_TOL_APR: "-0.1" })).toThrow(/JUMP_CONFIRM_TOL_APR/);
    for (const k of ["AS_GAMMA", "AS_K"]) expect(() => loadConfig("mm", { ...mm, [k]: "0" }), k).toThrow(new RegExp(k));
  });
  it("refuses MIN_VENUES above the number of configured venues", () => {
    expect(() => loadConfig("benchmark", { ...bench, VENUES: "a,b,c", MIN_VENUES: "4" })).toThrow(/MIN_VENUES/);
    expect(loadConfig("benchmark", { ...bench, VENUES: "a,b,c,d", MIN_VENUES: "4" }).MIN_VENUES).toBe(4);
  });
  it("strips a trailing slash from MIRROR_URL", () => {
    expect(loadConfig("benchmark", { ...bench, MIRROR_URL: "https://testnet.mirrornode.hedera.com/" }).MIRROR_URL).toBe("https://testnet.mirrornode.hedera.com");
    expect(loadConfig("verify", { MIRROR_URL: "https://m.example//" }).MIRROR_URL).toBe("https://m.example");
    expect(loadConfig("verify", {}).MIRROR_URL).toBe("https://testnet.mirrornode.hedera.com");
  });
});

describe("dashboard and NEWS poster roles (review I2, D24)", () => {
  const dash = { ...base, HEDGER_ID: "0.0.7", HEDGER_KEY: "ab".repeat(32), TREASURY_ID: "0.0.8", HEDGER_EVM_ADDRESS: "0x" + "ef".repeat(20) };
  it("the dashboard needs the NEWS poster key, not the operator (owner) key", () => {
    const c = loadConfig("dashboard", { ...dash, NEWS_POSTER_ID: "0.0.11", NEWS_POSTER_KEY: "cd".repeat(32) });
    expect(c.NEWS_POSTER_ID).toBe("0.0.11");
    expect(c).not.toHaveProperty("OPERATOR_KEY");
    expect(() => loadConfig("dashboard", { ...dash, OPERATOR_ID: "0.0.9", OPERATOR_KEY: "ab".repeat(32) })).toThrow(/NEWS_POSTER_ID/);
  });
  it("newsPoster role loads only the poster account and the NEWS topic", () => {
    const c = loadConfig("newsPoster", { NEWS_POSTER_ID: "0.0.11", NEWS_POSTER_KEY: "cd".repeat(32), TOPIC_NEWS: "0.0.1004" });
    expect(c).toEqual({ NEWS_POSTER_ID: "0.0.11", NEWS_POSTER_KEY: "cd".repeat(32), TOPIC_NEWS: "0.0.1004" });
    expect(() => loadConfig("newsPoster", { NEWS_POSTER_ID: "0.0.11", NEWS_POSTER_KEY: "cd".repeat(32) })).toThrow(/TOPIC_NEWS/);
  });
});
