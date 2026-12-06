# Fixpoint Implementation Plan: Index

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Each workstream file (W0–W8) is a self-contained plan for one agent. Read this index first, then only your workstream file.

**Goal:** Build Fixpoint, a funding-rate swap desk on Hedera testnet run by three agents (benchmark, market maker, hedger). The agents coordinate through HCS and a `FundingSwap` contract, and every decision is provable from public data.

**Architecture:** This is a pnpm TypeScript monorepo. Deterministic maths and decision rules live in `packages/quant`. Frozen message schemas, units, EIP-712, config and the HCS/mirror helpers live in `packages/shared`. Each agent is a thin I/O shell around a pure `decide(state)` function. The contract enforces caps, freshness and margin. The replay engine runs the same quant code against an in-memory model of the contract. The `verify` CLI proves that every HCS decision came before its transaction.

**Tech Stack:** Node 24, pnpm 9 workspaces, TypeScript 5 (ESM, workspace packages export TS source directly, with no build step), vitest, zod 4, `@hashgraph/sdk`, ethers 6, Hardhat 2 + OpenZeppelin 5 (Solidity 0.8.24, `evmVersion: paris`), `@anthropic-ai/sdk` (`claude-sonnet-5-5`, structured outputs), Next.js 15 on Vercel, Python 3.13 + numpy (`../nautilus_lab/.venv`) for parity fixtures only.

**Spec:** `docs/superpowers/specs/2026-12-06-fixpoint-design.md` (the source of truth). **Decisions:** `docs/03-decisions.md`.

---

## Files in this plan

| File | Workstream | Can start when |
|---|---|---|
| `00-index.md` (this file) | Chunk 0: skeleton + crux checks | now |
| `W0-foundation.md` | Frozen interfaces, shared package, contract interface, quant signatures, testnet setup | Chunk 0 done |
| `W1-contracts.md` | `FundingSwap.sol`, tests, deploy | W0 tag `interfaces-v1` |
| `W2-quant.md` | Quant port, parity fixtures, benchmark rule, MM quote builder, hedge ratio | W0 tag |
| `W3-benchmark.md` | Benchmark agent | W0 tag; decide tests need W2 Task 6 |
| `W4-market-maker.md` | Market-maker agent | W0 tag; decide tests need W2 Task 7 |
| `W5-hedger.md` | Hedger agent and scheduled-tx path | W0 tag; decide tests need W2 Task 5 |
| `W6-replay.md` | Oct-2025 replay engine | W0 tag + W2 Tasks 1–7; tape task needs W4 Task 3 |
| `W7-dashboard.md` | Next.js dashboard + attack routes | W0 tag (mock data); live data needs W3–W5 |
| `W8-proof.md` | `verify` CLI, e2e, README judge path, demo script | W1 deployed + W3–W5 running |

## Rules that must not break (from CLAUDE.md; every task obeys them)

1. All money-moving numbers come from `packages/quant`. The LLM may only widen spreads, shrink size, pause, or (for the hedger) lower the CVaR limit. This is clamped in code (`applyPerception`, `applyHedgerPerception`).
2. Write the HCS DECISION (or RATE) message first and get its sequence number. Only then send the transaction, carrying `decisionSeq`/`hcsSeq`. If the HCS submit throws, take no action. The contract also rejects `decisionSeq == 0`.
3. Fail closed: a stale rate or fewer than 3 venues means no `postRate` and no `open`. A broken LLM means the cautious default.
4. Units follow spec §4 exactly: APR decimals off-chain, WAD on-chain, fUSD with 6 decimals. Convert only through `packages/shared/src/units.ts`.
5. After W0 tags `interfaces-v1`, only W0 changes `packages/shared`, `contracts/contracts/IFundingSwap.sol` and the exported signatures in `packages/quant/src/index.ts`. Other workstreams request a change by appending to `docs/08-interface-requests.md`. They do not edit those files.

## Engineering conventions (all workstreams)

- **ESM everywhere** except `contracts/`, which is CommonJS because Hardhat 2 requires it. Every TS package has `"type": "module"`, and its `"exports": { ".": "./src/index.ts" }` points to source. Imports have no file extension (`moduleResolution: "Bundler"`). Run scripts with `tsx`.
- **Tests:** `vitest run` in each package (`pnpm test` at the root runs them all). Contracts use `hardhat test`. Write the test first, watch it fail, then implement (@superpowers:test-driven-development).
- **Pure core, thin shell:** every agent has `src/decide.ts`, which does no I/O, uses no clock (time is passed in) and draws no randomness without a seed. `src/main.ts` does the I/O. Tests target `decide.ts`.
- **Numbers:** off-chain money is `number` in whole fUSD inside quant and `bigint` base units (6 dp) at the contract boundary. Rates are `number` APR off-chain and `bigint` WAD on-chain.
- **Commits:** small and frequent, in the form `<area>: <what>` (for example `quant: port ouFit with parity`). Work in your own branch `ws/<id>-<name>` (for example `ws/w2-quant`). The coordinator merges to `main`. If the lockfile conflicts, rerun `pnpm install` after the merge and commit the result.
- **Friction:** whenever the real stack differs from its docs, append a dated entry to the friction log in `docs/04-cruxes.md`.
- Before claiming any task done, run its verification command and read the output (@superpowers:verification-before-completion).

## Design refinements this plan introduces

These fill gaps in the spec. W0 Task 1 records them in `docs/03-decisions.md` before any code is written (CLAUDE.md rule).

- **D12 · Jump confirmation via `postRateJump`.** The contract cannot read HCS. `postRate` enforces `|Δ| ≤ maxJumpWad`. `postRateJump(period, aprWad, hcsSeq)` skips that check and emits `jumpConfirmed = true`. `verify` fails if the referenced RATE message's status is not `JUMP_CONFIRMED`. Periods must strictly increase, and they may skip. A period with no posted rate pays nothing: it is never settled at zero or at a guess.
- **D13 · Every agent transaction carries a decision link, and the human gate lives on-chain.** The signature becomes `setPaused(bool, uint64 decisionSeq)`. A new function `approveLarge(address taker, uint256 maxNotional, uint64 decisionSeq)` can be called only by the approver. `open` with `notional > caps.largeNotional` consumes that allowance. The hedger wraps `approveLarge` in a Hedera scheduled transaction whose payer is the human approver, so it runs only once the human signs (crux C5). The fallback, with the same interface, is that the human calls `approveLarge` directly.
- **D14 · The decision rules live in `packages/quant`.** That covers the benchmark rule (`computeBenchmark`), the MM quote builder (`buildQuotes`, `applyPerception`) and the hedge chooser. The live agents and the replay then run identical code, and rule 1 holds by construction.
- **D15 · The demo injection channel is the NEWS topic.** Its messages have `type` `HEADLINE`, `INJECT` (a fake venue print) or `CONTROL` (halt the benchmark). Only the NEWS poster key can submit to NEWS (topic submit key; D24 replaced the operator key so the owner key never reaches Vercel). The benchmark honours INJECT and CONTROL only when `DEMO_MODE=1`. This is disclosed in the honesty table.
- **D16 · Hardhat 2 with TS tests, ethers 6 and OpenZeppelin 5.** It keeps one language across the repo, and ABI export is trivial.
- **D17 · A shared seeded PRNG (mulberry32).** It is implemented the same way in TS and in the Python reference. The quant functions that have no `hedges.py` source (`stressMove`, `simulateFloatingSums`, `chooseHedgeRatio`, `avellanedaStoikov`) get a Python reference in `packages/quant/parity/reference.py`, so parity at 1e-12 covers them too.
- **D18 · Money flow.** The treasury grants the hedger a HIP-336 fUSD allowance. The hedger pulls from the treasury with an approved transfer, then approves the contract and deposits. Overspending is refused by the network (`AMOUNT_EXCEEDS_ALLOWANCE`). The MM is funded directly.
- **D19 · One MM per contract, and takers are permissionless.** The constructor fixes the `mm`, `benchmark` and `approver` addresses. Agent accounts use ECDSA keys with an EVM alias, so EIP-712 signatures recover to their EVM addresses.
- **D20 · LLM perception setup.** The model is `claude-sonnet-5-5` with structured outputs (`messages.parse` + `zodOutputFormat`), `effort: "low"`, a timeout of `LLM_TIMEOUT_MS` (8 s) and no retries. A refusal, timeout, API error or schema failure all lead to the cautious default. Headlines are passed as untrusted data.
- **D21 · `chooseHedgeRatio` tie rule.** Candidate ratios are distinct, so "ties go to the higher mean" never fires. The rule reduces to choosing the smallest feasible ratio. If no ratio is feasible, it returns the largest ratio with `feasible: false`. Net income is measured as the average APR over the tenor. **`cvarLimit` is the largest tolerated tail loss** (APR): a ratio is feasible when `CVaR95(net) ≥ −cvarLimit`. That makes the spec's "the LLM may only lower `cvarLimit` = hedge more" literally true.
- **D23 · Hedge sizing arithmetic lives in `decideHedge`.** The ratio comes from quant (`chooseHedgeRatio`). Turning it into a trade (target = ratio × carry, delta vs already hedged, capped by the quote size, min-trade skip) is plain deterministic arithmetic in W5 `decide.ts` over quant outputs and contract state. The LLM cannot reach it. Rule 1 holds in substance; this records the exception to "all in quant" rather than reopening the frozen quant surface.
- **D22 · Seed history for the live demo.** The live MM and hedger prepend `replay/data/seed-history.json`, the last 180 days of the 8-hour HBAR benchmark, to the live period series. Without it, the OU fit has too few points in a 300 s-period demo. This is disclosed: each seed element is treated as one period.

## Repo map and ownership (who may edit what after `interfaces-v1`)

| Path | Owner | Notes |
|---|---|---|
| `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.workspace.ts` | W0 | |
| `packages/shared/**` | W0 | Frozen. Others request changes |
| `packages/quant/src/index.ts` (exported signatures) | W0 | W2 implements behind them |
| `packages/quant/**` (everything else) | W2 | |
| `contracts/contracts/IFundingSwap.sol` | W0 | Frozen |
| `contracts/**` (everything else) | W1 | |
| `agents/benchmark/**` | W3 | |
| `agents/market-maker/**` | W4 | |
| `agents/hedger/**` | W5 | |
| `replay/**` | W6 | |
| `apps/dashboard/**` | W7 | |
| `scripts/setup-testnet.ts`, `scripts/cruxes/**`, `scripts/src/env-file.ts` | W0 | |
| `scripts/verify.ts`, `scripts/e2e.ts`, `scripts/src/verify-core.ts` | W8 | |
| `README.md`, `docs/02-demo-script.md`, `docs/05-honesty-table.md` | W8 (W0 adds the D15 row) | |
| `docs/03-decisions.md` | W0; others append via an interface request | |
| `docs/04-cruxes.md` friction log | anyone (append only) | |

## Schedule

```
Chunk 0 (this file): skeleton → cruxes C1–C5, C8 (C2/C3 need no keys; C1/C4/C5/C8 need a testnet operator)
        │
        ▼
W0  freeze: decisions → shared → IFundingSwap + ABI → quant signatures → setup-testnet → tag interfaces-v1
        │
        ├── W1 contracts ───────────────► deploy (needs setup-testnet .env.local)
        ├── W2 quant ── T1–T4 parity ── T5 hedge ── T6 benchmark rule ── T7 quotes
        ├── W6 replay (data fetch now; engine after W2 T7; tape after W4 T3)
        └── W7 dashboard (mock data now)
                 │
        W3 / W4 / W5 (shells start now; decide tests after W2 T5–T7; live after W1 deploy)
                 │
        W8 verify + e2e + README (after W1 deploy and W3–W5 running)
```

## Human prerequisites (the coordinator asks the user before starting Chunk 0, Task 0.3)

1. **A Hedera testnet account** from portal.hedera.com, filled into `.env` as `OPERATOR_ID` and `OPERATOR_KEY` (ECDSA, hex). Needed for C1/C4/C5/C8 and `setup-testnet`.
2. **`ANTHROPIC_API_KEY`** in `.env` (or `ant auth login`). Needed for W4/W5 live runs and the W6 tape.
3. **A Vercel account** for W7 hosting.

---

## Chunk 0: Skeleton and crux checks

The cruxes decide facts that might change the design (`docs/04-cruxes.md`). Run them before W0 freezes anything. Re-read the spec and decisions afterwards, and if a crux fails, apply its fallback in W0.

### Task 0.1: Monorepo skeleton

**Files:**
- Modify: `package.json`
- Create: `tsconfig.base.json`, `vitest.workspace.ts`, `scripts/package.json`, `scripts/tsconfig.json`, `.nvmrc`
- Modify: `.gitignore`

- [ ] **Step 1: Fix the root `package.json`.** The current `"packageManager": "pnpm@9"` is rejected by corepack.

```json
{
  "name": "fixpoint",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@9.15.0",
  "engines": { "node": ">=22" },
  "scripts": {
    "test": "pnpm -r --workspace-concurrency=1 test",
    "typecheck": "pnpm -r typecheck",
    "verify": "pnpm --filter @fixpoint/scripts verify",
    "replay": "pnpm --filter @fixpoint/replay replay",
    "e2e": "pnpm --filter @fixpoint/scripts e2e"
  },
  "devDependencies": {}
}
```

- [ ] **Step 2: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "types": ["node"]
  }
}
```

- [ ] **Step 3: Create `.nvmrc`** with content `24`. Then create `vitest.workspace.ts`:

```ts
export default ["packages/*", "agents/*", "replay", "scripts", "apps/dashboard"];
```

- [ ] **Step 4: Create `scripts/package.json` and `scripts/tsconfig.json`**

```json
{
  "name": "@fixpoint/scripts",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run --passWithNoTests",
    "typecheck": "tsc -p tsconfig.json",
    "setup-testnet": "tsx setup-testnet.ts",
    "verify": "tsx verify.ts",
    "e2e": "tsx e2e.ts",
    "crux:c1": "tsx cruxes/c1-hts-transferfrom.ts",
    "crux:c4": "tsx cruxes/c4-mirror-latency.ts",
    "crux:c5": "tsx cruxes/c5-schedule-contract-call.ts",
    "crux:c8": "tsx cruxes/c8-mirror-logs.ts"
  }
}
```

```json
{ "extends": "../tsconfig.base.json", "include": ["**/*.ts"], "exclude": ["node_modules"] }
```

- [ ] **Step 5: Install the toolchain**

```bash
cd /Users/kaushalchaudhari/Desktop/TUM/fixpoint
corepack enable && corepack prepare pnpm@9.15.0 --activate
pnpm add -w -D typescript@^5.6 vitest@^3 tsx@^4 @types/node@^22
pnpm --filter @fixpoint/scripts add @hashgraph/sdk ethers@^6 dotenv solc@0.8.24 zod@^4
pnpm --filter @fixpoint/scripts add -D vitest tsx typescript @types/node
```

Expected: `pnpm-lock.yaml` is created and no errors appear.

- [ ] **Step 6: Append to `.gitignore`**

```
scripts/cruxes/.out/
.vercel/
```

- [ ] **Step 7: First commit**

```bash
git add -A
git commit -m "chore: monorepo skeleton (pnpm workspaces, ts base config, scripts package)"
```

### Task 0.2: Crux C2 + C3, venue data (no keys needed)

**Files:**
- Create: `scripts/cruxes/c2-c3-venues.sh`
- Create: `scripts/cruxes/fixtures/` (saved JSON responses, reused by W3 tests)
- Modify: `docs/04-cruxes.md` (Result column)

- [ ] **Step 1: Write `scripts/cruxes/c2-c3-venues.sh`**

```bash
#!/usr/bin/env bash
# C2: latest HBAR funding + interval per venue. C3: Oct-2025 history reachable?
set -u
OUT="$(dirname "$0")/fixtures"; mkdir -p "$OUT"
START=$(date -j -u -f "%Y-%m-%d" "2025-10-03" "+%s" 2>/dev/null || date -u -d 2025-10-03 +%s)
END=$(date -j -u -f "%Y-%m-%d" "2025-10-17" "+%s" 2>/dev/null || date -u -d 2025-10-17 +%s)
S=$((START*1000)); E=$((END*1000))

echo "== binance latest";   curl -s "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=HBARUSDT" | tee "$OUT/binance-latest.json"; echo
echo "== binance interval"; curl -s "https://fapi.binance.com/fapi/v1/fundingInfo" | tee "$OUT/binance-fundinginfo.json" | grep -o '"symbol":"HBARUSDT"[^}]*' || echo "(HBARUSDT not in fundingInfo => default 8h)"
echo "== binance history";  curl -s "https://fapi.binance.com/fapi/v1/fundingRate?symbol=HBARUSDT&startTime=$S&endTime=$E&limit=1000" | tee "$OUT/binance-history.json" | head -c 400; echo

echo "== bybit latest";     curl -s "https://api.bybit.com/v5/market/tickers?category=linear&symbol=HBARUSDT" | tee "$OUT/bybit-latest.json"; echo
echo "== bybit interval";   curl -s "https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=HBARUSDT" | tee "$OUT/bybit-instrument.json" | grep -o '"fundingInterval":[0-9]*'
echo "== bybit history";    curl -s "https://api.bybit.com/v5/market/funding/history?category=linear&symbol=HBARUSDT&startTime=$S&endTime=$E&limit=200" | tee "$OUT/bybit-history.json" | head -c 400; echo

echo "== okx latest";       curl -s "https://www.okx.com/api/v5/public/funding-rate?instId=HBAR-USDT-SWAP" | tee "$OUT/okx-latest.json"; echo
echo "== okx history";      curl -s "https://www.okx.com/api/v5/public/funding-rate-history?instId=HBAR-USDT-SWAP&before=$S&limit=100" | tee "$OUT/okx-history.json" | head -c 400; echo

echo "== hyperliquid latest";  curl -s -X POST https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"metaAndAssetCtxs"}' > "$OUT/hyperliquid-latest.json"; python3 -c "import json;m,c=json.load(open('$OUT/hyperliquid-latest.json'));i=[u['name'] for u in m['universe']].index('HBAR');print(c[i])"
echo "== hyperliquid history"; curl -s -X POST https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d "{\"type\":\"fundingHistory\",\"coin\":\"HBAR\",\"startTime\":$S,\"endTime\":$E}" | tee "$OUT/hyperliquid-history.json" | head -c 400; echo
```

- [ ] **Step 2: Run it**

Run: `bash scripts/cruxes/c2-c3-venues.sh`
Expected: each venue prints a JSON body that contains a funding rate. For each venue, note the symbol, the interval (Binance comes from `fundingInfo` or defaults to 8h, Bybit's `fundingInterval` is in minutes, OKX's is `nextFundingTime − fundingTime`, Hyperliquid is 1h), and whether Oct-2025 history came back non-empty.

- [ ] **Step 3: Record results.** In `docs/04-cruxes.md`, fill the C2 and C3 "Result" cells with: venues that pass, their intervals, rate formats, and which venues have Oct-2025 history. OKX history is known to reach back only about 3 months. If fewer than 3 venues have history, C3 fails: record "replay uses BTC" (D3 fallback) and tell W6. If fewer than 3 venues serve live HBAR, C2 fails: record "underlying = BTC" and change `VENUE_SYMBOLS` in W0 Task 5.

- [ ] **Step 4: Commit**

```bash
git add scripts/cruxes/c2-c3-venues.sh scripts/cruxes/fixtures docs/04-cruxes.md
git commit -m "crux: C2/C3 venue funding endpoints and Oct-2025 history check"
```

### Task 0.3: Crux C1, HTS `transferFrom` from a contract (needs operator)

**Files:**
- Create: `scripts/cruxes/lib.ts`, `scripts/cruxes/c1-hts-transferfrom.ts`

- [ ] **Step 1: Ask the user for the testnet operator.** Ask: "Please put OPERATOR_ID and OPERATOR_KEY (ECDSA hex) from portal.hedera.com into `.env` so I can run the testnet crux checks. Is that done?" Wait for confirmation.

- [ ] **Step 2: Write `scripts/cruxes/lib.ts`** (shared by C1/C4/C5/C8):

```ts
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hashgraph/sdk";
import { ethers } from "ethers";

export const OUT = path.join(import.meta.dirname, ".out");
fs.mkdirSync(OUT, { recursive: true });

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}
export const MIRROR = process.env.MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";
export const RPC = process.env.JSON_RPC_URL ?? "https://testnet.hashio.io/api";

export function operatorClient(): Client {
  const c = Client.forTestnet();
  c.setOperator(AccountId.fromString(env("OPERATOR_ID")), PrivateKey.fromStringECDSA(env("OPERATOR_KEY")));
  return c;
}

/** Create an ECDSA account with an EVM alias so ethers wallets map onto it. */
export async function newEcdsaAccount(client: Client, hbar = 20) {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(hbar))
    .execute(client);
  const id = (await tx.getReceipt(client)).accountId!;
  return { id, key, evm: "0x" + key.publicKey.toEvmAddress() };
}

export function wallet(key: PrivateKey) {
  return new ethers.Wallet("0x" + key.toStringRaw(), new ethers.JsonRpcProvider(RPC));
}

export function compile(source: string, name: string) {
  const input = {
    language: "Solidity",
    sources: { "C.sol": { content: source } },
    settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  if (out.errors?.some((e: any) => e.severity === "error")) throw new Error(JSON.stringify(out.errors, null, 2));
  const c = out.contracts["C.sol"][name];
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function save(name: string, data: unknown) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 2));
}
export function load<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(OUT, name), "utf8")) as T;
}
```

- [ ] **Step 3: Write `scripts/cruxes/c1-hts-transferfrom.ts`**

```ts
import { TokenCreateTransaction, TokenSupplyType, TokenType } from "@hashgraph/sdk";
import { ethers } from "ethers";
import { compile, newEcdsaAccount, operatorClient, save, wallet } from "./lib";

const SRC = `
pragma solidity ^0.8.24;
interface IERC20 { function transferFrom(address,address,uint256) external returns (bool); function balanceOf(address) external view returns (uint256); }
interface IHTS { function associateToken(address account, address token) external returns (int64); }
contract C1 {
  address public immutable token;
  event Pinged(address indexed sender, uint64 x);
  constructor(address t) { token = t; }
  function associate() external { int64 rc = IHTS(address(0x167)).associateToken(address(this), token); require(rc == 22, "assoc failed"); }
  function pull(uint256 amt) external { require(IERC20(token).transferFrom(msg.sender, address(this), amt), "tf false"); }
  function bal() external view returns (uint256) { return IERC20(token).balanceOf(address(this)); }
  function ping(uint64 x) external { emit Pinged(msg.sender, x); }
}`;

const ERC20 = ["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)"];

async function main() {
  const client = operatorClient();
  const user = await newEcdsaAccount(client, 30);
  console.log("user", user.id.toString(), user.evm);

  const tokenTx = await new TokenCreateTransaction()
    .setTokenName("fUSD crux").setTokenSymbol("fUSDc").setDecimals(6)
    .setInitialSupply(1_000_000_000).setTreasuryAccountId(user.id)
    .setTokenType(TokenType.FungibleCommon).setSupplyType(TokenSupplyType.Infinite)
    .setSupplyKey(user.key).setAdminKey(user.key)
    .freezeWith(client).sign(user.key);
  const tokenId = (await (await tokenTx.execute(client)).getReceipt(client)).tokenId!;
  const tokenEvm = "0x" + tokenId.toSolidityAddress();
  console.log("token", tokenId.toString(), tokenEvm);

  const w = wallet(user.key);
  const { abi, bytecode } = compile(SRC, "C1");
  const c1 = await new ethers.ContractFactory(abi, bytecode, w).deploy(tokenEvm, { gasLimit: 3_000_000 });
  await c1.waitForDeployment();
  const addr = await c1.getAddress();
  console.log("C1", addr);

  await (await (c1 as any).associate({ gasLimit: 1_000_000 })).wait();
  console.log("associated");

  const token = new ethers.Contract(tokenEvm, ERC20, w);
  await (await token.approve(addr, 1000n, { gasLimit: 1_000_000 })).wait();
  console.log("allowance", await token.allowance(user.evm, addr));

  await (await (c1 as any).pull(1000n, { gasLimit: 1_000_000 })).wait();
  const bal = await (c1 as any).bal();
  console.log("contract balance after pull", bal);

  let overRejected = false;
  try { await (await (c1 as any).pull(10_000n, { gasLimit: 1_000_000 })).wait(); } catch (e) { overRejected = true; console.log("over-allowance revert:", (e as Error).message.slice(0, 160)); }

  save("c1.json", { user: { id: user.id.toString(), key: user.key.toStringRaw(), evm: user.evm }, tokenId: tokenId.toString(), tokenEvm, contract: addr, abi });
  const pass = bal === 1000n && overRejected;
  console.log(pass ? "C1 PASS" : "C1 FAIL");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 4: Run it**

Run: `pnpm --filter @fixpoint/scripts crux:c1`
Expected: `C1 PASS`, with `contract balance after pull 1000n` and a revert on the over-allowance pull. If `setECDSAKeyWithAlias` does not exist in the installed SDK, use `.setKey(key).setAlias(key.publicKey.toEvmAddress())` and log the friction. If `associate()` fails, try deploying with `ContractCreateFlow().setMaxAutomaticTokenAssociations(1)` and record which path worked. **If C1 fails both ways:** record the D8 fallback ("ERC-20 collateral on Hedera EVM; HIP-336 applies to HBAR only") and tell W0 to switch Task 10 to deploying `MockFUSD` as the collateral.

- [ ] **Step 5: Record and commit.** Fill in the C1 result in `docs/04-cruxes.md`.

```bash
git add scripts/cruxes/lib.ts scripts/cruxes/c1-hts-transferfrom.ts docs/04-cruxes.md
git commit -m "crux: C1 HTS transferFrom via EVM facade from a contract"
```

### Task 0.4: Crux C4, HCS to mirror-node latency

**Files:**
- Create: `scripts/cruxes/c4-mirror-latency.ts`

- [ ] **Step 1: Write the script**

```ts
import { TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { MIRROR, operatorClient, save, sleep } from "./lib";

async function main() {
  const client = operatorClient();
  const topicId = (await (await new TopicCreateTransaction().setTopicMemo("fixpoint crux c4").execute(client)).getReceipt(client)).topicId!;
  const lat: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const r = await (await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify({ i, t0 })).execute(client)).getReceipt(client);
    const seq = r.topicSequenceNumber!.toString();
    for (;;) {
      const res = await fetch(`${MIRROR}/api/v1/topics/${topicId}/messages/${seq}`);
      if (res.ok) {
        const m = (await res.json()) as { consensus_timestamp: string; sequence_number: number; payer_account_id: string };
        lat.push(Date.now() - t0);
        console.log(`seq ${m.sequence_number} ts ${m.consensus_timestamp} payer ${m.payer_account_id} visible after ${Date.now() - t0} ms`);
        break;
      }
      await sleep(250);
    }
  }
  const max = Math.max(...lat);
  save("c4.json", { topicId: topicId.toString(), latenciesMs: lat });
  console.log(max < 15_000 ? `C4 PASS (max ${max} ms)` : `C4 SLOW (max ${max} ms): raise MAX_DATA_AGE_S`);
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter @fixpoint/scripts crux:c4`
Expected: five lines that each show `sequence_number`, a `consensus_timestamp` of the form `seconds.nanos`, and latency. The last line reads `C4 PASS`. Record the max latency in `docs/04-cruxes.md`. It sets the default for `MAX_DATA_AGE_S`, which W0 Task 5 uses (default 120 s; raise it if the latency is above 15 s).

- [ ] **Step 3: Commit**

```bash
git add scripts/cruxes/c4-mirror-latency.ts docs/04-cruxes.md
git commit -m "crux: C4 HCS to mirror-node latency"
```

### Task 0.5: Crux C5, a scheduled contract call paid by the human approver

**Files:**
- Create: `scripts/cruxes/c5-schedule-contract-call.ts`

- [ ] **Step 1: Write the script.** It reuses the C1 contract's `ping(uint64)`.

```ts
import { ContractExecuteTransaction, ContractFunctionParameters, ContractId, ScheduleCreateTransaction, ScheduleInfoQuery, ScheduleSignTransaction } from "@hashgraph/sdk";
import Long from "long";
import { load, MIRROR, newEcdsaAccount, operatorClient, sleep } from "./lib";

async function main() {
  const client = operatorClient();
  const { contract } = load<{ contract: string }>("c1.json");
  const human = await newEcdsaAccount(client, 10);
  console.log("human", human.id.toString(), human.evm);

  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, contract))
    .setGas(200_000)
    .setFunction("ping", new ContractFunctionParameters().addUint64(Long.fromNumber(42)));

  const sched = await new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setPayerAccountId(human.id)
    .setScheduleMemo("fixpoint crux c5")
    .execute(client);
  const scheduleId = (await sched.getReceipt(client)).scheduleId!;
  const before = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(client);
  console.log("schedule", scheduleId.toString(), "executed before sign:", before.executed !== null);

  const sign = await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWith(client).sign(human.key);
  await (await sign.execute(client)).getReceipt(client);
  await sleep(6000);
  const after = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(client);
  console.log("executed after sign:", after.executed !== null);

  const logs = await (await fetch(`${MIRROR}/api/v1/contracts/${contract}/results/logs?order=desc&limit=5`)).json() as { logs: { topics: string[] }[] };
  const senderTopic = "0x" + human.evm.slice(2).toLowerCase().padStart(64, "0");
  const seen = logs.logs.some((l) => l.topics[1]?.toLowerCase() === senderTopic);
  console.log("Pinged with msg.sender == human:", seen);
  console.log(before.executed === null && after.executed !== null && seen ? "C5 PASS" : "C5 FAIL");
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter @fixpoint/scripts add long && pnpm --filter @fixpoint/scripts crux:c5`
Expected: `executed before sign: false`, `executed after sign: true`, `Pinged with msg.sender == human: true`, `C5 PASS`. **If it fails** (for example `SCHEDULED_TRANSACTION_NOT_IN_WHITELIST`), record the fallback in `docs/04-cruxes.md`: the human calls `approveLarge` directly (`pnpm --filter @fixpoint/hedger approve-direct`). The interface does not change, because D13 already covers this.

- [ ] **Step 3: Commit**

```bash
git add scripts/cruxes/c5-schedule-contract-call.ts scripts/package.json pnpm-lock.yaml docs/04-cruxes.md
git commit -m "crux: C5 scheduled ContractExecute paid by the approver"
```

### Task 0.6: Crux C8, mirror-node contract logs with timestamps

**Files:**
- Create: `scripts/cruxes/c8-mirror-logs.ts`

- [ ] **Step 1: Write the script**

```ts
import { ethers } from "ethers";
import { load, MIRROR } from "./lib";

async function main() {
  const { contract, abi } = load<{ contract: string; abi: any[] }>("c1.json");
  const iface = new ethers.Interface(abi);
  const res = await fetch(`${MIRROR}/api/v1/contracts/${contract}/results/logs?order=asc&limit=25`);
  const body = (await res.json()) as { logs: { timestamp: string; topics: string[]; data: string; transaction_hash: string }[]; links: { next: string | null } };
  for (const l of body.logs) {
    const parsed = iface.parseLog({ topics: l.topics, data: l.data });
    console.log(l.timestamp, l.transaction_hash.slice(0, 18), parsed?.name, parsed?.args.toArray());
  }
  const ok = body.logs.length > 0 && body.logs.every((l) => /^\d+\.\d{9}$/.test(l.timestamp));
  console.log(ok ? "C8 PASS" : "C8 FAIL");
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter @fixpoint/scripts crux:c8`
Expected: at least one decoded `Pinged` log whose `timestamp` has the form `1765000000.123456789`, then `C8 PASS`. On failure, record the fallback (`eth_getLogs` + `/api/v1/contracts/results/{txHash}` for timestamps) and tell W0 to adjust Task 7.

- [ ] **Step 3: Commit, then re-read**

```bash
git add scripts/cruxes/c8-mirror-logs.ts docs/04-cruxes.md
git commit -m "crux: C8 mirror-node contract logs decode with consensus timestamps"
```

Then re-read `docs/04-cruxes.md` and the spec. If any crux failed, apply its fallback in the matching W0 task before tagging `interfaces-v1`.

C6, C7 and C9 are stretch items or docs-only. They are not blocking, so skip them unless there is time after W8. **C9 is resolved by this plan without a check:** use `@hashgraph/sdk` + ethers directly, not the Agent Kit (record "resolved: not needed" in the C9 row).

---

## Acceptance gates ("done" for the whole project)

| Gate | Command | Expected |
|---|---|---|
| Unit + integration tests | `pnpm test` | All packages green, including contract tests and quant parity at 1e-12 |
| Types | `pnpm typecheck` | No errors |
| Honesty proof | `pnpm verify` | `PASS`, with N actions checked and 0 failures, on testnet data |
| Replay determinism | `pnpm replay -- --check` | Passive-vs-agent table, then `PASS: matches committed hash` (fresh clone, no network) |
| E2E on testnet | `pnpm e2e` | 3 periods posted, at least 1 `Opened`, 4 attacks refused, verify PASS |
| Dashboard | hosted URL | All 4 attack buttons show a refusal, each with a mirror-node link |
| Docs | README | Judge path, honesty table, friction log; `docs/02-demo-script.md` numbers filled in |
