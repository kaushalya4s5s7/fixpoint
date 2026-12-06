import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";

const ROOT = path.join(__dirname, "..", "..");
const ENV_LOCAL = path.join(ROOT, ".env.local");
const req = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`missing ${k} (run scripts/setup-testnet first)`); return v; };
const aprWad = (x: string) => BigInt(Math.round(Number(x) * 1e9)) * 10n ** 9n;
const U = 10n ** 6n;

function mergeEnv(updates: Record<string, string>) {
  const lines = fs.existsSync(ENV_LOCAL) ? fs.readFileSync(ENV_LOCAL, "utf8").replace(/\n$/, "").split("\n") : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${v}`; else lines.push(`${k}=${v}`);
  }
  fs.writeFileSync(ENV_LOCAL, lines.join("\n") + "\n");
}

async function main() {
  const period = BigInt(process.env.PERIOD_SECONDS ?? "300");
  const caps = {
    maxInventoryNotional: BigInt(process.env.CAP_MAX_INVENTORY ?? "500000") * U,
    maxDv01: BigInt(process.env.CAP_MAX_DV01_UNITS ?? "50000"),
    maxJumpWad: aprWad(process.env.MAX_JUMP_APR ?? "0.5"), // same threshold the benchmark uses (D12)
    staleAfter: BigInt(process.env.CAP_STALE_AFTER ?? String(2n * period)),
    stressMoveWad: aprWad(process.env.CAP_STRESS_MOVE_APR ?? "0.5"), // from `pnpm --filter @fixpoint/quant stress-move replay/data/seed-history.json` (W2 Task 3)
    largeNotional: BigInt(process.env.LARGE_TRADE_THRESHOLD ?? "50000") * U,
  };
  const [owner] = await ethers.getSigners();
  console.log("owner (operator):", owner!.address, "caps:", caps);

  const swap = await (await ethers.getContractFactory("FundingSwap")).deploy(
    req("FUSD_EVM_ADDRESS"), req("BENCHMARK_EVM_ADDRESS"), req("MM_EVM_ADDRESS"), req("HUMAN_APPROVER_EVM_ADDRESS"), period, caps,
    { gasLimit: 6_000_000 },
  );
  await swap.waitForDeployment();
  const address = await swap.getAddress();
  console.log("FundingSwap:", address);

  await (await swap.associateCollateral({ gasLimit: 1_000_000 })).wait();
  console.log("associated with fUSD");

  fs.mkdirSync(path.join(__dirname, "..", "deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", "deployments", "testnet.json"),
    JSON.stringify({ address, period: period.toString(), caps: Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, v.toString()])), deployedAt: new Date().toISOString() }, null, 2) + "\n");
  mergeEnv({ FUNDING_SWAP_ADDRESS: address });
  console.log(`hashscan: https://hashscan.io/testnet/contract/${address}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
