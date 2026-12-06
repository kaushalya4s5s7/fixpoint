import { AccountId, ContractExecuteTransaction, ContractFunctionParameters, ContractId, ScheduleCreateTransaction, Timestamp, type Client } from "@hashgraph/sdk";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * approveLarge(taker, maxNotional, decisionSeq) parameters. SDK 2.81 rejects Long at runtime (crux log, Task 0.5),
 * so values go in as plain numbers, which is exact below 2^53 (9e9 fUSD). decisionSeq 0 is refused here as well as
 * on-chain (MissingDecision): a schedule must always point at a real DECISION message.
 */
export function approveLargeParams(taker: string, notionalUnits: bigint, decisionSeq: bigint): ContractFunctionParameters {
  if (!/^0x[0-9a-fA-F]{40}$/.test(taker)) throw new Error(`approveLarge: bad taker ${taker}`);
  if (notionalUnits <= 0n || notionalUnits > MAX_SAFE) throw new Error(`approveLarge: notional out of range ${notionalUnits}`);
  if (decisionSeq <= 0n || decisionSeq > MAX_SAFE) throw new Error(`approveLarge: decisionSeq must be a real HCS sequence number, got ${decisionSeq}`);
  return new ContractFunctionParameters().addAddress(taker).addUint256(Number(notionalUnits)).addUint64(Number(decisionSeq));
}

/**
 * D13: wrap approveLarge(taker, maxNotional, decisionSeq) in a scheduled tx whose PAYER is the human approver.
 * It executes only when the approver signs (crux C5); msg.sender is then the approver, which the contract requires.
 */
export async function scheduleLargeApproval(client: Client, o: { contract: string; taker: string; notionalUnits: bigint; decisionSeq: bigint; approverId: string; ttlS: number }): Promise<string> {
  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, o.contract))
    .setGas(200_000)
    .setFunction("approveLarge", approveLargeParams(o.taker, o.notionalUnits, o.decisionSeq));
  const tx = await new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setPayerAccountId(AccountId.fromString(o.approverId))
    .setScheduleMemo(`fixpoint large hedge decision #${o.decisionSeq}`)
    .setExpirationTime(Timestamp.fromDate(new Date(Date.now() + o.ttlS * 1000)))
    .execute(client);
  const id = (await tx.getReceipt(client)).scheduleId;
  if (!id) throw new Error("ScheduleCreate receipt without scheduleId");
  return id.toString();
}
