# Fixpoint

**A funding-rate swap desk on Hedera, run by AI agents that must publish their reason on HCS before they move money.**

Hedera has only floating rates. Earlier on-chain swap markets died because passive LPs were picked off by informed flow. In Fixpoint the market maker is an agent: it reprices, skews and pulls its quotes. It can never quote tighter or larger than its deterministic quant core, never exceed limits the contract and the network enforce, and never act before its decision is on HCS.

> Status: **design stage.** Code not written yet. Start at [`docs/superpowers/specs/2026-12-06-fixpoint-design.md`](docs/superpowers/specs/2026-12-06-fixpoint-design.md).

## Judge this in 90 seconds *(filled in once built)*
1. Open the hosted dashboard: `TBD`
2. Press each attack button and watch the refusal and its HashScan link.
3. `pnpm verify`: PASS means every action's reason was on HCS first.
4. `pnpm replay`: Oct 2025 funding spike, passive quoter vs agent.

## Repo map
| Path | Job |
|---|---|
| `contracts/` | `FundingSwap.sol`: margin, caps, staleness gate, settlement |
| `packages/shared/` | HCS schemas, types, config, ABI (the frozen interfaces) |
| `packages/quant/` | Deterministic pricing: OU theo, Avellaneda–Stoikov, CVaR hedge ratio (port of hedge_lab) |
| `agents/benchmark/` | Multi-venue funding benchmark → HCS → `postRate` |
| `agents/market-maker/` | Signed RFQ quotes; LLM may only widen or pause |
| `agents/hedger/` | Carry trader's hedge ratio; large trades need a human co-sign |
| `replay/` | Deterministic Oct-2025 scenario: passive vs agent MM |
| `apps/dashboard/` | Live view and attack buttons |
| `scripts/` | Testnet setup, deploy, `verify`, e2e |

## Docs
`docs/01-thesis.md` · `02-demo-script.md` · `03-decisions.md` · `04-cruxes.md` · `05-honesty-table.md` · `06-handoff.md`
