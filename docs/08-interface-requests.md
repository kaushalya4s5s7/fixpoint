# 08 · Interface change requests

Only W0 edits frozen interfaces (`packages/shared`, `IFundingSwap.sol`, `packages/quant/src/{types,index}.ts`). To request a change, append an entry. W0 applies it, bumps the tag (`interfaces-v2`, …) and notes the result here.

| Date | From | File | Change requested | Why | Status |
|---|---|---|---|---|---|
| 2026-12-06 | W3 review | `packages/shared/src/config.ts`, `.env.example` | `MAD_FLOOR_APR` default 0.01 -> 0.10 (band 0.5 APR = `MAX_JUMP_APR`) | Real cross-venue dispersion (Jul-Oct 2025) flagged honest venues 23% of the time; see D7 amendment | applied in interfaces-v1.1 |
| 2026-12-06 | W1 | `packages/shared/src/chain.ts` | `GAS.settle` 6M -> 4M | W1 measured worst case about 2.1M with 32 distinct losing takers; Hedera charges at least 80% of the gas limit | applied in interfaces-v1.1 |
| 2026-12-06 | W1 | `packages/shared/src/chain.ts` | Lower `GAS.settle` from `6_000_000n` to `4_000_000n` | Measured after the W1 review fixes (`contracts/test/gas.test.ts` asserts < 4M for all cases). The worst case is 32 distinct losing takers with one swap each, which makes pass 2 compute IM for 32 accounts: **about 2.1M** (2 079 300 gas with all 32 liquidated and closed out; 1 921 745 with all kept). With 4 takers × 8 swaps it is 782 020 (kept) and 1 173 808 (liquidated). The pre-fix contract measured 2.9M. On Hedera the payer is charged for at least 80% of the gas limit, so a 6M limit wastes HBAR on every settle | applied in interfaces-v1.1 |
