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
- **Why:** the model is `claude-sonnet-5-5` with structured outputs (`messages.parse` + `zodOutputFormat`), `effort: "low"`, a timeout of `LLM_TIMEOUT_MS` (8 s) and no retries. A refusal, timeout, API error or schema failure all lead to the cautious default. Headlines are passed as untrusted data.
- **Gave up:** retries (a retry would delay a cautious default).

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
