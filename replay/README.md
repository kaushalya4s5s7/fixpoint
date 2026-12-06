# replay (W6)

Deterministic Oct-2025 scenario (spec §5.7): a passive LP and the Fixpoint MM quote fixed-for-floating swaps on HBAR funding from
2025-10-03 to 2025-10-17, face the same seeded taker flow, and are settled with the contract's maths. The Fixpoint MM is the live
agent's code, unchanged: `buildPerceptionInput` and `decideMm` from `@fixpoint/market-maker`, over a benchmark series built with the
live rule (`quant.computeBenchmark`). Output: `results/oct2025.json` and its hash in `results/oct2025.hash` (the headline number overstates the LLM; read "Result").

## The two MMs (D30)

- **Passive LP:** each period it quotes around the quant theo with the half-spread the agent would quote when calm and flat:
  quant `buildQuotes` at inventory 0, spread and size multipliers 1, the live quote defaults (same σ fit, same A–S term, same
  `minHalfSpread` floor). Fixed size (the base size), no inventory skew, no LLM, no pause. Short or non-finite history gives
  no quotes (like the agent's short-history / quote-error SKIP). The two MMs start from the same
  base spread, so the passive is not narrower by construction. (Before D30 the passive quoted a fixed 0.02 APR half-spread
  against the agent's calm ~0.025, and most of the agent's lead came from that width gap.)
- **Fixpoint MM:** the live agent. It adds Avellaneda–Stoikov inventory skew, the buffered caps check, and the LLM perception
  (widen, shrink, pause; clamped in code).

The summary splits the result into books that all run in one deterministic pass (one hash; D30, decided before any tape was
recorded). Every book faces the same taker stream (its own `mulberry32(takerSeed)` copy):

| line | what it is |
|---|---|
| passive (isFresh) | the headline baseline: the passive LP, quoting whenever the contract accepts opens |
| passive (no post, no trade) | the same passive LP under the agent's freshness rule: it never quotes in a period without a posted rate |
| agent, quant-only | the agent with `mockCalmPerceiver` (always calm: the quant core alone) |
| agent, with tape | the agent with the recorded LLM tape (`pnpm replay`; empty on a `--mock` run) |
| cost of failing closed | passive (isFresh) − passive (no post, no trade): what rule 3 costs, measured on the passive; it counts against the agent |
| quant skew/σ | agent quant-only − passive (no post, no trade): A–S inventory skew, buffered caps and the σ path, with the same freshness rule on both sides |
| LLM | agent with tape − agent quant-only |

These add up: agent − passive (isFresh) = quant skew/σ + LLM − cost of failing closed. A negative agent − passive therefore does
not by itself mean the skew loses money; read the three parts.

## Conventions

- Period = 8h on a UTC grid (00/08/16). `dt = 28800 / 31_536_000`.
- A grid point's venue reading is the mean funding print in `(t − 8h, t]`. Hourly venues average their 8 prints; 8h venues contribute their single print.
- **Freshness (D30 amendment, conservative against the agent).** The two MMs follow different rules on purpose:
  - The **agent** keeps its fail-closed rule (rule 3): with no posted rate this period (DEGRADED or JUMP_PENDING) it SKIPs
    `stale-rate` and quotes nothing, as it does live.
  - The **passive** is a naive baseline that quotes whenever the contract would accept an open: `FundingSwap.isFresh()`, i.e.
    now − postedAt of the last posted period ≤ `staleAfter` (2 periods, as deployed). It keeps quoting through a gap of up to 2
    periods and stands aside once the contract is stale. Each row records `contractFresh`.
  - A period with no post pays nothing to either book.
  - **Cost of the agent's caution on this data:** one period, 2025-10-11T00 (DEGRADED, hours after the 2025-10-10 liquidation
    cascade). The isFresh passive quotes there and fills 2 swaps (3 more fills over the run); the agent SKIPs. That is the
    "cost of failing closed" line: about 13.98 fUSD (passive 37.44 vs 23.46 under the no-post rule, mock run).
  - The old convention (neither MM trades without a posted rate) is still reported, as the "passive (no post, no trade)" book.
    It favoured our agent as a headline, so D30 replaced it there.
- Each quote fills at most once (nonce). Fills go through the contract's `open` checks: inventory and DV01 caps without buffer,
  with the D29 M5 exception (a fill that strictly reduces |risk| passes above a cap), `MIN_NOTIONAL` 100 fUSD, `MAX_LIVE` 32 live
  swaps, and 8 live swaps per taker (D27). The passive drops a quoting side if a full fill would breach a cap (no buffer, and no
  M5 exception on the quoting side); the agent uses its own buffered check (`buildQuotes`).
- **What binds on this data.** Peak |inventory| is 70k fUSD (cap 500k), peak DV01 about 0.06 fUSD/bp (cap 4.8), and there are at most
  15 live swaps in any book (15 for the isFresh passive, 13 for the no-post passive and the agent; `MAX_LIVE` 32). So the inventory and DV01 caps, `MAX_LIVE` and M5 never bind here; they are covered by unit tests
  only (`test/market.test.ts`). The 8-per-taker limit does bind: taker 0 is refused one fill in each book (mock run).
- **Settlement** uses the contract's formula through the shared `periodPaymentUnits`: fUSD base units, rates as WAD rounded to
  1e-9 APR (like a quote), truncation toward zero, accumulated as integers. Every book uses the same path.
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
| contract `staleAfter` | 2 periods (57600 s) | 600 s (2 periods) | same in periods; gates the passive only (D30 amendment) |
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
- Possible hindsight: Gemini 3.5 flash-lite was trained after October 2025 and may know what happened. The prompt carries no dates
  (only rates, venue readings and the headlines), and the recorded reasons cite only the visible headlines and rate facts, but
  we cannot rule out that it recognised the episode.

**The recorded tape.** `llm-tape.json` is one real run of `gemini-3.5-flash-lite` (the live `LLM_MODEL` default), recorded
2026-12-06T09:13:55Z by `scripts/record-tape.ts`, with `promptHash`
`0x5ffa59d0d3e66a99d053c89b6c39ed655fe1665c874befac1f6364f3477608c8`. It holds 42 calls (14 days × 3 decisions), and all 42
returned a valid answer (no `ok: false` entries). A failed call would be stored as `ok: false` and replay as the cautious default,
exactly as live. There are no retries. The recorder paces calls 6 s apart. A first attempt sent the calls back to back: HTTP 429
(rate limit) hit 27 of 42 after the first 14, so that tape was discarded and re-recorded with pacing. Nothing else was changed
between the two attempts, and only the second tape was ever replayed for a result.

`pnpm replay -- --mock` runs with no LLM (the quant-only line) and writes `results/oct2025.mock.json` (git-ignored). It never
writes or checks the committed hash.

## Result (published: `results/oct2025.json`, hash `0x29686378c291ab8bcc365812e11a9afb91272015554b2465518bf3a1b8e81d7b`)

**What this shows:** an agent that widens ×2.5 and halves size in stress loses far less through the 10-10/10-11 crash (max
drawdown 2.56 vs passive 35.40). The LLM's *timing* adds about 5 fUSD and halves drawdown (4.78 → 2.56) over widening all the
time. Most of the +72 "LLM" line is spread width, which this taker model makes nearly free.

All lines below are books in the one hashed run (`summary.decomposition`):

| line | fUSD |
|---|---|
| passive (isFresh), the headline baseline | 37.44 (56 fills, 560k volume, max drawdown 35.40) |
| passive (no post, no trade) | 23.46 |
| agent, quant core only | 24.05 |
| agent, with the LLM tape (under price-insensitive noise flow) | 96.40 (50 fills, 315k volume, max drawdown 2.56) |
| agent, always wide (constant ×2.5 spread, ×0.5 size, no LLM) | 90.99 (52 fills, max drawdown 4.78) |
| cost of failing closed (counts against the agent) | 13.98 |
| quant skew/σ | +0.60 |
| LLM (mostly spread width; timing ≈ +5, see below) | +72.35 |
| LLM timing over always-wide (tape − always-wide) | +5.41 |
| agent − passive (isFresh) = +0.60 + 72.35 − 13.98, under price-insensitive noise flow | +58.96 |

The always-wide book uses ×2.5 / ×0.5 because that is the tape's own most common answer (28 of 42 decisions), so the comparison is
not tuned to flatter or hurt the LLM.

The LLM labelled 28 decisions stressed, 11 calm and 3 panic. It paused once, at 2025-10-11T16 (panic, the period with −30% APR
funding), and unpaused at 2025-10-12T08. Through the 10-10/10-11 crash the passive's PnL fell from 53.2 to 22.9 fUSD (inventory
up to 70k payer); the agent's stayed between 56.8 and 59.4 (inventory 5k to 20k).

**Why the LLM line is mostly width.** Noise takers here trade at any price, so a wider spread loses no noise flow and only turns
away informed takers. `pnpm --filter @fixpoint/replay sensitivity` reruns the agent with other perceivers (diagnostic only, not
hashed):

| agent perceiver | agent PnL | max drawdown |
|---|---|---|
| the tape | 96.40 | 2.56 |
| the tape with its pause removed (counterfactual: recorded answers held fixed although later prompts would differ) | 96.26 | 2.81 |
| constant spread ×2.5, size ×0.5 (always "stressed"; also the hashed always-wide book) | 90.99 | 4.78 |
| constant spread ×2.5, size ×1 | 182.21 | 9.48 |
| constant spread ×1.5, size ×0.5 (the cautious fallback) | 38.32 | 14.93 |
| constant spread ×1, size ×0.5 | 11.88 | 22.67 |

So the LLM's timing adds about 5 fUSD over always widening ×2.5 and halves the drawdown, and the pause adds about 0.1 fUSD. Its
size cuts cost money in this model (×2.5 at full size makes 182). The +72 says more about price-insensitive noise flow than about
the LLM's judgement. A taker model whose noise flow thins out as spreads widen would shrink that line, and we have not built
one. The parameters were not tuned after the tape was recorded.

## Run

```bash
pnpm replay -- --mock         # no LLM: quant core only
pnpm replay                   # with replay/llm-tape.json; writes results/oct2025.json and OVERWRITES results/oct2025.hash
pnpm replay -- --check        # with the tape; fails unless the hash equals the committed one (writes nothing)
pnpm --filter @fixpoint/replay record-tape                 # re-record llm-tape.json (needs GEMINI_API_KEY; changes the result)
pnpm --filter @fixpoint/replay sensitivity                 # the constant-perceiver diagnostic above
pnpm --filter @fixpoint/replay exec tsx src/seed-cli.ts   # rebuild data/seed-history.json (D22) from data/seed/*.csv
```

Plain `pnpm replay` rewrites the committed hash, so use it only to record a new result on purpose. CI and W8 must run only
`pnpm replay -- --check`.

The engine's golden test (`test/engine.test.ts`) fails if `test/golden.hash` is missing; `UPDATE_GOLDEN=1` rewrites it after an
intended change.

## Data

`data/{binance,bybit,hyperliquid}.csv`: HBAR perpetual funding 2025-07-01 to 2025-10-21 (C3: OKX has no history that far back).
`data/headlines.json`: 14 real headlines from 2025-10-01 to 2025-10-17, each with its publication time (UTC, from the page's
`datePublished` or byline), source and URL; every URL was opened while curating. Sources: The Block (9), Bloomberg via Bloomberg
Law and Bloomberg Government (3), CoinDesk (1), FXStreet (1). One gap: Bloomberg Law shows only the time of the version it
serves, so the tariff story carries the time of its third version (23:10Z), not of the first post. The LLM sees at most 5
headlines from the last 24 h before each decision, inside the prompt's untrusted-headlines block.
`data/seed/*.csv` (+ OKX) feed `data/seed-history.json`, the last 180 days of the 8h benchmark that the live MM and hedger prepend (D22).
