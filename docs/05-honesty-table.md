# 05 · Honesty table

This table also goes into the README. Keep it accurate as the build changes.

| Part | Status | Note |
|---|---|---|
| Benchmark from live venue funding | Real | Public venue APIs; median with outlier rejection |
| HCS decision trail, written before actions | Real | Checkable with `pnpm verify` from public data |
| FundingSwap contract on Hedera testnet | Real | Testnet only; not audited |
| Collateral | **Test token** | fUSD is an HTS token we mint (D8) |
| Settlement period in the live demo | **Compressed** | 300 s instead of 3600 s (D9) |
| MM's hedge of its book on a CEX | **Not executed** | Computed and logged only (D11) |
| Replay LLM outputs | **Recorded** | Tape from one real run, for determinism (D10) |
| Replay takers | **Simulated** | Scripted informed and uninformed flow; parameters stated in the output |
| Attack buttons "bad venue" and "kill oracle" | **Simulated input** | Sent as NEWS-topic INJECT/CONTROL messages that the benchmark honours only in DEMO_MODE (D15); the on-chain refusals they trigger are real |
| Live-demo rate history | **Seeded** | 180 days of 8h benchmark history are prepended to the 300 s live series (D22) |
| Swap theo | Model | OU forecast; Hedera has no market quote to compare against |
| Demand | **None yet** | No one on Hedera holds funding exposure today. This is infrastructure |
| x402 / ERC-8004 | Stretch | Only if cruxes C6 / C7 pass |
