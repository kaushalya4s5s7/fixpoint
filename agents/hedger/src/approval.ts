import { fundingSwapInterface, unitsToFusd, type DecisionMsg, type TopicEntry } from "@fixpoint/shared";

/**
 * The human's co-sign checks (D13). The hedger key also lives on the hosted dashboard, so whoever holds it could schedule
 * approveLarge(attacker, huge, …) or post a matching-looking DECISION. These checks make the human see exactly what they
 * sign and refuse anything that is not an approveLarge on our FundingSwap that matches its SCHEDULE DECISION.
 * Pure: the CLIs fetch the schedule and the DECISION, this decides.
 */

/** The raw SchedulableTransactionBody (ScheduleInfo.schedulableTransactionBody). Read raw on purpose: SDK 2.81's
 * ContractId._fromProtobuf drops evmAddress, so ScheduleInfo.scheduledTransaction.contractId comes back as 0.0.0. */
export interface ScheduledBody {
  contractCall?: {
    contractID?: { evmAddress?: Uint8Array | null; contractNum?: unknown; shardNum?: unknown; realmNum?: unknown } | null;
    functionParameters?: Uint8Array | null;
    gas?: unknown;
    amount?: unknown;
  } | null;
  [k: string]: unknown;
}
export interface ScheduleState { executed: boolean; deleted: boolean; expiresAtS: number | null }
export interface ApproveCall { taker: string; maxNotional: bigint; decisionSeq: bigint }
export interface ApprovalCheck { ok: boolean; problems: string[]; call: ApproveCall | null }

const MAX_GAS = 300_000n; // the approver pays the scheduled gas; ours is 200k
const hex = (b: Uint8Array) => "0x" + Buffer.from(b).toString("hex");
const big = (x: unknown): bigint => (x == null ? 0n : BigInt(String(x)));

function decodeScheduledCall(body: ScheduledBody, swapAddress: string, problems: string[]): ApproveCall | null {
  // Any other populated body (a transfer, a token op, …) is refused. Envelope fields and empty repeated fields
  // (protobufjs materialises them as own []) are not bodies.
  const isSet = (v: unknown) => v != null && !(Array.isArray(v) && v.length === 0);
  const other = Object.keys(body).filter((k) => k !== "contractCall" && !["transactionFee", "memo", "maxCustomFees"].includes(k) && isSet(body[k]));
  const cc = body.contractCall;
  if (!cc || other.length) { problems.push(`not a contract call (${other.join(",") || "empty body"})`); return null; }
  const id = cc.contractID;
  const evm = id?.evmAddress && id.evmAddress.length === 20 ? hex(id.evmAddress)
    : id ? "0x" + big(id.contractNum).toString(16).padStart(40, "0") : null; // long-zero form for a num-only id
  if (!evm || evm.toLowerCase() !== swapAddress.toLowerCase()) problems.push(`contract ${evm ?? "none"} is not FundingSwap ${swapAddress}`);
  if (big(cc.amount) !== 0n) problems.push(`sends ${cc.amount} tinybar HBAR with the call`);
  if (big(cc.gas) > MAX_GAS) problems.push(`gas ${cc.gas} > ${MAX_GAS} (the approver pays it)`);
  if (!cc.functionParameters?.length) { problems.push("no function call data"); return null; }
  let parsed;
  try { parsed = fundingSwapInterface.parseTransaction({ data: hex(cc.functionParameters) }); } catch { parsed = null; }
  if (!parsed || parsed.name !== "approveLarge") { problems.push(`function is ${parsed?.name ?? "undecodable"}, not approveLarge`); return null; }
  return { taker: String(parsed.args[0]), maxNotional: BigInt(parsed.args[1]), decisionSeq: BigInt(parsed.args[2]) };
}

function decisionProblems(entry: TopicEntry | null, call: ApproveCall, hedgerId: string): string[] {
  if (!entry || entry.msg?.kind !== "DECISION") return [`DECISION #${call.decisionSeq} not found on the DECISIONS topic`];
  const m = entry.msg as DecisionMsg;
  const p: string[] = [];
  // Identity comes from the consensus payer, never from the body: the DECISIONS submit key is 1-of-2 (MM or hedger),
  // so the MM key could post agent:"hedger". Same rule as pendingScheduleFrom in main.ts.
  if (entry.payer !== hedgerId) p.push(`DECISION payer ${entry.payer} is not the hedger account ${hedgerId}`);
  if (entry.seq !== call.decisionSeq) p.push(`DECISION sequence ${entry.seq} != call decisionSeq ${call.decisionSeq}`);
  if (m.agent !== "hedger") p.push(`DECISION agent is ${m.agent}, not hedger`);
  if (m.decision !== "SCHEDULE") p.push(`DECISION is ${m.decision}, not SCHEDULE`);
  const taker = typeof m.action.taker === "string" ? m.action.taker : null;
  if (!taker || taker.toLowerCase() !== call.taker.toLowerCase()) p.push(`taker ${call.taker} != DECISION action.taker ${taker}`);
  const n = m.action.notional;
  if (typeof n !== "number" || !Number.isInteger(n) || BigInt(n) * 1_000_000n !== call.maxNotional) {
    p.push(`maxNotional ${unitsToFusd(call.maxNotional)} fUSD != DECISION action.notional ${String(n)}`);
  }
  return p;
}

/**
 * Scheduled mode: pass body + state (the call is decoded from the schedule). Direct mode (approve-direct): pass call only.
 * ok only when there are no problems at all; the CLIs never sign or send otherwise, --yes included.
 */
export function verifyLargeApproval(o: {
  body?: ScheduledBody | null; state?: ScheduleState; call?: ApproveCall;
  /** ScheduleInfo.creatorAccountId (scheduled mode): must be the hedger account. */
  creatorId?: string | null;
  hedgerId: string;   // HEDGER_ID: required payer of the DECISION and creator of the schedule
  hedgerEvm: string;  // HEDGER_EVM_ADDRESS: the only taker an approveLarge may name
  swapAddress: string; decision: TopicEntry | null; nowS: number;
}): ApprovalCheck {
  const problems: string[] = [];
  if (o.body !== undefined && o.creatorId !== o.hedgerId) problems.push(`schedule creator ${o.creatorId ?? "unknown"} is not the hedger account ${o.hedgerId}`);
  if (o.state) {
    if (o.state.executed) problems.push("schedule already executed");
    if (o.state.deleted) problems.push("schedule deleted");
    if (o.state.expiresAtS !== null && o.state.expiresAtS <= o.nowS) problems.push("schedule expired");
  }
  const call = o.call ?? (o.body ? decodeScheduledCall(o.body, o.swapAddress, problems) : (problems.push("no scheduled transaction"), null));
  if (call) {
    if (call.decisionSeq <= 0n) problems.push("decisionSeq is 0: no DECISION to check against");
    if (call.maxNotional <= 0n) problems.push("maxNotional is 0");
    if (call.taker.toLowerCase() !== o.hedgerEvm.toLowerCase()) problems.push(`taker ${call.taker} is not the hedger EVM address ${o.hedgerEvm}`);
    problems.push(...decisionProblems(o.decision, call, o.hedgerId));
  }
  return { ok: problems.length === 0 && call !== null, problems, call };
}

/**
 * The approver role's frozen config schema has no hedger fields (W0 owns it), so the CLIs read them from the raw env.
 * Fail closed: missing or malformed values throw and nothing is signed.
 */
export function hedgerIdentityFromEnv(env: Record<string, string | undefined>): { hedgerId: string; hedgerEvm: string } {
  const hedgerId = env.HEDGER_ID?.trim() ?? "";
  const hedgerEvm = env.HEDGER_EVM_ADDRESS?.trim() ?? "";
  if (!/^0\.0\.\d+$/.test(hedgerId)) throw new Error("HEDGER_ID must be set to the hedger's 0.0.N account to verify an approval");
  if (!/^0x[0-9a-fA-F]{40}$/.test(hedgerEvm)) throw new Error("HEDGER_EVM_ADDRESS must be set to the hedger's 0x address to verify an approval");
  return { hedgerId, hedgerEvm };
}

export function describeCall(c: ApproveCall): string {
  return `approveLarge(taker=${c.taker}, maxNotional=${unitsToFusd(c.maxNotional)} fUSD, decisionSeq=${c.decisionSeq})`;
}

export const isYes = (answer: string) => /^(y|yes)$/i.test(answer.trim());

/** Sign/send only if every check passed AND (--yes or the human answers y). --yes is for scripted demos and never skips a check. */
export async function confirmGate(check: ApprovalCheck, o: { yes: boolean; ask: () => Promise<boolean> }): Promise<boolean> {
  if (!check.ok) return false;
  return o.yes ? true : o.ask();
}
