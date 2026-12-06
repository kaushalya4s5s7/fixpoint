import { describe, expect, it } from "vitest";
import { loadConfig } from "@fixpoint/shared";
import { REPLAY_CONFIG } from "../src/config";

// Only the keys with no default; every knob below comes from the shared schema defaults.
const BASE = {
  HEDERA_NETWORK: "testnet", MIRROR_URL: "https://testnet.mirrornode.hedera.com", JSON_RPC_URL: "https://testnet.hashio.io/api",
  TOPIC_RATE: "0.0.1", TOPIC_QUOTES: "0.0.2", TOPIC_DECISIONS: "0.0.3", TOPIC_NEWS: "0.0.4",
  FUNDING_SWAP_ADDRESS: "0x" + "11".repeat(20), FUSD_TOKEN_ID: "0.0.5", FUSD_EVM_ADDRESS: "0x" + "22".repeat(20),
};
const KEY = "ab".repeat(32);

describe("REPLAY_CONFIG judges the live policy", () => {
  it("benchmark rule = the shared defaults (interfaces-v1.1: MAD_FLOOR_APR 0.10), except the 8h-grid staleness window", () => {
    const c = loadConfig("benchmark", { ...BASE, BENCHMARK_ID: "0.0.6", BENCHMARK_KEY: KEY });
    expect(REPLAY_CONFIG.bench).toEqual({
      venueStaleSeconds: 32_400, // live 900 s at a 60 s poll; the replay reads one 8h window per grid point (8h + 1h slack)
      minVenues: c.MIN_VENUES, outlierMad: c.OUTLIER_MAD, madFloorApr: c.MAD_FLOOR_APR, maxJumpApr: c.MAX_JUMP_APR, jumpConfirmTolApr: c.JUMP_CONFIRM_TOL_APR,
    });
    expect(REPLAY_CONFIG.bench.madFloorApr).toBe(0.1);
  });
  it("quote knobs = the shared MM defaults, with the replay's 8h period", () => {
    const c = loadConfig("mm", { ...BASE, MM_ID: "0.0.7", MM_KEY: KEY });
    expect(REPLAY_CONFIG.quote).toEqual({
      gamma: c.AS_GAMMA, k: c.AS_K, minHalfSpread: c.MIN_HALF_SPREAD_APR, baseSize: c.BASE_QUOTE_SIZE, invBuffer: c.INV_BUFFER,
      periodSeconds: 28_800, lookback: c.HISTORY_LOOKBACK,
    });
    expect(REPLAY_CONFIG.model).toBe(c.LLM_MODEL);
  });
  it("the Oct-2025 window sits inside the warm-up span on the 8h grid", () => {
    const { warmupStartS, windowStartS, windowEndS, periodSeconds } = REPLAY_CONFIG;
    expect(warmupStartS).toBeLessThan(windowStartS);
    expect(windowStartS).toBeLessThan(windowEndS);
    for (const t of [warmupStartS, windowStartS, windowEndS]) expect(t % periodSeconds).toBe(0);
  });
});
