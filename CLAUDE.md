# Fixpoint: context for Claude sessions

**What:** submission for the Hedera "Smartest DeFi Agent" track. A funding-rate swap desk on Hedera testnet with three agents (benchmark, market maker, hedger) that coordinate through HCS and a `FundingSwap` contract.

**Source of truth:** `docs/superpowers/specs/2026-12-06-fixpoint-design.md`. Decisions are in `docs/03-decisions.md`; change a decision there before changing code.

**Rules that must not break:**
1. All money-moving numbers come from `packages/quant` (deterministic). The LLM may only widen spreads, shrink size, pause, or (for the hedger) lower the CVaR limit. Clamp it in code.
2. Write the HCS DECISION message first and get its sequence number. Only then send the transaction, carrying `decisionSeq`/`hcsSeq`. If the HCS submit fails, take no action.
3. Fail closed: a stale rate or fewer than 3 venues means no `postRate` and no `open`. A broken LLM means the cautious default.
4. Follow the units in spec section 4 exactly (APR decimals off-chain, WAD on-chain, fUSD 6 decimals).
5. After W0 freezes them, only W0 changes `packages/shared` schemas.

**Background research (read-only, outside this repo):**
- `../nautilus_lab/hedge_lab/hedges.py`: the Python that `packages/quant` ports. Parity to 1e-12.
- `../tum_rnd_prep/`: rates theory (`03` funding, `04` IRS, `06` OU/pricing, `07` market making, `C3`/`C4` protocol lessons).

**Stack:** pnpm workspaces, TypeScript, `@hashgraph/sdk`, ethers, Hardhat/Foundry for Hedera EVM (chain 296), Next.js dashboard, Google Gemini REST API (`gemini-3.5-flash-lite`, plain `fetch`) for perception (D20, amended).

**Status:** design approved 2026-12-06. Next: writing-plans → parallel workstreams W0–W8 (spec section 12). Log real-stack friction in `docs/04-cruxes.md`.
