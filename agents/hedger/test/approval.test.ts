import { describe, expect, it } from "vitest";
import { ContractExecuteTransaction, ContractFunctionParameters, ContractId, Hbar, TransferTransaction, AccountId } from "@hashgraph/sdk";
import { getAddress } from "ethers";
import type { TopicEntry } from "@fixpoint/shared";
import { approveLargeParams } from "../src/schedule";
import { confirmGate, hedgerIdentityFromEnv, isYes, verifyLargeApproval, type ScheduledBody } from "../src/approval";

const SWAP = "0x" + "22".repeat(20);
const TAKER = "0x" + "bb".repeat(20);
const NOW = 1_765_000_000;
const HEDGER_ID = "0.0.9";
const UNITS = 60_000n * 10n ** 6n;

const bodyOf = (tx: unknown) => (tx as { _getScheduledTransactionBody(): ScheduledBody })._getScheduledTransactionBody();
const call = (o: { contract?: string; fn?: string; params?: ContractFunctionParameters; gas?: number; hbar?: number } = {}) => {
  const tx = new ContractExecuteTransaction().setContractId(ContractId.fromEvmAddress(0, 0, o.contract ?? SWAP)).setGas(o.gas ?? 200_000)
    .setFunction(o.fn ?? "approveLarge", o.params ?? approveLargeParams(TAKER, UNITS, 31n));
  if (o.hbar) tx.setPayableAmount(new Hbar(o.hbar));
  return bodyOf(tx);
};
const state = (over: Partial<{ executed: boolean; deleted: boolean; expiresAtS: number | null }> = {}) => ({ executed: false, deleted: false, expiresAtS: NOW + 600, ...over });
const decision = (over: Record<string, unknown> = {}, action: Record<string, unknown> = { notional: 60_000, taker: TAKER }, seq = 31n): TopicEntry =>
  ({ seq, consensusTs: `${NOW - 60}.0`, payer: HEDGER_ID, msg: { v: 1, ts: 0, nonce: "n", kind: "DECISION", agent: "hedger", decision: "SCHEDULE", inputsHash: "0x" + "0".repeat(64), quant: {}, llm: null, policy: { ok: false, checks: [] }, action, ...over } }) as TopicEntry;
const verify = (o: Partial<Parameters<typeof verifyLargeApproval>[0]> = {}) =>
  verifyLargeApproval({ body: call(), state: state(), creatorId: HEDGER_ID, hedgerId: HEDGER_ID, hedgerEvm: TAKER, swapAddress: SWAP, decision: decision(), nowS: NOW, ...o });

describe("verifyLargeApproval (scheduled co-sign)", () => {
  it("passes a schedule that matches its SCHEDULE DECISION and decodes the call", () => {
    const r = verify();
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.call).toEqual({ taker: getAddress(TAKER), maxNotional: UNITS, decisionSeq: 31n });
  });
  it("refuses another contract, another function, a non-contract-call body, payable value or excessive gas", () => {
    expect(verify({ body: call({ contract: "0x" + "33".repeat(20) }) }).problems.join()).toMatch(/contract/);
    expect(verify({ body: call({ fn: "setPaused", params: new ContractFunctionParameters().addBool(true).addUint64(31) }) }).problems.join()).toMatch(/approveLarge/);
    expect(verify({ body: bodyOf(new TransferTransaction().addHbarTransfer(AccountId.fromString("0.0.5"), new Hbar(1)).addHbarTransfer(AccountId.fromString("0.0.6"), new Hbar(-1))) }).problems.join()).toMatch(/contract call/);
    expect(verify({ body: call({ hbar: 5 }) }).problems.join()).toMatch(/HBAR/);
    expect(verify({ body: call({ gas: 5_000_000 }) }).problems.join()).toMatch(/gas/);
    for (const b of [call({ contract: "0x" + "33".repeat(20) }), call({ hbar: 5 }), call({ gas: 5_000_000 })]) expect(verify({ body: b }).ok).toBe(false);
  });
  it("refuses an executed, deleted or expired schedule", () => {
    expect(verify({ state: state({ executed: true }) }).problems.join()).toMatch(/executed/);
    expect(verify({ state: state({ deleted: true }) }).problems.join()).toMatch(/deleted/);
    expect(verify({ state: state({ expiresAtS: NOW }) }).problems.join()).toMatch(/expired/);
  });
  it("refuses when DECISION #seq is missing or does not match the call", () => {
    expect(verify({ decision: null }).problems.join()).toMatch(/not found/);
    expect(verify({ decision: decision({ agent: "market-maker" }) }).ok).toBe(false);
    expect(verify({ decision: decision({ decision: "HEDGE" }) }).ok).toBe(false);
    expect(verify({ decision: decision({}, { notional: 60_000, taker: "0x" + "cc".repeat(20) }) }).problems.join()).toMatch(/taker/);
    expect(verify({ decision: decision({}, { notional: 59_999, taker: TAKER }) }).problems.join()).toMatch(/notional/);
    expect(verify({ decision: decision({}, { taker: TAKER }) }).problems.join()).toMatch(/notional/);
    expect(verify({ decision: decision({}, undefined, 30n) }).problems.join()).toMatch(/sequence/);
  });
  it("refuses a DECISION not paid by the hedger account (the MM key can also submit to DECISIONS)", () => {
    const forged = { ...decision(), payer: "0.0.4" } as TopicEntry; // agent:"hedger" in the body, but posted by the MM
    const r = verify({ decision: forged });
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/payer/);
  });
  it("refuses a schedule not created by the hedger account", () => {
    for (const creatorId of ["0.0.4", null]) {
      const r = verify({ creatorId });
      expect(r.ok).toBe(false);
      expect(r.problems.join()).toMatch(/creator/);
    }
  });
  it("refuses a taker that is not the hedger's EVM address, even with a matching DECISION", () => {
    const evil = "0x" + "ee".repeat(20);
    const p = approveLargeParams(evil, UNITS, 31n);
    const r = verify({ body: call({ params: p }), decision: decision({}, { notional: 60_000, taker: evil }) });
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/hedger EVM/);
  });
  it("hedgerId / hedgerEvm are compared case-insensitively for the address and exactly for the id", () => {
    expect(verify({ hedgerEvm: getAddress(TAKER) }).ok).toBe(true);
  });
  it("a decisionSeq of 0 in the call is refused", () => {
    // build params by hand: approveLargeParams itself refuses seq 0
    const p = new ContractFunctionParameters().addAddress(TAKER).addUint256(Number(UNITS)).addUint64(0);
    expect(verify({ body: call({ params: p }), decision: decision({}, undefined, 0n) }).problems.join()).toMatch(/decisionSeq/);
  });
});

describe("verifyLargeApproval (direct call, approve-direct)", () => {
  it("checks the DECISION against the call the human typed; no schedule state needed", () => {
    const c = { taker: TAKER, maxNotional: UNITS, decisionSeq: 31n };
    const v = (o: Partial<Parameters<typeof verifyLargeApproval>[0]>) => verifyLargeApproval({ call: c, hedgerId: HEDGER_ID, hedgerEvm: TAKER, swapAddress: SWAP, decision: decision(), nowS: NOW, ...o });
    expect(v({}).ok).toBe(true);
    expect(v({ call: { ...c, maxNotional: UNITS + 1n } }).ok).toBe(false);
    expect(v({ call: { ...c, taker: SWAP } }).ok).toBe(false);
    expect(v({ decision: { ...decision(), payer: "0.0.4" } as TopicEntry }).ok).toBe(false); // MM-posted DECISION
    expect(v({ call: { ...c, taker: "0x" + "ee".repeat(20) }, decision: decision({}, { notional: 60_000, taker: "0x" + "ee".repeat(20) }) }).ok).toBe(false);
  });
});

describe("confirmGate", () => {
  const ok = { ok: true, problems: [], call: null };
  const bad = { ok: false, problems: ["x"], call: null };
  it("--yes never overrides a failed check, and the human is not even asked", async () => {
    let asked = 0;
    const ask = async () => { asked++; return true; };
    expect(await confirmGate(bad, { yes: true, ask })).toBe(false);
    expect(await confirmGate(bad, { yes: false, ask })).toBe(false);
    expect(asked).toBe(0);
  });
  it("passing checks: --yes proceeds, otherwise the human's answer decides", async () => {
    expect(await confirmGate(ok, { yes: true, ask: async () => false })).toBe(true);
    expect(await confirmGate(ok, { yes: false, ask: async () => false })).toBe(false);
    expect(await confirmGate(ok, { yes: false, ask: async () => true })).toBe(true);
  });
  it("only y / yes (any case) counts as consent", () => {
    for (const a of ["y", "Y", "yes", " YES "]) expect(isYes(a)).toBe(true);
    for (const a of ["", "n", "no", "sure", "yy"]) expect(isYes(a)).toBe(false);
  });
});

describe("hedgerIdentityFromEnv (approver CLIs, outside the frozen config schema)", () => {
  it("returns both values when valid", () => {
    expect(hedgerIdentityFromEnv({ HEDGER_ID: "0.0.9", HEDGER_EVM_ADDRESS: TAKER })).toEqual({ hedgerId: "0.0.9", hedgerEvm: TAKER });
  });
  it("throws (fail closed) when either is missing or malformed", () => {
    for (const env of [{}, { HEDGER_ID: "0.0.9" }, { HEDGER_EVM_ADDRESS: TAKER }, { HEDGER_ID: "9", HEDGER_EVM_ADDRESS: TAKER }, { HEDGER_ID: "0.0.9", HEDGER_EVM_ADDRESS: "0x12" }, { HEDGER_ID: " ", HEDGER_EVM_ADDRESS: TAKER }]) {
      expect(() => hedgerIdentityFromEnv(env)).toThrow();
    }
  });
});
