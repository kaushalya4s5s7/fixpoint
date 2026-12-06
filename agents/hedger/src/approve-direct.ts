import { evmWallet, fundingSwap, fusdToUnits, loadConfig, loadEnvFiles, revertName } from "@fixpoint/shared";

/** C5 fallback (D13): the human calls approveLarge directly. Usage: approve-direct <takerEvm> <fUSD> <decisionSeq> */
loadEnvFiles();
const cfg = loadConfig("approver");
const [taker, fusd, seq] = process.argv.slice(2);
if (!taker || !fusd || !seq) { console.error("usage: approve-direct <takerEvm> <fUSD> <decisionSeq>"); process.exit(2); }
if (!/^0x[0-9a-fA-F]{40}$/.test(taker)) { console.error(`bad taker address ${taker}`); process.exit(2); }
const amount = Number(fusd);
if (!(Number.isFinite(amount) && amount > 0)) { console.error(`bad fUSD amount ${fusd}`); process.exit(2); }
if (!/^\d+$/.test(seq) || BigInt(seq) === 0n) { console.error("decisionSeq must be the hedger's SCHEDULE DECISION sequence number (> 0)"); process.exit(2); }
const swap = fundingSwap(cfg.FUNDING_SWAP_ADDRESS, evmWallet(cfg.HUMAN_APPROVER_KEY, cfg.JSON_RPC_URL, cfg.CHAIN_ID));
try {
  const tx = await swap.approveLarge!(taker, fusdToUnits(amount), BigInt(seq), { gasLimit: 200_000n });
  await tx.wait();
  console.log(`approveLarge tx ${tx.hash}`);
  process.exit(0);
} catch (e) {
  console.error(`approveLarge reverted: ${revertName(e)}`);
  process.exit(1);
}
