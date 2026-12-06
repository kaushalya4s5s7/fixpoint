import type { ReplayConfig } from "./types";

const iso = (s: string) => Math.floor(Date.parse(s) / 1000);
const H8 = 28_800;

/**
 * Live defaults (W0 config, W1 deploy) for every shared knob, so the replay judges the same policy that runs on testnet.
 * `test/config.test.ts` asserts the bench and quote knobs equal the shared config defaults (e.g. MAD_FLOOR_APR 0.10 after the
 * D7 amendment). The one deliberate difference: venueStaleSeconds is 9h, not the live 900 s, because the replay reads one
 * 8h-window reading per grid point (an 8h venue's print can be up to 8h old at the grid time).
 * Caps: maxInventory = live CAP_MAX_INVENTORY (500k). DV01 per fUSD scales with period length, so the live cap
 * (50_000 units = 0.05 fUSD/bp at 300 s periods) is scaled by 28800/300 = 96 → 4.8 fUSD/bp: the same book in tenor terms.
 */
export const REPLAY_CONFIG: ReplayConfig = {
  warmupStartS: iso("2025-07-01T00:00:00Z"),
  windowStartS: iso("2025-10-03T00:00:00Z"),
  windowEndS: iso("2025-10-17T00:00:00Z"),
  periodSeconds: H8,
  nPeriods: 9,
  bench: { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.1, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
  quote: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: H8, lookback: 540 },
  caps: { maxInventory: 500_000, maxDv01: 4.8 },
  passiveHalfSpread: 0.02,
  takers: { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 },
  takerSeed: 20_251_010,
  minPauseSeconds: H8,
  headlineWindowS: 86_400,
  model: "claude-sonnet-5-5",
};
