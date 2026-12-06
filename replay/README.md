# replay (W6)

Deterministic Oct-2025 scenario (spec §5.7): a passive LP and the Fixpoint MM quote fixed-for-floating swaps on HBAR funding from
2025-10-03 to 2025-10-17, face the same seeded taker flow, and are settled with the contract's maths. The Fixpoint MM is the live
agent's code, unchanged: `buildPerceptionInput` and `decideMm` from `@fixpoint/market-maker`, over a benchmark series built with the
live rule (`quant.computeBenchmark`). Output: `results/oct2025.json` and its hash in `results/oct2025.hash`.

## The two MMs (D30)

- **Passive LP:** each period it quotes around the quant theo with the half-spread the agent would quote when calm and flat:
  quant `buildQuotes` at inventory 0, spread and size multipliers 1, the live quote defaults (same σ fit, same A–S term, same
  `minHalfSpread` floor). Fixed size (the base size), no inventory skew, no LLM, no pause. The two MMs start from the same
  base spread, so the passive is not narrower by construction. (Before D30 the passive quoted a fixed 0.02 APR half-spread
  against the agent's calm ~0.025, and most of the agent's lead came from that width gap.)
- **Fixpoint MM:** the live agent. It adds Avellaneda–Stoikov inventory skew, the buffered caps check, and the LLM perception
  (widen, shrink, pause; clamped in code).

The summary splits the result (D30, decided before any tape was recorded):

| line | what it is |
|---|---|
| passive | the passive LP's PnL |
| agent quant-only | the agent with `mockCalmPerceiver` (always calm: the quant core alone) |
| agent with tape | the agent with the recorded LLM tape (`pnpm replay`; empty on a `--mock` run) |
| quant contribution | quant-only − passive |
| LLM contribution | tape − quant-only |

A tape run also runs the quant-only agent alongside it (its own book, the same taker stream), so every line comes from one
deterministic run and is covered by its hash.

## Conventions

- Period = 8h on a UTC grid (00/08/16). `dt = 28800 / 31_536_000`.
- A grid point's venue reading is the mean funding print in `(t − 8h, t]`. Hourly venues average their 8 prints; 8h venues contribute their single print.
- **No trading without a posted rate (the replay's own convention).** A period with no posted rate (DEGRADED or JUMP_PENDING) pays
  nothing, and neither MM quotes in it. The agent SKIPs `stale-rate` as it does live, and the replay makes the passive stand aside
  too. The contract's gate alone would not force this: its `staleAfter` is 2 periods, so one missing post leaves it open. On this
  data it matters at one period, 2025-10-11T00 (DEGRADED). In a one-off variant where the passive quotes there, the passive ends
  at about 37.4 fUSD instead of 23.5 on the mock run (3 more fills, 2 of them in that period). So on this data the convention
  **favours the agent** by about 14 fUSD; it is not conservative against it. It is kept because a passive LP that quotes through a
  benchmark outage is not the baseline we mean, but read the agent − passive line with this in mind.
- Each quote fills at most once (nonce). Fills go through the contract's `open` checks: inventory and DV01 caps without buffer,
  with the D29 M5 exception (a fill that strictly reduces |risk| passes above a cap), `MIN_NOTIONAL` 100 fUSD, `MAX_LIVE` 32 live
  swaps, and 8 live swaps per taker (D27). The passive drops a quoting side if a full fill would breach a cap (no buffer, and no
  M5 exception on the quoting side); the agent uses its own buffered check (`buildQuotes`).
- **What binds on this data.** Peak |inventory| is 70k fUSD (cap 500k), peak DV01 about 0.06 fUSD/bp (cap 4.8), and there are at most
  13 live swaps (`MAX_LIVE` 32). So the inventory and DV01 caps, `MAX_LIVE` and M5 never bind here; they are covered by unit tests
  only (`test/market.test.ts`). The 8-per-taker limit does bind: taker 0 is refused one payer fill in each book (mock run).
- **Settlement** uses the contract's formula through the shared `periodPaymentUnits`: fUSD base units, rates as WAD rounded to
  1e-9 APR (like a quote), truncation toward zero, accumulated as integers. Both books use the same path.
- **Takers.** A fixed population of 4 accounts. Each period every account draws once: 3 uniform draws from
  `mulberry32(takerSeed)`, always consumed, so every book sees the same stream. With probability 0.3 a taker is informed: it sees
  every realized floating rate over the swap's tenor (all 9 future periods) and takes the side with positive total edge, if any.
  That is stronger than spec §5.7's "knows the next move", on purpose: it is the harshest adverse selection we can script.
  Otherwise the taker is noise: with probability 0.5 it trades a side drawn 50/50, if that quote exists. Every fill is
  10k fUSD (capped by the quote size).
- Parameters are the live defaults (`src/config.ts`; `test/config.test.ts` checks them against the shared config, e.g. `MAD_FLOOR_APR` 0.10).
- The MM's pause is modelled as on-chain: while paused it publishes nothing, and it lifts its own pause only after `minPauseSeconds`, once the LLM stops asking and the quant core would quote.

## Timing differences from live

The live desk runs 300 s periods; the replay runs on the 8h funding grid of the real data, so every knob measured in time differs.
`test/config.test.ts` asserts each one against the live default, and `src/config.ts` gives the reasons:

| knob | replay | live | why |
|---|---|---|---|
| period | 28800 s (8h) | `PERIOD_SECONDS` 300 | the native period of the Oct-2025 funding history |
| tenor | 9 periods (3 days) | `N_PERIODS` 12 (1 h) | no choice keeps both the count and the length; 9 lets every window swap run off inside the fetched data (12 would not) |
| min MM pause | 1 period (8h) | `MIN_PAUSE_SECONDS` 600 (2 periods) | 2 periods would be 16 h, longer than most of the stress it reacts to |
| quote TTL | 1 period | `QUOTE_TTL_SECONDS` 60 | one decision per period; intra-period expiry is not modelled |
| headline window | 86400 s (3 periods) | 1800 s (6 periods, hard-coded in `agents/market-maker/src/io.ts`) | 30 min would show a headline to at most one decision on an 8h grid |
| venue staleness | 32400 s (9h) | `VENUE_STALE_SECONDS` 900 | one 8h-window reading per grid point; an 8h venue's print can be 8h old |
| DV01 cap | 4.8 fUSD/bp | 50_000 units = 0.05 fUSD/bp | DV01 per fUSD scales with period length: × 28800/300 = 96 |

## What the replay leaves out

- **Margin and liquidation.** The hardened contract liquidates a swap whose loser cannot pay or falls below its initial margin, with a close-out at the posted rate for the remaining periods (D26). The replay does not model margin, so it never liquidates: the PnL is the plain settlement cash flow of every swap to maturity.
- Large-trade approval (`approveLarge`), quote expiry inside a period, and gas.

## The LLM

The live MM asks an LLM for a regime, a spread widener, a size shrinker and a pause flag (clamped in code: it can only make quotes more
cautious). The replay replaces the LLM with `llm-tape.json`, recorded once from a real run. The replay itself never calls an LLM and
does not depend on any provider SDK; only the recorder does, through the MM's own `perceive`.

- The tape header stores the model id and `promptHash` = `sha256Hex(SYSTEM_PROMPT)` of the MM's perception prompt. The replay refuses
  a tape whose model differs from the configured `LLM_MODEL` or whose prompt hash differs from the current prompt (`TapeMismatchError`).
- Each entry stores the hash of the exact prompt input. A changed input stops the replay (`TapeMismatchError`), so a stale tape
  cannot silently drive results.

**Status:** the tape is not recorded yet (W6 Task 6 needs an LLM credential), so there is no published result or committed hash yet.
`pnpm replay -- --mock` runs with no LLM (the quant-only line) and writes `results/oct2025.mock.json` (git-ignored). It never
writes or checks the committed hash.

## Run

```bash
pnpm replay -- --mock         # no LLM: quant core only
pnpm replay                   # with replay/llm-tape.json; writes results/oct2025.json and OVERWRITES results/oct2025.hash
pnpm replay -- --check        # with the tape; fails unless the hash equals the committed one
pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts   # rebuild data/seed-history.json (D22) from data/seed/*.csv
```

Plain `pnpm replay` rewrites the committed hash, so use it only to record a new result on purpose. CI and W8 must run only
`pnpm replay -- --check`.

The engine's golden test (`test/engine.test.ts`) fails if `test/golden.hash` is missing; `UPDATE_GOLDEN=1` rewrites it after an
intended change.

## Data

`data/{binance,bybit,hyperliquid}.csv`: HBAR perpetual funding 2025-07-01 to 2025-10-21 (C3: OKX has no history that far back).
`data/seed/*.csv` (+ OKX) feed `data/seed-history.json`, the last 180 days of the 8h benchmark that the live MM and hedger prepend (D22).
