# benchmark agent (W3)
Multi-venue HBAR funding → median + outlier/jump rules → HCS RATE → `postRate`. No LLM. Spec §5.4.

Run: `pnpm --filter @fixpoint/benchmark start` (live: HCS + `postRate`). `start --dry-run --once` fetches the venues, builds and validates the RATE message, logs it and sends nothing (no keys used, no chain resume).
