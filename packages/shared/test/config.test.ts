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
