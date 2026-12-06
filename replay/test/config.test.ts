import fs from "node:fs";
import path from "node:path";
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
  it("every timing difference from live is explicit (8h replay periods vs 300 s live periods; src/config.ts says why)", () => {
    const mm = loadConfig("mm", { ...BASE, MM_ID: "0.0.7", MM_KEY: KEY });
    const bench = loadConfig("benchmark", { ...BASE, BENCHMARK_ID: "0.0.6", BENCHMARK_KEY: KEY });
    const H8 = 28_800;
    // Period length.
    expect(REPLAY_CONFIG.periodSeconds).toBe(H8);
    expect(mm.PERIOD_SECONDS).toBe(300);
    // Tenor: 9 periods (3 days) vs 12 (1 h).
    expect(REPLAY_CONFIG.nPeriods).toBe(9);
    expect(mm.N_PERIODS).toBe(12);
    // Minimum MM pause: 1 period vs 600 s (2 periods).
    expect(REPLAY_CONFIG.minPauseSeconds).toBe(H8);
    expect(mm.MIN_PAUSE_SECONDS).toBe(600);
    // Quote TTL: 1 period vs 60 s.
    expect(REPLAY_CONFIG.quoteTtlS).toBe(H8);
    expect(mm.QUOTE_TTL_SECONDS).toBe(60);
    // Headline window: 24 h (3 periods) vs 1800 s (6 periods), hard-coded in the live MM shell.
    expect(REPLAY_CONFIG.headlineWindowS).toBe(86_400);
    const io = fs.readFileSync(path.join(import.meta.dirname, "../../agents/market-maker/src/io.ts"), "utf8");
    expect(io.match(/recentHeadlines\([\s\S]*?nowS, (\d+), 5\)/)?.[1]).toBe("1800");
    // Venue staleness: 9 h vs 900 s.
    expect(REPLAY_CONFIG.bench.venueStaleSeconds).toBe(32_400);
    expect(bench.VENUE_STALE_SECONDS).toBe(900);
    // Contract freshness window (gates the passive LP, D30 amendment): 2 periods in both.
    expect(REPLAY_CONFIG.staleAfterS).toBe(2 * H8);
    // DV01 cap: the deployed 50_000 units (0.05 fUSD/bp at 300 s) scaled by 28800/300 = 96; inventory cap unchanged.
    const deployed = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../contracts/deployments/testnet.json"), "utf8")) as { period: string; caps: { maxDv01: string; maxInventoryNotional: string } };
    expect(deployed.period).toBe("300");
    expect(deployed.caps.maxDv01).toBe("50000");
    expect((deployed.caps as unknown as { staleAfter: string }).staleAfter).toBe(String(2 * 300));
    expect(REPLAY_CONFIG.caps.maxDv01).toBeCloseTo((50_000 / 1e6) * (H8 / 300), 12);
    expect(REPLAY_CONFIG.caps.maxInventory * 1e6).toBe(Number(deployed.caps.maxInventoryNotional));
  });
  it("the Oct-2025 window sits inside the warm-up span on the 8h grid", () => {
    const { warmupStartS, windowStartS, windowEndS, periodSeconds } = REPLAY_CONFIG;
    expect(warmupStartS).toBeLessThan(windowStartS);
    expect(windowStartS).toBeLessThan(windowEndS);
    for (const t of [warmupStartS, windowStartS, windowEndS]) expect(t % periodSeconds).toBe(0);
  });
});
