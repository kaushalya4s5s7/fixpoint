# 08 · Interface change requests

Only W0 edits frozen interfaces (`packages/shared`, `IFundingSwap.sol`, `packages/quant/src/{types,index}.ts`). To request a change, append an entry. W0 applies it, bumps the tag (`interfaces-v2`, …) and notes the result here.

| Date | From | File | Change requested | Why | Status |
|---|---|---|---|---|---|
| 2026-12-06 | W3 review | `packages/shared/src/config.ts`, `.env.example` | `MAD_FLOOR_APR` default 0.01 -> 0.10 (band 0.5 APR = `MAX_JUMP_APR`) | Real cross-venue dispersion (Jul-Oct 2025) flagged honest venues 23% of the time; see D7 amendment | applied in interfaces-v1.1 |
| 2026-12-06 | W1 | `packages/shared/src/chain.ts` | `GAS.settle` 6M -> 4M | W1 measured worst case about 2.1M with 32 distinct losing takers; Hedera charges at least 80% of the gas limit | applied in interfaces-v1.1 |
