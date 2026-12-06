# benchmark agent (W3)
Multi-venue HBAR funding → median + outlier/jump rules → HCS RATE → `postRate`. No LLM. Spec §5.4.

Run: `pnpm --filter @fixpoint/benchmark start` (live: HCS + `postRate`). `start --dry-run --once` fetches the venues, builds and validates the RATE message, logs it and sends nothing (no keys used, no chain resume).

Keys: `BENCHMARK_KEY` is used only by this agent. It is the contract's `benchmark()` address (the only key that can `postRate`/`postRateJump`) and pays for HCS RATE messages and keeper `settle` calls. Never share it with another agent, the dashboard or Vercel. The agent logs `low_balance` below 20 HBAR.

Chain state: the last posted period/rate and the settlement keeper read the contract over JSON-RPC (`lastPeriod`, `getRate`, `lastSettled`) every tick, never the mirror. At start it refuses to run if `getCaps().maxJumpWad < aprToWad(MAX_JUMP_APR)`.
