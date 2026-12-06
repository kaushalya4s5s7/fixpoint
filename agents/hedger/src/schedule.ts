import { AccountId, ContractExecuteTransaction, ContractFunctionParameters, ContractId, ScheduleCreateTransaction, Timestamp, type Client, type Key } from "@hashgraph/sdk";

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

export interface LargeApprovalOpts { contract: string; taker: string; notionalUnits: bigint; decisionSeq: bigint; approverId: string; ttlS: number }

/**
 * D13: wrap approveLarge(taker, maxNotional, decisionSeq) in a scheduled tx whose PAYER is the human approver.
 * It executes only when the approver signs (crux C5); msg.sender is then the approver, which the contract requires.
 * The admin key is the hedger's, so a stale or wrong schedule can be deleted (ScheduleDeleteTransaction).
 */
export function buildLargeApprovalSchedule(o: LargeApprovalOpts, adminKey: Key, nowMs = Date.now()): ScheduleCreateTransaction {
  const inner = new ContractExecuteTransaction()
    .setContractId(ContractId.fromEvmAddress(0, 0, o.contract))
    .setGas(200_000)
    .setFunction("approveLarge", approveLargeParams(o.taker, o.notionalUnits, o.decisionSeq));
  return new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setPayerAccountId(AccountId.fromString(o.approverId))
    .setAdminKey(adminKey)
    .setScheduleMemo(`fixpoint large hedge decision #${o.decisionSeq}`)
    // NOT covered by crux C5 (which used the default expiry). If the live run errors on this (e.g.
    // SCHEDULE_EXPIRATION_TIME_TOO_FAR_IN_FUTURE or a long-term-schedules flag), drop this line: the network default
    // (30 min on testnet) gives the same fail-closed behaviour.
    .setExpirationTime(Timestamp.fromDate(new Date(nowMs + o.ttlS * 1000)));
}

export async function scheduleLargeApproval(client: Client, o: LargeApprovalOpts): Promise<string> {
  const admin = client.operatorPublicKey;
  if (!admin) throw new Error("scheduleLargeApproval: client has no operator key");
  const tx = await buildLargeApprovalSchedule(o, admin).execute(client);
  const id = (await tx.getReceipt(client)).scheduleId;
  if (!id) throw new Error("ScheduleCreate receipt without scheduleId");
  return id.toString();
}
