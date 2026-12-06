import { ContractExecuteTransaction, ContractFunctionParameters, ContractId, ScheduleCreateTransaction, ScheduleInfoQuery, ScheduleSignTransaction } from "@hashgraph/sdk";
import { load, MIRROR, newEcdsaAccount, operatorClient, sleep } from "./lib";

async function main() {
  const client = operatorClient();
  const { contract } = load<{ contract: string }>("c1.json");
  const human = await newEcdsaAccount(client, 10);
  console.log("human", human.id.toString(), human.evm);

  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, contract))
    .setGas(200_000)
    .setFunction("ping", new ContractFunctionParameters().addUint64(42));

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
  client.close();
  process.exit(before.executed === null && after.executed !== null && seen ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
