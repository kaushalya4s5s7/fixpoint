# 04 · Cruxes: check these before writing feature code

Each crux is a fact that might be false. If it is false, the design changes. Each has a check of about an hour or less, and a fallback. **Run C1–C4 first, in parallel.** Record results in the "Result" column, along with any friction you hit. That friction log goes in the README later as evidence that we used the real stack.

| # | Crux | Check | If false | Result |
|---|---|---|---|---|
| C1 | A Solidity contract on Hedera testnet (chain 296, JSON-RPC relay) can `transferFrom` an HTS token that has an allowance, through the token's EVM address | Deploy a 20-line contract, create an HTS token, approve, call `transferFrom` | Use an ERC-20 deployed on Hedera EVM instead of HTS. HIP-336 then applies only to HBAR, so cap HBAR gas spending instead | |
| C2 | HBAR perp funding history and the latest rate are publicly readable without keys from ≥3 venues (Binance, Bybit, OKX, Hyperliquid), with known intervals | `curl` each public endpoint for HBAR. Note symbol, interval, rate format and rate limits | Use BTC as the underlying (D3 fallback) | |
| C3 | Historical HBAR funding for 2025-10-03 → 2025-10-17 can be downloaded from ≥3 venues | Pull the history endpoints, or data.binance.vision for Binance | Use BTC for the replay only; the live demo stays on HBAR | |
| C4 | HCS messages are readable from the mirror node within a few seconds, with consensus timestamps and sequence numbers | Create a topic, submit, poll `/api/v1/topics/{id}/messages` | Raise `maxDataAgeS` and slow the demo period | |
| C5 | A scheduled transaction can wrap a `ContractExecuteTransaction` (the `open` call) and run once a second key signs | `ScheduleCreateTransaction` with an inner contract call, then `ScheduleSignTransaction` from the approver | Human approval through a second contract function `approveLarge(id)` called by the approver key | |
| C6 | An x402 facilitator works on Hedera testnet (Hedera ran an x402 bounty in Aug 2026) | Find the winning repos or facilitator docs and run one paid request | Drop x402 (stretch only) | |
| C7 | An ERC-8004 identity registry is deployed on Hedera testnet, or HCS-11 profiles are usable from the SDK | Search the Hedera docs, standards SDK and showcase projects (e.g. HyperAgent) | HCS-11 profile, or a simple self-registry topic. Stretch only | |
| C8 | Mirror-node REST exposes contract results with consensus timestamps and decodable event logs | `GET /api/v1/contracts/{id}/results/logs` | Index events from the JSON-RPC relay (`eth_getLogs`) and get timestamps from `/api/v1/contracts/results/{txHash}` | |
| C9 | Hedera Agent Kit v4 (with policies) can sign our custom contract call, or the plain SDK is simpler | Read the v4 docs and plugin interface | Use `@hashgraph/sdk` and ethers directly, and use the Agent Kit for HCS and token tools only | |

## Friction log

Write entries as you hit them, with date, what the docs said, what actually happened, and the fix.

-
