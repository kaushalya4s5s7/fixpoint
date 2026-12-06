# 01 · Thesis: why a rates desk, why agents, why Hedera

## The problem

Every rate in Hedera DeFi is floating: native staking, Bonzo lending, SaucerSwap LP fees. Nobody on Hedera can lock in a rate. Ethereum DeFi was in the same place in 2019, which was step 1 of the history in `tum_rnd_prep/C3`:

```
floating (Aave) → policy rate (Sky) → zero-coupons (Notional) → stripping (Pendle)
→ swaps (Voltz ✗, IPOR ✗, Rho ✓, Boros ✓) → next: options, benchmarks
```

Meanwhile HBAR perps carry about $108M of open interest on 17 off-chain venues (Loris, 2026). That funding is a large floating rate, and nobody can hedge it on Hedera.

## Why earlier on-chain swaps failed, and what changed

From `tum_rnd_prep/C4` (the seven laws):

- **Law 3: passive balance sheets get adverse-selected.** Voltz's LPs quoted rates passively, were run over by informed flow when rates jumped, and some went insolvent. GMX v1 and Perp v1 show the same pattern.
- **Law 6: markets form where demand is two-sided and a hedge exists.** Rho and Boros work because professional market makers adjust quotes for inventory and hedge, which a passive pool cannot do.
- **Law 5: the oracle is the contract.** A single-venue fixing repeats the LIBOR problem. A benchmark must be median-of-many and hard to move with one bad print.
- **Law 4: someone is always short the tail.** We say who: the MM's margin, under caps.

**The bet:** an AI agent is a cheap *active* market maker. It reprices, skews, widens and pulls quotes all the time, which is the job passive LPs could not do. That turns Law 3 from a reason rates protocols die into the reason this one can work.

## Why Hedera specifically

The guardrails and the audit trail are network features, not code we have to trust:

| Need | Hedera feature |
|---|---|
| A decision record that can't be backdated | HCS: ordered, consensus-timestamped messages. We publish the reason **before** the action |
| A spending cap the agent cannot exceed | HIP-336 allowances: the network rejects spending above the grant |
| Human approval for large moves | Scheduled transactions: the trade waits on-chain for a co-signature |
| Cheap, frequent settlement and quoting | Low fixed fees and fast finality |

## Why the agent's authority is one-way

Evidence from `reports/DeFi agent design and products.md`, as background only:
- LLM trading agents don't beat simple baselines once bias is controlled (FINSABER). Their measured value is cutting risk in bad regimes (CryptoTrade bear-market results).
- Live agent fleets lost money through leverage that ignored volatility, not through bad predictions (Barton et al.).
- Memory and prompt injection is the real attack on Web3 agents. Prompt-level defences miss most of it.

So the LLM reads news and the regime and can only **widen, shrink or pause**. All pricing (OU theo, Avellaneda–Stoikov skew, hedge ratio from a CVaR budget) is deterministic code ported from `nautilus_lab/hedge_lab/hedges.py`.

## Who it's for (honest version)

Today, nobody on Hedera holds funding exposure, so the pitch is **infrastructure**, not demand: "the fixed-rate layer Hedera is missing, and the reason it can survive where Voltz didn't". The natural users, as rate products mature, follow `tum_rnd_prep/C2`: carry traders who receive funding (want fixed), leveraged longs who pay it (want a cap), and treasuries holding HBAR staking yield.

## The research it stands on

- `nautilus_lab/hedge_lab`: 1,798 rolling windows of BTC funding (2020–25). A full swap beat insurance-style floors at every risk limit. That is why the hedger agent chooses among swap ratios.
- `tum_rnd_prep/06`: the OU expected-average-rate formula (the swap theo) and IM = DV01 × stress move.
- `tum_rnd_prep/07`: Avellaneda–Stoikov quoting, markouts, and hedging swap inventory with the basis trade.
