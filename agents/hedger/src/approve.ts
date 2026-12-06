import { createInterface } from "node:readline/promises";
import { ScheduleId, ScheduleInfoQuery, ScheduleSignTransaction } from "@hashgraph/sdk";
import { getMessage, hederaClient, loadConfig, loadEnvFiles } from "@fixpoint/shared";
import { confirmGate, describeCall, hedgerIdentityFromEnv, isYes, verifyLargeApproval, type ScheduledBody, type ScheduleState } from "./approval";

/**
 * The human approver co-signs a hedger schedule (D13, crux C5). Never blind: the scheduled call is decoded and checked
 * against FundingSwap and against its SCHEDULE DECISION on HCS before anything is signed.
 * Usage: pnpm --filter @fixpoint/hedger approve <scheduleId> [--yes]
 */
loadEnvFiles();
const cfg = loadConfig("approver");
let hedger: { hedgerId: string; hedgerEvm: string };
try { hedger = hedgerIdentityFromEnv(process.env); } catch (e) { console.error(`REFUSED: ${(e as Error).message}`); process.exit(2); }
const args = process.argv.slice(2);
const yes = args.includes("--yes");
const id = args.find((a) => a !== "--yes");
if (!id) { console.error("usage: pnpm --filter @fixpoint/hedger approve <scheduleId> [--yes]"); process.exit(2); }
const client = hederaClient(cfg.HUMAN_APPROVER_ID, cfg.HUMAN_APPROVER_KEY);
try {
  const info = await new ScheduleInfoQuery().setScheduleId(ScheduleId.fromString(id)).execute(client);
  const nowS = Math.floor(Date.now() / 1000);
  const state: ScheduleState = { executed: info.executed !== null, deleted: info.deleted !== null, expiresAtS: info.expirationTime ? info.expirationTime.seconds.toNumber() : null };
  const body = info.schedulableTransactionBody as ScheduledBody | null;
  // First pass decodes the call (to learn decisionSeq); second pass checks it against DECISION #seq from the mirror.
  const creatorId = info.creatorAccountId?.toString() ?? null;
  const first = verifyLargeApproval({ body, state, creatorId, ...hedger, swapAddress: cfg.FUNDING_SWAP_ADDRESS, decision: null, nowS });
  const decision = first.call && first.call.decisionSeq > 0n ? await getMessage(cfg.MIRROR_URL, cfg.TOPIC_DECISIONS, first.call.decisionSeq) : null;
  const check = verifyLargeApproval({ body, state, creatorId, ...hedger, swapAddress: cfg.FUNDING_SWAP_ADDRESS, decision, nowS });
  console.log(`schedule ${id}: memo="${info.scheduleMemo}" creator=${creatorId} payer=${info.payerAccountId} expires=${info.expirationTime?.toDate().toISOString()}`);
  console.log(`  call: ${check.call ? describeCall(check.call) : "(not decodable)"}`);
  if (!check.ok) {
    console.error(`REFUSED, not signing:\n${check.problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log(`  matches hedger SCHEDULE DECISION #${check.call!.decisionSeq} (consensus ${decision!.consensusTs})`);
    const ask = async () => {
      if (!process.stdin.isTTY) { console.error("no TTY: pass --yes to confirm non-interactively"); return false; }
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try { return isYes(await rl.question("Sign this approveLarge? [y/N] ")); } finally { rl.close(); }
    };
    if (await confirmGate(check, { yes, ask })) {
      const rx = await (await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(id)).execute(client)).getReceipt(client);
      console.log(`signed: ${rx.status}. The approveLarge call runs now; the hedger opens on its next tick.`);
    } else {
      console.log("not signed.");
      process.exitCode = 1;
    }
  }
} catch (e) {
  console.error(`approve failed: ${String(e)}`);
  process.exitCode = 1;
} finally {
  client.close(); // the SDK keeps gRPC channels open (crux log, Task 0.4)
}
process.exit(process.exitCode ?? 0);
