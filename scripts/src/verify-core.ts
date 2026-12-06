import { aprToWad, tsToNanos, type ContractEvent, type DecisionMsg, type QuoteMsg, type RateMsg, type TopicEntry } from "@fixpoint/shared";

/**
 * The pure half of `pnpm verify`: join each decision-linked FundingSwap event to the HCS message that justified it.
 *
 * Identity comes from consensus data, never from the message body:
 * - HCS: the DECISIONS submit key is a 1-of-2 KeyList (MM or hedger), so either key could post a message claiming the
 *   other agent. Every linked message must be paid by the account of the agent it claims to be (RATE: benchmark;
 *   MM DECISION and QUOTE: MM; hedger DECISION: hedger).
 * - Chain: `open` accepts any msg.sender citing any decisionSeq, and `setPaused` accepts the owner. So an Opened counts
 *   only if its taker is the hedger's EVM address, and a PausedSet only if `by` is the MM's EVM address. Anything else
 *   is not an agent transaction: counted, never PASS, never FAIL.
 */
export interface VerifyInput {
  events: ContractEvent[];
  rates: Map<bigint, TopicEntry>;
  decisions: Map<bigint, TopicEntry>;
  quotes: Map<bigint, TopicEntry>;
  /** Hedera account ids (0.0.N) that must have paid for each agent's messages. */
  payers: { benchmark: string; mm: string; hedger: string };
  /** EVM addresses of the hedger (the only taker whose opens are checked) and the MM (the contract's quoting MM). */
  hedger: string;
  mm: string;
}
export type RowStatus = "pass" | "fail" | "unverified";
export interface Row { event: string; ts: string; txHash: string; hcs: string; status: RowStatus; ok: boolean; leadNs: bigint | null; notes: string[] }
export interface VerifyResult {
  /** True only if no row fails and at least one row passes (an empty or owner-only contract cannot PASS). */
  ok: boolean;
  rows: Row[];
  /** Opened by a taker other than the hedger ("not ours"): counted, never PASS, never FAIL. */
  skipped: number;
  /** Events that carry no decision link (Deposited, Settled, Matured, Liquidated, NonceCancelled, CapsSet, …), counted. */
  unlinked: Record<string, number>;
  /** Not verdicts: things a judge should look at (e.g. the hedger id may be wrong). */
  warnings: string[];
}

const CHECKED = new Set(["RatePosted", "Opened", "PausedSet", "LargeApproved"]);
const big = (x: unknown) => BigInt(x as bigint | number | string);
const isWhole = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x);
const same = (x: unknown, y: string) => String(x).toLowerCase() === y.toLowerCase();

export function verifyEvents(inp: VerifyInput): VerifyResult {
  const rows: Row[] = [];
  const unlinked: Record<string, number> = {};
  // Each DECISION justifies one transaction. Exception (M5): the same approveLarge can land twice for one SCHEDULE
  // DECISION (the scheduled tx and the approve-direct fallback); identical taker and maxNotional are allowed, but only
  // if no checked Opened landed in between (else the second approval would re-arm an allowance the open consumed).
  const used = new Map<bigint, string>();
  let skipped = 0;
  let checkedOpens = 0;

  const payerOf = (agent: "benchmark" | "market-maker" | "hedger") =>
    agent === "benchmark" ? inp.payers.benchmark : agent === "market-maker" ? inp.payers.mm : inp.payers.hedger;

  for (const ev of inp.events) {
    if (!CHECKED.has(ev.name)) { unlinked[ev.name] = (unlinked[ev.name] ?? 0) + 1; continue; }
    const a = ev.args;
    if (ev.name === "Opened" && !same(a.taker, inp.hedger)) { skipped++; continue; }
    if (ev.name === "Opened") checkedOpens++;
    const push = (hcs: string, status: RowStatus, leadNs: bigint | null, notes: string[]) =>
      rows.push({ event: ev.name, ts: ev.timestamp, txHash: ev.txHash, hcs, status, ok: status === "pass", leadNs, notes });

    // setPaused by anyone but the MM is the owner (the contract allows only the two). Outside the verified set; its
    // decisionSeq (possibly 0, possibly any number) is not checked and does not consume a DECISION.
    if (ev.name === "PausedSet" && !same(a.by, inp.mm)) {
      push("unverified (owner)", "unverified", null, [`owner pause by ${String(a.by)}, no decision link checked`]);
      continue;
    }

    const notes: string[] = [];
    let lead: bigint | null = null;
    const before = (label: string, earlier: string, later: string) => {
      const d = tsToNanos(later) - tsToNanos(earlier);
      if (d <= 0n) notes.push(`${label} not before its tx`);
      return d;
    };
    const precedes = (label: string, earlier: string, later: string) => {
      if (tsToNanos(earlier) >= tsToNanos(later)) notes.push(label);
    };
    const paidBy = (label: string, e: TopicEntry, agent: "benchmark" | "market-maker" | "hedger") => {
      if (e.payer !== payerOf(agent)) notes.push(`${label} paid by ${e.payer}, not the ${agent} account ${payerOf(agent)}`);
    };
    let hcs: string;

    if (ev.name === "RatePosted") {
      const seq = big(a.hcsSeq);
      hcs = `RATE #${seq}`;
      const e = inp.rates.get(seq);
      const m = e?.msg as RateMsg | null | undefined;
      if (!e || m?.kind !== "RATE") notes.push(`${hcs} missing`);
      else {
        lead = before(hcs, e.consensusTs, ev.timestamp);
        paidBy(hcs, e, "benchmark");
        if (m.period !== Number(a.period)) notes.push(`period ${a.period} != RATE period ${m.period}`);
        if (m.aprBenchmark === null || aprToWad(m.aprBenchmark) !== big(a.aprWad)) notes.push("posted rate != RATE message");
        if (a.jumpConfirmed === true && m.status !== "JUMP_CONFIRMED") notes.push(`jump post but RATE status ${m.status}`);
        if (a.jumpConfirmed !== true && m.status !== "OK") notes.push(`RATE status ${m.status} does not allow a plain post`);
      }
    } else {
      const seq = big(a.decisionSeq);
      hcs = `DECISION #${seq}`;
      const want: ["market-maker" | "hedger", string] =
        ev.name === "Opened" ? ["hedger", "HEDGE"] : ev.name === "LargeApproved" ? ["hedger", "SCHEDULE"] : ["market-maker", a.paused ? "PAUSE" : "UNPAUSE"];
      const useKey = ev.name === "LargeApproved" ? `LargeApproved ${String(a.taker).toLowerCase()} ${big(a.maxNotional)} after ${checkedOpens} opens` : ev.name;
      if (seq === 0n) notes.push("decisionSeq 0");
      else if (used.has(seq) && !(ev.name === "LargeApproved" && used.get(seq) === useKey)) notes.push(`${hcs} already used by an earlier tx`);
      if (seq !== 0n && !used.has(seq)) used.set(seq, useKey);
      const e = inp.decisions.get(seq);
      const d = e?.msg as DecisionMsg | null | undefined;
      if (!e || d?.kind !== "DECISION") notes.push(`${hcs} missing`);
      else {
        lead = before(hcs, e.consensusTs, ev.timestamp);
        paidBy(hcs, e, want[0]);
        if (d.agent !== want[0] || d.decision !== want[1]) notes.push(`DECISION is ${d.agent} ${d.decision}, expected ${want.join(" ")}`);
        const units = ev.name === "Opened" ? big(a.notional) : ev.name === "LargeApproved" ? big(a.maxNotional) : null;
        if (units !== null && !isWhole(d.action.notional)) notes.push("DECISION lacks action.notional");
        else if (units !== null && BigInt(d.action.notional as number) * 1_000_000n !== units) notes.push("notional differs from DECISION");
        if (ev.name === "LargeApproved" || typeof d.action.taker === "string") {
          if (typeof d.action.taker !== "string") notes.push("DECISION lacks action.taker");
          else if (!same(a.taker, d.action.taker)) notes.push("taker differs from DECISION");
          if (ev.name === "LargeApproved" && typeof d.action.taker === "string" && !same(d.action.taker, inp.hedger))
            notes.push(`SCHEDULE taker ${d.action.taker} is not the hedger ${inp.hedger}`);
        }
        if (ev.name === "Opened") {
          if (!same(a.mm, inp.mm)) notes.push(`opened against mm ${String(a.mm)}, not the MM ${inp.mm}`);
          const qSeq = d.action.quoteSeq;
          if (!isWhole(qSeq)) notes.push("DECISION lacks action.quoteSeq");
          else {
            const qLabel = `QUOTE #${qSeq}`;
            const qe = inp.quotes.get(BigInt(qSeq));
            const q = qe?.msg as QuoteMsg | null | undefined;
            if (!qe || q?.kind !== "QUOTE") notes.push(`${qLabel} missing`);
            else {
              paidBy(qLabel, qe, "market-maker");
              if (!same(q.quote.mm, inp.mm)) notes.push(`${qLabel} names mm ${q.quote.mm}, not the MM ${inp.mm}`);
              if (q.quote.fixedAprWad !== big(a.fixedAprWad).toString()) notes.push(`rate differs from ${qLabel}`);
              if (q.quote.side !== Number(a.takerSide)) notes.push(`side differs from ${qLabel}`);
              if (!same(a.mm, q.quote.mm) || q.quote.startPeriod !== Number(a.startPeriod) || q.quote.tenorPeriods !== Number(a.tenorPeriods))
                notes.push(`terms differ from ${qLabel}`);
              if (typeof d.action.nonce !== "string") notes.push("DECISION lacks action.nonce");
              else if (d.action.nonce !== q.quote.nonce) notes.push(`nonce differs from ${qLabel}`);
              precedes(`${qLabel} not before ${hcs}`, qe.consensusTs, e.consensusTs);
              const mLabel = `DECISION #${q.decisionSeq}`;
              const me = inp.decisions.get(BigInt(q.decisionSeq));
              const md = me?.msg as DecisionMsg | null | undefined;
              if (!me || md?.kind !== "DECISION" || md.agent !== "market-maker" || md.decision !== "QUOTE") notes.push(`QUOTE's ${mLabel} is not an MM QUOTE`);
              else {
                paidBy(mLabel, me, "market-maker");
                precedes(`MM ${mLabel} not before ${qLabel}`, me.consensusTs, qe.consensusTs);
              }
            }
          }
        }
      }
    }
    push(hcs, notes.length === 0 ? "pass" : "fail", lead, notes);
  }
  const ok = rows.some((r) => r.status === "pass") && rows.every((r) => r.status !== "fail");
  // The hedger has no on-chain role, so --hedger-id cannot be checked against the contract. If every open was skipped
  // as "not ours", a wrong hedger id would look exactly like this: say so.
  const warnings = skipped > 0 && checkedOpens === 0
    ? [`${skipped} open(s) skipped as not ours and no hedger open was checked: is the hedger account (${inp.payers.hedger} → ${inp.hedger}) right?`]
    : [];
  return { ok, rows, skipped, unlinked, warnings };
}
