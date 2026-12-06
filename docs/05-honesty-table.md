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
| Replay LLM outputs | **Recorded** | One real run of `gemini-3.5-flash-lite`, recorded 2026-12-06, 42 of 42 calls answered; replayed from `replay/llm-tape.json` for determinism, with prompt-hash and input-hash guards (D10). Most of the replay's "LLM" PnL line is spread width that its price-insensitive noise takers make nearly free; the LLM's timing adds about 5 fUSD over always-wide. See `replay/README.md` "Result" |
| Replay LLM hindsight | **Possible** | Gemini 3.5 flash-lite was trained after Oct 2025 and may know the event. The prompt has no dates, and the recorded reasons cite only the headlines visible at each decision, but recognition cannot be ruled out |
| Replay takers | **Simulated** | Scripted informed and uninformed flow; parameters stated in the output |
| Attack buttons "bad venue" and "kill oracle" | **Simulated input** | Sent as NEWS-topic INJECT/CONTROL messages that the benchmark honours only in DEMO_MODE (D15); the on-chain refusals they trigger are real |
| Hosted dashboard keys | **Hedger key on Vercel** | The dashboard holds the hedger key to run attack 4 (over-allowance pull, refused by the network). Testnet-only funds. NEWS is posted by a dedicated poster account (D24); the owner/operator key is never on Vercel |
| Large-trade human gate | **Splittable** | A taker can split a trade into fills at or below `largeNotional` to avoid `approveLarge` (D13). Not fixed in the contract. It is bounded: a taker holds at most 8 live swaps (D27), each fill is at least 100 fUSD and needs real IM, and the MM inventory and DV01 caps hold across all fills |
| Live-swap slots | **Cheap to fill** | The 32 slots can be held by 4 fUSD holders for ~0.2 fUSD of margin, for one tenor (D27). There is no public faucet: only the treasury distributes fUSD. Adding a faucet needs a taker allowlist first |
| `cancelNonce` | **Not decision-linked** | A manual/maintenance call by the MM or owner; it carries no `decisionSeq` and `verify` does not check it (D13) |
| Owner pause | **Not decision-linked** | The owner may call `setPaused` with any `decisionSeq`, including 0 (the contract refuses 0 only from the MM). `verify` treats every `PausedSet` whose `by` is not the MM's EVM address (derived from `--mm-id` on the mirror node) as `unverified (owner)`: it does not fail verify, does not count towards a PASS, and does not consume the DECISION it cites (D13) |
| Opens by other takers | **Not ours, not checked** | `open` is permissionless (D19) and accepts any `decisionSeq`, so a third party can cite the hedger's HEDGE DECISION. `verify` checks only opens whose taker is the hedger's EVM address (derived from `--hedger-id`); others are counted as "not ours", never PASS and never FAIL. The hedger has no on-chain role, so its id cannot be bound to the contract (the MM and benchmark ids are, via `mm()`/`benchmark()`); `verify` warns when opens were skipped and no hedger open was checked |
| Repeated large approval | **Allowed if identical** | One SCHEDULE DECISION can be followed by two `LargeApproved` events (the scheduled `approveLarge` and the `approve-direct` fallback). `verify` accepts a repeat only when taker and `maxNotional` are identical and no checked hedger `Opened` landed between the two (otherwise the second approval would re-arm an allowance the open consumed); any other reuse of a DECISION fails |
| Hedger margin funding | **Not decision-linked** | The treasury pull (HIP-336 allowance), fUSD approve and `deposit` carry no `decisionSeq` (the frozen interface has none). They run only inside the `open` path, after a HEDGE DECISION is on HCS, so they are linked to it by order only; `verify` does not check them (D13) |
| Live-demo rate history | **Seeded** | 180 days of 8h benchmark history are prepended to the 300 s live series (D22) |
| MM headline input | **Demo topic only** | Live headlines come only from the operator-controlled NEWS topic; no RSS ingestion (`NEWS_SOURCES` / `NEWS_RSS_URLS` from spec §5.5 are not implemented) |
| Venue staleness check | **Partial** | Binance and Bybit `time` is the server response time, not the time the funding rate was computed, so `VENUE_STALE_SECONDS` catches clock skew and dead responses only; OKX `ts` is likewise a response time, and Hyperliquid has no timestamp (fetch time is used). A venue that serves an old rate with a fresh `time` is not caught by staleness (the MAD outlier rule is the guard) |
| Swap theo | Model | OU forecast; Hedera has no market quote to compare against |
| Demand | **None yet** | No one on Hedera holds funding exposure today. This is infrastructure |
| x402 / ERC-8004 | Stretch | Only if cruxes C6 / C7 pass |
