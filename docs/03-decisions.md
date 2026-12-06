# 03 · Decisions (lightweight ADRs)

Each entry: decision · why · what we gave up. Change an entry here before changing the code.

## D1 · TypeScript everywhere; quant ported from Python
- **Why:** Hedera Agent Kit and `@hashgraph/sdk` are TypeScript-first. One language for agents, scripts, dashboard and tests. The port is small (about 10 pure functions in `hedges.py`).
- **Guard:** parity fixtures generated from `nautilus_lab/hedge_lab/hedges.py`. TS must match to 1e-12.
- **Gave up:** reusing numpy directly.

## D2 · Our own minimal swap contract
- **Why:** Hedera has no rates protocol to plug into. The brief allows "build your own protocol".
- **Gave up:** composability with an existing venue. We keep the contract small so it can be audited by reading.

## D3 · Underlying = HBAR perp funding from ≥3 off-chain venues (fallback BTC)
- **Why:** the asset is native to the track, so judges care about it. Several venues exist (Loris lists 17).
- **Risk:** some venues list HBAR with 4h or 1h intervals, so normalisation must be per symbol (crux C2).

## D4 · RFQ with EIP-712 signed quotes, not an AMM and not an on-chain order book
- **Why:** Law 3. A passive AMM is the thing we are arguing against. Signed quotes let the MM reprice every tick for free and only pay gas on fills. The contract enforces caps on every fill.
- **Gave up:** on-chain price discovery between several MMs (v2: allow more MMs).

## D5 · The LLM has asymmetric authority
- **Why:** measured LLM value is cutting risk, and the measured failure is aggression. Injection is the main attack. See `01-thesis.md`.
- **Rule:** LLM output is clamped in code (spread ≥ 1×, size ≤ 1×, the hedger's CVaR limit can only go down). Malformed output is treated as cautious.

## D6 · Decision before action, linked on-chain
- **Why:** an audit trail written after the trade is a diary. Writing first and linking `decisionSeq` / `hcsSeq` into the transaction makes the order provable from public data (`pnpm verify`).

## D7 · The benchmark has no LLM
- **Why:** "the oracle is the contract". The reference rate must be reproducible by anyone from venue data plus the rule.
- **Amendment (interfaces-v1.1), outlier band:** `MAD_FLOOR_APR` default 0.01 -> 0.10, so the band is `OUTLIER_MAD x MAD_FLOOR_APR` = 0.5 APR, equal to `MAX_JUMP_APR`. A W3 review measured real cross-venue dispersion over Jul-Oct 2025 (binance/bybit/hyperliquid, 8h): deviation from the median is p90 0.117, p95 0.21, p99 0.45 APR. With the old floor (band 0.05 APR) a real venue was flagged 23% of the time, and with one of 4 venues down the benchmark was DEGRADED 36% of the time. With the new floor those are about 1% and 1.6%, and a -3 APR bad print is still rejected by a wide margin.
- **Gave up:** a tighter band that also rejected honest venues.

## D8 · Collateral = fUSD, an HTS test token we mint
- **Why:** testnet USDC liquidity on Hedera is unreliable, and an HTS token lets us use HIP-336 allowances natively.
- **Disclosed** in the honesty table.

## D9 · Compressed periods in the live demo (300 s); the real config is 3600 s
- **Why:** a judge can't wait an hour for a settlement. The replay uses real timestamps.

## D10 · The replay uses recorded LLM outputs
- **Why:** determinism (the same hash every run). The tape is recorded from one real run and committed. The live agents always call the model.

## D11 · No CEX hedging of the MM book
- **Why:** scope and keys. The MM computes and logs the hedge it would place (short perp / long spot, per `tum_rnd_prep/07 §3`) but does not execute it.

## D12 · Jump confirmation via `postRateJump`
- **Why:** the contract cannot read HCS. `postRate` enforces `|Δ| ≤ maxJumpWad`. `postRateJump(period, aprWad, hcsSeq)` skips that check and emits `jumpConfirmed = true`. `verify` fails if the referenced RATE message's status is not `JUMP_CONFIRMED`. Periods must strictly increase, and they may skip. A period with no posted rate pays nothing: it is never settled at zero or at a guess.
- **Gave up:** posting a rate that skips the jump check without an on-chain proof (verify checks it after the fact).

## D13 · Every agent transaction carries a decision link, and the human gate lives on-chain
- **Why:** the signature becomes `setPaused(bool, uint64 decisionSeq)`. A new function `approveLarge(address taker, uint256 maxNotional, uint64 decisionSeq)` can be called only by the approver. `open` with `notional > caps.largeNotional` consumes that allowance. The hedger wraps `approveLarge` in a Hedera scheduled transaction whose payer is the human approver, so it runs only once the human signs (crux C5). The fallback, with the same interface, is that the human calls `approveLarge` directly.
- **Gave up:** a pure HCS-only approval.
- **Amended (W0 review M3):** `cancelNonce(uint256)` carries no `decisionSeq`. It is a manual/maintenance call (MM or owner retiring a signed quote nonce) and sits outside the set of transactions `verify` checks. No agent calls it in its decision loop. The frozen interface is unchanged; this is disclosed in the honesty table.
- **Amended (W5 review I3):** margin funding (treasury pull, approve, deposit) carries no decisionSeq (the frozen interface has none); it happens only after a HEDGE DECISION and is linked to it by order; verify does not check it.

## D14 · The decision rules live in `packages/quant`
- **Why:** that covers the benchmark rule (`computeBenchmark`), the MM quote builder (`buildQuotes`, `applyPerception`) and the hedge chooser. The live agents and the replay then run identical code, and rule 1 holds by construction.
- **Gave up:** agents owning their own maths.

## D15 · The demo injection channel is the NEWS topic
- **Why:** its messages have `type` `HEADLINE`, `INJECT` (a fake venue print) or `CONTROL` (halt the benchmark). Only the NEWS poster key can submit to NEWS (topic submit key; see D24, which replaced the operator key here). The benchmark honours INJECT and CONTROL only when `DEMO_MODE=1`. This is disclosed in the honesty table.
- **Gave up:** an out-of-band injection API.

## D16 · Hardhat 2 with TS tests, ethers 6 and OpenZeppelin 5
- **Why:** it keeps one language across the repo, and ABI export is trivial.
- **Gave up:** Foundry's speed.

## D17 · A shared seeded PRNG (mulberry32)
- **Why:** it is implemented the same way in TS and in the Python reference. The quant functions that have no `hedges.py` source (`stressMove`, `simulateFloatingSums`, `chooseHedgeRatio`, `avellanedaStoikov`) get a Python reference in `packages/quant/parity/reference.py`, so parity at 1e-12 covers them too.
- **Gave up:** numpy's RNG.

## D18 · Money flow
- **Why:** the treasury grants the hedger a HIP-336 fUSD allowance. The hedger pulls from the treasury with an approved transfer, then approves the contract and deposits. Overspending is refused by the network (`AMOUNT_EXCEEDS_ALLOWANCE`). The MM is funded directly.
- **Gave up:** a single-hop deposit.

## D19 · One MM per contract, and takers are permissionless
- **Why:** the constructor fixes the `mm`, `benchmark` and `approver` addresses. Agent accounts use ECDSA keys with an EVM alias, so EIP-712 signatures recover to their EVM addresses.
- **Gave up:** multiple MMs (v2).

## D20 · LLM perception setup
- **Why:** (superseded by the amendment below) the model is `claude-sonnet-5-5` with structured outputs (`messages.parse` + `zodOutputFormat`), `effort: "low"`, a timeout of `LLM_TIMEOUT_MS` (8 s) and no retries. A refusal, timeout, API error or schema failure all lead to the cautious default. Headlines are passed as untrusted data.
- **Gave up:** retries (a retry would delay a cautious default).
- **Amended 2026-12-06 (user decision):** the provider is Google Gemini (`gemini-3.5-flash-lite`, the `LLM_MODEL` default) through the Gemini Developer API REST endpoint `v1beta/models/{model}:generateContent`, called with plain `fetch` (no SDK). The key is `GEMINI_API_KEY` and travels only in the `x-goog-api-key` header, never the URL; error strings never contain it. Structured output uses `responseMimeType: "application/json"` plus `responseJsonSchema` built with `z.toJSONSchema` (the `$schema` marker stripped), and the result is still checked with the zod schema. The contract is unchanged: `askStructured` never throws. The timeout is `LLM_TIMEOUT_MS` via `AbortSignal.timeout`, with no retries. A missing key, HTTP error (`api <status>`), blocked prompt (`promptFeedback.blockReason`), finishReason other than `STOP`, unparsable JSON or schema mismatch all give `ok:false`, so the cautious default applies. The Anthropic path (`claude-sonnet-5-5`, `messages.parse`, `effort: "low"`) is removed, along with the `@anthropic-ai/sdk` dependency.

## D21 · `chooseHedgeRatio` tie rule
- **Why:** candidate ratios are distinct, so "ties go to the higher mean" never fires. The rule reduces to choosing the smallest feasible ratio. If no ratio is feasible, it returns the largest ratio with `feasible: false`. Net income is measured as the average APR over the tenor. **`cvarLimit` is the largest tolerated tail loss** (APR): a ratio is feasible when `CVaR95(net) ≥ −cvarLimit`. That makes the spec's "the LLM may only lower `cvarLimit` = hedge more" literally true.
- **Gave up:** a mean-based tie-break.

## D22 · Seed history for the live demo
- **Why:** the live MM and hedger prepend `replay/data/seed-history.json`, the last 180 days of the 8-hour HBAR benchmark, to the live period series. Without it, the OU fit has too few points in a 300 s-period demo. This is disclosed: each seed element is treated as one period.
- **Gave up:** a pure live history (disclosed).

## D23 · Hedge sizing arithmetic lives in `decideHedge`
- **Why:** the ratio comes from quant (`chooseHedgeRatio`). Turning it into a trade (target = ratio × carry, delta vs already hedged, capped by the quote size, min-trade skip) is plain deterministic arithmetic in W5 `decide.ts` over quant outputs and contract state. The LLM cannot reach it. Rule 1 holds in substance; this records the exception to "all in quant" rather than reopening the frozen quant surface.
- **Gave up:** a hedge-sizing function in the frozen quant surface.

## D24 · NEWS is posted by a dedicated NEWS_POSTER account, never the operator/owner
- **Why:** NEWS is posted by a dedicated `NEWS_POSTER` account, never the operator/owner. The hosted dashboard holds only `NEWS_POSTER_*` and `HEDGER_*` (the latter for attack 4, disclosed). The operator key owns the contract (`setCaps`) and must never sit in a Vercel env. `setup-testnet.ts` creates the poster account and makes its key the NEWS topic submit key; the first NEWS topic had no admin key, so it was replaced by a new topic (with the operator as admin key, so later rotations are an update, not a new topic).
- **Gave up:** one fewer account; the old NEWS topic id (any messages on it are abandoned).

## D25 · The frozen HCS schemas extend spec §6
- **Why:** `packages/shared/src/schemas.ts` (v1) adds fields the spec's §6 sketch does not list. `DECISION.llm` is `null` or `{ model (≤40 chars), regime ("calm"|"stressed"|"panic"), fallback: boolean, proposed: record<string, number|boolean|null>, applied: record<string, number|boolean>, reason (≤240 chars) }`. Each RATE `venues[]` entry is `{ id, apr, intervalH, ageS, outlier, stale }` (adds `stale`). NEWS messages have `agent: "dashboard"`, `source: "demo"` and a `type` discriminator: `HEADLINE` (`headline`), `INJECT` (`venue`, `apr`, `ttlS`) or `CONTROL` (`target: "benchmark"`, `action: "halt"|"resume"`, `ttlS`).
- **Gave up:** a literal match with the spec text; the schemas are the source of truth for the wire format.

## D26 · Liquidation is a close-out at the posted rate
- **Why:** spec §5.3 says "closed at the posted rate"; the old behaviour (drop the swap on breach) let the loser walk away from the remaining tenor, which is a free option. When `settle(period)` liquidates a swap, the loser of that period also pays the winner a close-out of `min(loserMargin, |pay| × remaining)`, where `pay = notional × (K − F_posted) × periodSeconds / (YEAR × WAD)` is computed with the same multiply order and truncation toward zero as `periodPaymentUnits` (packages/shared/src/units.ts) and `remaining = endPeriod − period − 1` is the number of periods left after the one being settled. A swap is liquidated when its loser could not pay the period in full, or when the loser's margin after all of this period's payments is below its `requiredIM` (the live set before any close). `settle` works in three passes so the outcome does not depend on the order of `_live` (which swap-and-pop permutes): (1) pay every swap's period amount, in ascending swap id; (2) decide liquidations on the post-payment margins against IM over the unchanged live set; (3) pay close-outs (ascending id), then close matured and liquidated swaps. If a loser cannot cover all of its obligations in one period, they are met in ascending swap id (oldest first). `Settled(period, id, receiverPnl)` is emitted once per paying swap per period, and `receiverPnl` is the amount actually moved (signed, positive = to the receiver), capped by margin; for a liquidated swap it includes the close-out. A swap whose period PnL is exactly zero has no loser and is not liquidated that period, even if the payer is under IM. Two consequences, stated on purpose: (a) a loser who is short on a swap's **last** period pays what it has and the swap is reported `Matured`, not `Liquidated` (there is no remaining tenor to close out); (b) pass 1 does not net a loser's gains and losses within a period: each swap's amount is moved on its own, oldest first, so a loser whose margin runs out on an older swap can be short on a newer one even if a later swap would have paid it. A swap that matures with all of its periods skipped emits `Matured` and no `Settled`.
- **Gave up:** the simple drop-on-breach rule; pro-rata sharing of a shortfall across a loser's swaps; intra-period netting.

## D27 · Minimum fill size and a per-taker live-swap limit
- **Why:** with `notional = 1` the IM rounded to 0, so anyone could read the public QUOTES topic and fill all `MAX_LIVE` (32) slots with dust, blocking every `open` for a full tenor. `open` now reverts `ExceedsQuoteSize` below `MIN_NOTIONAL` = 100 fUSD (100e6 units) or above `MAX_NOTIONAL` = 1e18 units (an explicit bound before the int casts), reverts `InsufficientMargin(taker)` if the taker's `requiredIM` is 0 after the open, and reverts `TooManySwaps` when the taker already has `MAX_LIVE_PER_TAKER` = 8 live swaps. The existing errors are reused; the frozen interface is unchanged. **Correction (re-review):** a taker posts IM, not notional, so the limit does not make filling the book expensive. Filling all 32 slots with 100 fUSD, 1-period swaps costs about 0.18 fUSD of margin in total (32 × 100 fUSD × 300 s / YEAR × 0.5 stress ≈ 32 × 0.00476), plus 4 fUSD-holding accounts and 32 MM quote nonces, and it blocks new fills for one tenor. This is acceptable because fUSD is a test token that only the treasury distributes: there is no faucet, so the 4 accounts must come from us. Adding a public faucet would need a taker allowlist first. Disclosed in the honesty table. `MAX_LIVE` (32) and `MAX_LIVE_PER_TAKER` (8) stay as they are.
- **Gave up:** fills below 100 fUSD; a taker (e.g. the hedger) holding more than 8 live swaps at once.

## D28 · Periods are tied to time, and IM lapses after a dead oracle
- **Why:** periods were free numbers, so the benchmark could post far-future periods. `postRate`/`postRateJump` now require `period ≤ block.timestamp / periodSeconds + 1` (the shared `currentPeriod` plus one, for clock skew at a boundary) and revert `WrongPeriod(currentPeriod + 1, period)` otherwise; the "next expected" value in `WrongPeriod` saturates instead of overflowing at `type(uint64).max`. `requiredIM` ignores a swap once `endPeriod + GRACE_PERIODS ≤ currentPeriod` (`GRACE_PERIODS` = 12), so a dead oracle cannot lock margin forever. The swap still settles if rates for its periods arrive later; a loser who withdrew in the meantime pays only what remains and is liquidated (D26). The constructor rejects `periodSeconds = 0`. **Backlog (re-review):** the IM lapse applies only when no posted-but-unsettled period exists at or after the swap's settle cursor (`from = max(startPeriod, lastSettled + 1)`): if the oracle is alive and only the settler is dead, IM stays until someone settles (`settle` is permissionless), so a loser cannot withdraw ahead of a payment that is already priced. **Rate bound (re-review):** one absurd rate could make `settle` overflow and revert for that period forever (settlement must go in period order). `_post` (postRate, postRateJump and the first post) requires `|aprWad| ≤ MAX_ABS_APR_WAD` = 10e18 (1000% APR) with the message "rate: bound", and `open` requires `|q.fixedAprWad| ≤ MAX_ABS_APR_WAD` with "quote: apr bound". With notional ≤ 1e18 units (D27), `notional × (K − F) × periodSeconds × remaining` then stays far inside int256. This also bounds the D12 jump path: `postRateJump` skips the jump check but not this bound.
- **Gave up:** posting arbitrary (test) period numbers on-chain; IM that never lapses; funding prints beyond ±1000% APR (the benchmark must report them as an outage instead).

## D29 · Smaller contract rule changes from the W1 security review
- **Why:** (M1) signatures are checked with `ECDSA.tryRecover`, so a malformed signature reverts `BadSignature` instead of an OpenZeppelin error. (M3) `approveLarge` rejects `decisionSeq == 0` with `MissingDecision` (D13: every agent and human gate action carries a decision link; the hedger's schedule and `approve-direct` always pass an HCS sequence number, which starts at 1). (M4) `setCaps` and the constructor check bounds: every cap non-zero, `maxJumpWad > 0`, `staleAfter ≥ periodSeconds`, `periodSeconds ≤ staleAfter ≤ 24 × periodSeconds` (re-review: an owner cannot effectively switch the staleness gate off), `0 < stressMoveWad ≤ 5e18` (plain `require` strings, so no new interface errors). (M5) a fill that strictly reduces `|mmInventory|` (or DV01) is allowed even if the result is still above a lowered cap, so the MM can always be de-risked.
- **Gave up:** nothing material; caps can no longer be set to values that disable a check by accident (0 stress, 0 jump).

## D30 · The replay's passive LP quotes the agent's calm A–S half-spread, and the summary splits quant from LLM
- **Why:** the W6 review found that most of the agent's lead on the mock run (about 21 of 24 fUSD) came from base spread width: the passive LP quoted a fixed 0.02 APR half-spread while the agent's calm Avellaneda–Stoikov half-spread on this data is about 0.0248, and the informed takers are symmetric, so the narrower baseline lost more to them by construction. The passive LP now quotes, each period, around its theo with the half-spread the agent would quote when calm and flat: the same quant `buildQuotes` at inventory 0, spread and size multipliers 1, the live quote defaults (same σ fit, same `minHalfSpread` floor). It keeps no inventory skew, no LLM and no pause, so it is still "a fixed rule". The summary also reports a decomposition: passive PnL, the agent with the quant core only (`mockCalmPerceiver`, always calm), and the agent with the recorded LLM tape; the LLM contribution is tape run − quant-only run, and the quant contribution is quant-only run − passive. This was decided before any tape was recorded (W6 Task 6 not started), so it is not tuned to the LLM's answers.
- **Gave up:** the fixed 0.02 APR passive half-spread (`passiveHalfSpread`) and a single "agent − passive" headline number. The passive baseline is now partly model-driven (σ fit), so "passive" means "no skew, no LLM, no pause", not "no model".
- **Amended (2026-12-06, before any tape was recorded):** the passive LP is a naive baseline and quotes whenever the contract would accept an open: it uses the contract's freshness rule (`isFresh()`: now − postedAt of the last posted period ≤ `staleAfter`, which is 2 periods as in `contracts/scripts/deploy.ts`), so it keeps quoting through a DEGRADED or JUMP_PENDING period until the contract goes stale. A period with no post settles exactly as before (it pays nothing). The agent keeps its fail-closed rule (rule 3: no quoting on a stale or degraded rate), so the cost of that caution shows in the comparison. Chosen because the earlier convention (neither MM trades without a posted rate) favoured our agent by about 14 fUSD on the mock run, at 2025-10-11T00; the comparison must be conservative against our agent.
- **Amended (2026-12-06, third W6 review, after the tape):** a fifth book, the agent with a constant ×2.5 spread / ×0.5 size perceiver (no LLM), runs in the same hashed run, and the decomposition reports `agentAlwaysWidePnl`, `agentAlwaysWideMaxDrawdown` and `llmTimingOverAlwaysWide` (= tape − always-wide). The tape showed that most of the "LLM" line is spread width, which price-insensitive noise takers make nearly free, so the defensible LLM claim is the timing over always-wide. ×2.5 / ×0.5 is the tape's own most common answer (28 of 42 decisions), chosen for that reason and not tuned. No parameter of the taker model or the agent was changed.
