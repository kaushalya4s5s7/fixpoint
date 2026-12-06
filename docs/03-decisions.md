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

## D8 · Collateral = fUSD, an HTS test token we mint
- **Why:** testnet USDC liquidity on Hedera is unreliable, and an HTS token lets us use HIP-336 allowances natively.
- **Disclosed** in the honesty table.

## D9 · Compressed periods in the live demo (300 s); the real config is 3600 s
- **Why:** a judge can't wait an hour for a settlement. The replay uses real timestamps.

## D10 · The replay uses recorded LLM outputs
- **Why:** determinism (the same hash every run). The tape is recorded from one real run and committed. The live agents always call the model.

## D11 · No CEX hedging of the MM book
- **Why:** scope and keys. The MM computes and logs the hedge it would place (short perp / long spot, per `tum_rnd_prep/07 §3`) but does not execute it.
