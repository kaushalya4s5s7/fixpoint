import { ScheduleId, ScheduleInfoQuery, ScheduleSignTransaction } from "@hashgraph/sdk";
import { hederaClient, loadConfig, loadEnvFiles } from "@fixpoint/shared";

/** The human approver co-signs a hedger schedule (D13, crux C5). Usage: pnpm --filter @fixpoint/hedger approve <scheduleId> */
loadEnvFiles();
const cfg = loadConfig("approver");
const id = process.argv[2];
if (!id) { console.error("usage: pnpm --filter @fixpoint/hedger approve <scheduleId>"); process.exit(2); }
const client = hederaClient(cfg.HUMAN_APPROVER_ID, cfg.HUMAN_APPROVER_KEY);
try {
  const info = await new ScheduleInfoQuery().setScheduleId(ScheduleId.fromString(id)).execute(client);
  console.log(`schedule ${id}: memo="${info.scheduleMemo}" payer=${info.payerAccountId} executed=${info.executed !== null} expires=${info.expirationTime?.toDate().toISOString()}`);
  const rx = await (await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(id)).execute(client)).getReceipt(client);
  console.log(`signed: ${rx.status}. The approveLarge call runs now; the hedger opens on its next tick.`);
} catch (e) {
  console.error(`approve failed: ${String(e)}`);
  process.exitCode = 1;
} finally {
  client.close(); // the SDK keeps gRPC channels open (crux log, Task 0.4)
}
process.exit(process.exitCode ?? 0);
