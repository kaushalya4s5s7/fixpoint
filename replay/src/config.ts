import type { ReplayConfig } from "./types";

const iso = (s: string) => Math.floor(Date.parse(s) / 1000);
const H8 = 28_800;

/**
 * Live defaults (W0 config, W1 deploy) for every shared knob, so the replay judges the same policy that runs on testnet.
 * `test/config.test.ts` asserts the bench and quote knobs equal the shared config defaults (e.g. MAD_FLOOR_APR 0.10), and asserts
 * each timing difference below against the live value, so a change to a live default fails visibly.
 *
 * Timing differences from live. The live desk runs 300 s periods (a demo-speed clock); the replay runs on the 8h funding grid,
 * because that is the native period of the Oct-2025 venue history. Every knob that is measured in time therefore differs:
 * - periodSeconds 28800 (live PERIOD_SECONDS 300): one period = one 8h funding interval of the real data.
 * - nPeriods 9 = 3 days (live N_PERIODS 12 = 1 h): neither choice keeps both the period count and the calendar length. 9 lets
 *   every swap opened in the window run off inside the fetched data (it ends 2025-10-21, 12 periods after the window; the run-off
 *   needs nPeriods + 1, and 12 would need 13).
 * - minPauseSeconds 28800 = 1 period (live MIN_PAUSE_SECONDS 600 = 2 periods): 2 periods here would be 16 h, so a pause would
 *   outlast most of the stress it reacts to; one period is the shortest pause the 8h grid can express.
 * - quoteTtlS 28800 = 1 period (live QUOTE_TTL_SECONDS 60, under one 300 s period): a quote lives for the period it was made in,
 *   since the replay decides once per period; intra-period expiry is not modelled (README "What the replay leaves out").
 * - headlineWindowS 86400 = 3 periods (live 1800 s = 6 periods, hard-coded in agents/market-maker/src/io.ts): 30 min would show
 *   the LLM a headline at most once on an 8h grid; 24 h keeps the news in view for the decisions it could plausibly affect.
 * - bench.venueStaleSeconds 32400 = 9 h (live VENUE_STALE_SECONDS 900 at a 60 s poll): the replay reads one 8h-window reading
 *   per grid point, so an 8h venue's print can be up to 8h old at the grid time (8h + 1h slack).
 * - staleAfterS 57600 = 2 periods (deployed caps.staleAfter 600 = 2 × 300 s periods): the contract's freshness window, kept at
 *   2 periods. It gates the passive LP only (D30 amendment); the agent keeps its own fail-closed rule (no quote without a posted rate).
 * - caps.maxDv01 4.8 fUSD/bp (deployed 50_000 units = 0.05 fUSD/bp at 300 s): DV01 per fUSD scales with period length, so the cap
 *   is scaled by 28800/300 = 96, the same book in tenor terms. maxInventory = the deployed 500k fUSD, unchanged.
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
  takers: { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 },
  takerSeed: 20_251_010,
  minPauseSeconds: H8,
  headlineWindowS: 86_400,
  quoteTtlS: H8,
  staleAfterS: 2 * H8,
  model: "gemini-3.5-flash-lite",
};
