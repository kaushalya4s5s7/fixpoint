# 02 · Demo script (≤ 5 minutes)

The demo is the failure: most of the time goes to watching the agent refuse things. Record from the hosted dashboard so a judge can repeat each step.

| Time | Screen | Say (short) | Proof shown |
|---|---|---|---|
| 0:00–0:25 | Title + one diagram | "Hedera has no fixed rates. On-chain swaps died because passive LPs got picked off. Fixpoint's market maker is an agent, and it can't act without publishing why first." | — |
| 0:25–1:10 | Live panel: benchmark | Four venues' HBAR funding, the median, the RATE message on HCS, then `postRate` on-chain referencing the same sequence number | HashScan links to the HCS message and the transaction |
| 1:10–2:00 | Live: MM + hedger | MM quote with theo, skew and LLM regime. The hedger picks a 0.5 hedge ratio from its CVaR budget and opens a swap. The DECISION message appears **before** the `Opened` event | Timestamps side by side |
| 2:00–3:20 | **Attacks** | (1) Poisoned headline: quotes don't tighten and the decision shows the rejected suggestion. (2) Venue prints −300%: flagged as an outlier, rate unchanged. (3) Kill the oracle: `open` reverts "STALE_RATE". (4) Over-size: the network refuses the allowance | Each refusal with its link |
| 3:20–4:20 | Replay tab: Oct 10–11 2025 | Same contract, two market makers. The passive quoter loses **X fUSD** as the spike fills against it. The agent widened at T−n and paused at T, so its result is **Y**. The numbers come from `pnpm replay` | Chart plus the command on screen |
| 4:20–4:50 | Terminal | `pnpm verify` → PASS: every action's reason was on HCS first | Output |
| 4:50–5:00 | README | "Judge it in 90 seconds: URL, `pnpm verify`, `pnpm replay`." | — |

**Fill-ins once built:** X, Y, the exact pause time, and the 4 HashScan links.

**Large-trade co-sign:** if time allows, show a hedge above the threshold becoming a scheduled transaction that waits for a human signature (≈15 s, between attacks 3 and 4). Otherwise mention it and show it in the README.
