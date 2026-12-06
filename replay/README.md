# replay (W6)

Deterministic Oct-2025 scenario (spec §5.7): a passive LP and the Fixpoint MM quote fixed-for-floating swaps on HBAR funding from
2025-10-03 to 2025-10-17, face the same seeded taker flow, and are settled with the contract's maths. The Fixpoint MM is the live
agent's code, unchanged: `buildPerceptionInput` and `decideMm` from `@fixpoint/market-maker`, over a benchmark series built with the
live rule (`quant.computeBenchmark`). Output: `results/oct2025.json` and its hash in `results/oct2025.hash`.

## Conventions

- Period = 8h on a UTC grid (00/08/16). Tenor = 9 periods (3 days). `dt = 28800 / 31_536_000`.
- A grid point's venue reading is the mean funding print in `(t − 8h, t]`. Hourly venues average their 8 prints; 8h venues contribute their single print.
- A period with no posted rate (DEGRADED or JUMP_PENDING) pays nothing, and neither MM can trade in it, because the contract's staleness gate applies to both.
- Each quote fills at most once (nonce). The contract's caps apply without buffer, as do the hardened `open` limits: `MIN_NOTIONAL` 100 fUSD, `MAX_LIVE` 32 live swaps, 8 live swaps per taker (D27), and a risk-reducing fill passes above a cap (D29 M5). The takers are a fixed population of 4 accounts (draw k of a period is account k).
- The passive half-spread is 0.02 APR. The Fixpoint MM's half-spread comes from Avellaneda–Stoikov at the live defaults (γ 0.5, k 50) with σ fitted on the history, which on this data is about 0.025 APR in calm periods.
- Parameters are the live defaults (`src/config.ts`; `test/config.test.ts` checks them against the shared config, e.g. `MAD_FLOOR_APR` 0.10). Caps: inventory 500k fUSD; DV01 4.8 fUSD/bp, the live 0.05 fUSD/bp at 300 s periods scaled to 8h periods.
- The MM's pause is modelled as on-chain: while paused it publishes nothing, and it lifts its own pause only after `MIN_PAUSE_SECONDS` (one period here) once the LLM stops asking and the quant core would quote.

## What the replay leaves out

- **Margin and liquidation.** The hardened contract liquidates a swap whose loser cannot pay or falls below its initial margin, with a close-out at the posted rate for the remaining periods (D26). The replay does not model margin, so it never liquidates: the PnL is the plain settlement cash flow of every swap to maturity.
- Large-trade approval (`approveLarge`), quote expiry inside a period, and gas.

## The LLM

The live MM asks an LLM for a regime, a spread widener, a size shrinker and a pause flag (clamped in code: it can only make quotes more
cautious). The replay replaces the LLM with `llm-tape.json`, recorded once from a real run. Each entry stores the hash of the exact
prompt input, and a changed input stops the replay (`TapeMismatchError`), so a stale tape cannot silently drive results.

**Status:** the tape is not recorded yet (W6 Task 6 needs an Anthropic credential), so there is no published result or committed hash yet.
`pnpm replay -- --mock` runs with a deterministic always-calm perceiver (the quant core alone, no LLM widening or pause) and writes
`results/oct2025.mock.json` (git-ignored); it never writes or checks the committed hash.

## Run

```bash
pnpm replay -- --mock         # no LLM: quant core only
pnpm replay                   # with replay/llm-tape.json; writes results/oct2025.json + .hash
pnpm replay -- --check        # with the tape; fails unless the hash equals the committed one
pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts   # rebuild data/seed-history.json (D22) from data/seed/*.csv
```

## Data

`data/{binance,bybit,hyperliquid}.csv`: HBAR perpetual funding 2025-07-01 to 2025-10-21 (C3: OKX has no history that far back).
`data/seed/*.csv` (+ OKX) feed `data/seed-history.json`, the last 180 days of the 8h benchmark that the live MM and hedger prepend (D22).
