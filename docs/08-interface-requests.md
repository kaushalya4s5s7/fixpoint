# 08 · Interface change requests

Only W0 edits frozen interfaces (`packages/shared`, `IFundingSwap.sol`, `packages/quant/src/{types,index}.ts`). To request a change, append an entry. W0 applies it, bumps the tag (`interfaces-v2`, …) and notes the result here.

| Date | From | File | Change requested | Why | Status |
|---|---|---|---|---|---|
| 2026-12-06 | W1 | `packages/shared/src/chain.ts` | Lower `GAS.settle` from `6_000_000n` to `4_000_000n` | Measured after the W1 security-review fixes: `settle` with 32 live swaps costs 781 188 gas when all are kept and 1 172 976 when all 32 are liquidated with close-outs (`contracts/test/gas.test.ts` asserts < 4M). The pre-fix contract's worst case was 2.9M. On Hedera the payer is charged for at least 80% of the gas limit, so a 6M limit wastes HBAR on every settle | open |
