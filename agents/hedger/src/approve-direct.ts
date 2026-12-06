import { createInterface } from "node:readline/promises";
import { ethers } from "ethers";
import { evmWallet, fundingSwap, fusdToUnits, getMessage, loadConfig, loadEnvFiles, revertName } from "@fixpoint/shared";
import { confirmGate, describeCall, hedgerIdentityFromEnv, isYes, verifyLargeApproval } from "./approval";

/**
 * C5 fallback (D13): the human calls approveLarge directly, after the same DECISION check as the scheduled path.
 * Usage: approve-direct <takerEvm> <fUSD> <decisionSeq> [--yes]
 */
loadEnvFiles();
const cfg = loadConfig("approver");
let hedger: { hedgerId: string; hedgerEvm: string };
try { hedger = hedgerIdentityFromEnv(process.env); } catch (e) { console.error(`REFUSED: ${(e as Error).message}`); process.exit(2); }
const all = process.argv.slice(2);
const yes = all.includes("--yes");
const [taker, fusd, seq] = all.filter((a) => a !== "--yes");
if (!taker || !fusd || !seq) { console.error("usage: approve-direct <takerEvm> <fUSD> <decisionSeq> [--yes]"); process.exit(2); }
if (!ethers.isAddress(taker)) { console.error(`bad taker address ${taker}`); process.exit(2); }
const amount = Number(fusd);
if (!(Number.isFinite(amount) && amount > 0)) { console.error(`bad fUSD amount ${fusd}`); process.exit(2); }
if (!/^\d+$/.test(seq) || BigInt(seq) === 0n) { console.error("decisionSeq must be the hedger's SCHEDULE DECISION sequence number (> 0)"); process.exit(2); }
const call = { taker, maxNotional: fusdToUnits(amount), decisionSeq: BigInt(seq) };
try {
  const decision = await getMessage(cfg.MIRROR_URL, cfg.TOPIC_DECISIONS, call.decisionSeq);
  const check = verifyLargeApproval({ call, ...hedger, swapAddress: cfg.FUNDING_SWAP_ADDRESS, decision, nowS: Math.floor(Date.now() / 1000) });
  console.log(`call: ${describeCall(call)} on ${cfg.FUNDING_SWAP_ADDRESS}`);
  if (!check.ok) { console.error(`REFUSED, not sending:\n${check.problems.map((p) => `  - ${p}`).join("\n")}`); process.exit(1); }
  const ask = async () => {
    if (!process.stdin.isTTY) { console.error("no TTY: pass --yes to confirm non-interactively"); return false; }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { return isYes(await rl.question("Send this approveLarge? [y/N] ")); } finally { rl.close(); }
  };
  if (!(await confirmGate(check, { yes, ask }))) { console.log("not sent."); process.exit(1); }
  const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, evmWallet(cfg.HUMAN_APPROVER_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID));
  const tx = await swap.approveLarge!(call.taker, call.maxNotional, call.decisionSeq, { gasLimit: 200_000n });
  await tx.wait();
  console.log(`approveLarge tx ${tx.hash}`);
  process.exit(0);
} catch (e) {
  console.error(`approveLarge failed: ${revertName(e)} ${String(e).slice(0, 200)}`);
  process.exit(1);
}
