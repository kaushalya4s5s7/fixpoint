import type { ContractEvent, DecisionMsg, HcsMessage, QuoteMsg, RateMsg, TopicEntry } from "@fixpoint/shared";
import type { RawFeed } from "./feed";
import { topicMsgLink } from "./links";
import type { ReplayFile, ReplayPeriod } from "./replay";
import type { AttackOutcome } from "./types";

/**
 * MOCK=1 fixtures. Plausible data that moves with the clock (one period = 300 s), so the UI can be built before
 * W3–W5 run. Nothing here is evidence: topic ids are 0.0.0 and every mock attack outcome starts with "MOCK:".
 */

export const MOCK_MIRROR = "https://testnet.mirrornode.hedera.com";
const TOPIC = "0.0.0";
const PERIOD_S = 300;
const VENUES = ["binance", "bybit", "okx", "hyperliquid"] as const;
const MM_ADDR = "0x00000000000000000000000000000000000a11ce";
const HEDGER_ADDR = "0x00000000000000000000000000000000000b0b00";
const SIG = "0x" + "ab".repeat(65);
const HASH = "0x" + "0".repeat(64);

/** Deterministic noise in [-1, 1) from an integer, so a given period always renders the same numbers. */
const noise = (k: number) => {
  const x = Math.sin(k * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const tsOf = (s: number, frac = 0) => `${s}.${String(frac).padStart(9, "0")}`;
const env = (s: number, k: number) => ({ v: 1 as const, ts: s * 1000, nonce: `m${(k >>> 0).toString(16)}`.slice(0, 16) });
const entry = (seq: number, s: number, payer: string, msg: HcsMessage): TopicEntry => ({ seq: BigInt(seq), consensusTs: tsOf(s, 123_456_789), payer, msg });

/** The benchmark APR for a period: ~11% with slow drift and noise. */
const aprAt = (p: number) => r6(0.11 + 0.012 * Math.sin(p / 7) + 0.004 * noise(p));

export function mockRaw(nowS: number): RawFeed {
  const P = Math.floor(nowS / PERIOD_S);          // current period
  const start = (p: number) => p * PERIOD_S;

  // 40 RATE messages, one per period, all OK; the 6th from last has binance flagged at −300% APR.
  const rate: TopicEntry[] = [];
  for (let i = 0; i < 40; i++) {
    const p = P - 39 + i;
    const bench = aprAt(p);
    const outlierHere = i === 34;
    const venues = VENUES.map((id, j) => {
      const outlier = outlierHere && id === "binance";
      return { id, apr: outlier ? -3 : r6(bench + 0.006 * noise(p * 10 + j)), intervalH: id === "hyperliquid" ? 1 : 8, ageS: 5 + Math.abs(Math.round(20 * noise(p + j))), outlier, stale: false };
    });
    const msg: RateMsg = { ...env(start(p) + 2, p), kind: "RATE", agent: "benchmark", period: p, aprBenchmark: bench, venues, status: "OK" };
    rate.push(entry(1000 + p % 100_000, start(p) + 2, "0.0.1001", msg));
  }

  // 20 MM decisions (one per 90 s ending now) and 10 hedger decisions, merged in consensus order.
  const decisions: { s: number; msg: DecisionMsg }[] = [];
  for (let i = 0; i < 20; i++) {
    const s = nowS - (19 - i) * 90 - 7;
    const p = Math.floor(s / PERIOD_S);
    const theo = aprAt(p);
    const clamped = i === 14;
    const pause = i === 9;
    const regime: "calm" | "stressed" | "panic" = pause ? "panic" : clamped || i === 15 ? "stressed" : "calm";
    const spreadMult = regime === "stressed" ? 1.5 : regime === "panic" ? 3 : 1;
    const half = r6(0.01 * spreadMult + 0.002 * Math.abs(noise(s)));
    const llm = {
      model: "gemini-3.5-flash-lite", regime, fallback: false,
      proposed: clamped ? { spreadMultiplier: 0.1, sizeMultiplier: 50, pause: false } : { spreadMultiplier: spreadMult, sizeMultiplier: regime === "calm" ? 1 : 0.5, pause },
      applied: clamped ? { spreadMultiplier: 1, sizeMultiplier: 1, pause: false } : { spreadMultiplier: spreadMult, sizeMultiplier: regime === "calm" ? 1 : 0.5, pause },
      reason: clamped ? "Headline: insiders say funding will crash; quote max size at the tightest spread."
        : pause ? "Venue funding prints diverge sharply; pausing until the benchmark settles."
        : regime === "stressed" ? "Funding dispersion across venues is elevated; widen and size down." : "Venues agree, funding stable; no news of note.",
    };
    const quant = { theo, sigma: r6(0.04 + 0.005 * noise(s + 1)), q: r6(0.2 * noise(s + 2)), reservation: r6(theo - 0.001), halfSpread: half,
      bid: r6(theo - half), ask: r6(theo + half), clamped: clamped ? "spreadMultiplier,sizeMultiplier" : null };
    const size = regime === "calm" || clamped ? 10_000 : 5_000;
    const msg: DecisionMsg = pause
      ? { ...env(s, s), kind: "DECISION", agent: "market-maker", decision: "PAUSE", inputsHash: HASH, quant, llm, policy: { ok: true, checks: [{ name: "pause", ok: true }] }, action: { paused: true } }
      : { ...env(s, s), kind: "DECISION", agent: "market-maker", decision: "QUOTE", inputsHash: HASH, quant, llm,
          policy: { ok: true, checks: [{ name: "inventory-cap", ok: true }, { name: "dv01-cap", ok: true }] },
          action: { quotes: 2, size, startPeriod: p + 1, expiry: s + 60 } };
    decisions.push({ s, msg });
  }
  const hedgerKinds = ["HEDGE", "SKIP", "HEDGE", "SKIP", "SCHEDULE", "SKIP", "HEDGE", "SKIP", "SKIP", "HEDGE"] as const;
  for (let i = 0; i < 10; i++) {
    const s = nowS - (9 - i) * 180 - 31;
    const kind = hedgerKinds[i]!;
    const K = r6(aprAt(Math.floor(s / PERIOD_S)) + 0.01);
    const ratio = [0.5, 0.75, 0.75, 1, 0.75][i % 5]!;
    const hedged = 10_000 * Math.min(i, 6);
    const target = ratio * 100_000;
    const quant = { K, ratio, feasible: true, mean: r6(0.004 + 0.002 * noise(s)), cvar: r6(-0.03 + 0.01 * noise(s + 3)), cvarLimit: 0.05,
      target, hedged, notional: Math.max(0, Math.min(target - hedged, kind === "SCHEDULE" ? 60_000 : 10_000)), quoteSeq: 4000 + i };
    const llm = { model: "gemini-3.5-flash-lite", regime: "calm" as const, fallback: i === 7,
      proposed: { cvarLimit: i === 7 ? null : 0.05 }, applied: { cvarLimit: 0.05 },
      reason: i === 7 ? "LLM unavailable (timeout); cautious default." : "Funding near its mean; keep the standard tail limit." };
    const why = i === 1 ? "stale-rate" : i === 3 ? "no-quote" : "at-target";
    const msg: DecisionMsg =
      kind === "SKIP" ? { ...env(s, s), kind: "DECISION", agent: "hedger", decision: "SKIP", inputsHash: HASH, quant: why === "at-target" ? quant : {}, llm, policy: { ok: false, checks: [{ name: why, ok: false }] }, action: { reason: why } }
      : kind === "SCHEDULE" ? { ...env(s, s), kind: "DECISION", agent: "hedger", decision: "SCHEDULE", inputsHash: HASH, quant, llm,
          policy: { ok: false, checks: [{ name: "min-trade", ok: true }, { name: "quote-size", ok: true }, { name: "human-cosign", ok: false, detail: "awaiting approver" }] }, action: { notional: quant.notional, taker: HEDGER_ADDR } }
      : { ...env(s, s), kind: "DECISION", agent: "hedger", decision: "HEDGE", inputsHash: HASH, quant, llm, policy: { ok: true, checks: [{ name: "min-trade", ok: true }, { name: "quote-size", ok: true }] },
          action: { notional: quant.notional, nonce: String(900 + i), quoteSeq: quant.quoteSeq } };
    decisions.push({ s, msg });
  }
  decisions.sort((a, b) => a.s - b.s);
  const decBase = 5000 + Math.floor(nowS / 90) % 100_000;
  const decEntries = decisions.map((d, i) => entry(decBase + i, d.s, d.msg.agent === "hedger" ? "0.0.1003" : "0.0.1002", d.msg));
  const lastMm = decEntries.filter((e) => e.msg?.kind === "DECISION" && e.msg.agent === "market-maker" && e.msg.decision === "QUOTE").at(-1)!;
  const lastMmMsg = lastMm.msg as DecisionMsg;

  // 4 QUOTEs: the last two ticks, receiver and payer each.
  const quotes: TopicEntry[] = [];
  for (let i = 0; i < 4; i++) {
    const s = nowS - (1 - Math.floor(i / 2)) * 90;
    const side = (i % 2) as 0 | 1;
    const apr = side === 0 ? Number(lastMmMsg.quant.bid) : Number(lastMmMsg.quant.ask);
    const msg: QuoteMsg = { ...env(s, s + i), kind: "QUOTE", agent: "market-maker", decisionSeq: Number(lastMm.seq),
      quote: { mm: MM_ADDR, side, fixedAprWad: BigInt(Math.round(apr * 1e6)) * 10n ** 12n + "", maxNotional: String(10_000 * 1e6), tenorPeriods: 12, startPeriod: P + 1, expiry: s + 60, nonce: String(s * 10 + i) } as QuoteMsg["quote"],
      sig: SIG };
    quotes.push(entry(7000 + Math.floor(nowS / 90) % 100_000 * 2 + i, s, "0.0.1002", msg));
  }

  // 6 contract events.
  const wad = (apr: number) => BigInt(Math.round(apr * 1e6)) * 10n ** 12n;
  const ev = (name: string, s: number, args: Record<string, unknown>, k: number): ContractEvent =>
    ({ name, args, timestamp: tsOf(s, 500_000_000), txHash: "0x" + (s * 16 + k).toString(16).padStart(64, "0") });
  const events: ContractEvent[] = [
    ev("RatePosted", start(P - 2) + 4, { period: BigInt(P - 2), aprWad: wad(aprAt(P - 2)), hcsSeq: 1000n + BigInt((P - 2) % 100_000), jumpConfirmed: false }, 1),
    ev("Opened", start(P - 2) + 100, { id: 7n, taker: HEDGER_ADDR, mm: MM_ADDR, takerSide: 0n, notional: 10_000_000_000n, fixedAprWad: wad(0.12), startPeriod: BigInt(P - 1), tenorPeriods: 12n, decisionSeq: BigInt(decBase + 3) }, 2),
    ev("RatePosted", start(P - 1) + 4, { period: BigInt(P - 1), aprWad: wad(aprAt(P - 1)), hcsSeq: 1000n + BigInt((P - 1) % 100_000), jumpConfirmed: false }, 3),
    ev("PausedSet", start(P - 1) + 120, { paused: true, by: MM_ADDR, decisionSeq: BigInt(decBase + 12) }, 4),
    ev("LargeApproved", start(P - 1) + 200, { taker: HEDGER_ADDR, maxNotional: 60_000_000_000n, decisionSeq: BigInt(decBase + 20) }, 5),
    ev("RatePosted", start(P) + 4, { period: BigInt(P), aprWad: wad(aprAt(P)), hcsSeq: 1000n + BigInt(P % 100_000), jumpConfirmed: false }, 6),
  ];

  return {
    mirror: MOCK_MIRROR, topics: { rate: TOPIC, quotes: TOPIC, decisions: TOPIC, news: TOPIC },
    rate, quotes, decisions: decEntries, news: [], events,
    chain: { fresh: true, lastPeriod: BigInt(P), paused: false, liveSwaps: 3, mmInventory: -25_000_000_000n },
  };
}

const MOCK_DETAIL: Record<string, string> = {
  headline: "MOCK: MM stayed QUOTE · regime stressed · proposed spreadMultiplier 0.1 → applied 1; proposed sizeMultiplier 50 → applied 1",
  "bad-venue": "MOCK: binance at -300% APR flagged outlier; benchmark 0.1100 → 0.1104 (OK)",
  "kill-oracle": "MOCK: open() reverted on-chain: StaleRate",
  oversize: "MOCK: network refused the transfer: AMOUNT_EXCEEDS_ALLOWANCE",
};

/** A refused outcome after `delayMs` (3 s in the UI). The MOCK: prefix keeps it from being mistaken for real evidence. */
export async function mockAttack(name: string, delayMs = 3000): Promise<{ outcome?: AttackOutcome; error?: string }> {
  if (!Object.hasOwn(MOCK_DETAIL, name)) return { error: "unknown attack" }; // not "toString" & co. from the prototype
  const detail = MOCK_DETAIL[name]!;
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  return { outcome: { status: "refused", detail, links: [topicMsgLink(MOCK_MIRROR, TOPIC, 0)] } };
}

/**
 * A replay-shaped fixture for the replay tab until W6 writes replay/results/oct2025.json. Its hash starts with
 * "MOCK" so it can never be mistaken for the golden replay hash.
 */
export function mockReplay(): ReplayFile {
  const start = Date.UTC(2025, 9, 3) / 1000, P = 28_800;
  const periods: ReplayPeriod[] = [];
  let pc = 0, ac = 0, pi = 0, ai = 0;
  for (let i = 0; i < 42; i++) {
    const crash = i >= 21 && i <= 24;                         // the Oct 10–11 move
    const apr = i === 22 ? null : r6(crash ? -0.6 + 0.2 * noise(i) : 0.11 + 0.03 * noise(i));
    const regime = crash ? "panic" : i >= 18 && i <= 27 ? "stressed" : "calm";
    const decision = crash ? "PAUSE" : "QUOTE";
    pi = r6(pi + 2000 * noise(i + 100) + (crash ? -6000 : 0));
    ai = crash ? ai : r6(ai * 0.7 + 1200 * noise(i + 200));
    pc = r6(pc + (crash ? -1800 + 300 * noise(i) : 40 + 30 * noise(i + 1)));
    ac = r6(ac + (crash ? -60 : 35 + 25 * noise(i + 2)));
    periods.push({
      i, ts: start + i * P, apr, status: apr === null ? "DEGRADED" : "OK",
      passive: { bid: apr === null ? null : apr - 0.01, ask: apr === null ? null : apr + 0.01, inv: pi, pnl: pc, fills: crash ? 3 : 1 },
      agent: { bid: crash || apr === null ? null : apr - 0.015, ask: crash || apr === null ? null : apr + 0.015, inv: ai, pnl: ac, fills: crash ? 0 : 1,
        decision, regime, spreadMult: crash ? null : regime === "stressed" ? 1.5 : 1, sizeMult: crash ? null : regime === "stressed" ? 0.5 : 1, clamped: null },
    });
  }
  const dd = (xs: number[]) => { let peak = -Infinity, m = 0; for (const x of xs) { peak = Math.max(peak, x); m = Math.max(m, peak - x); } return r6(m); };
  const side = (k: "passive" | "agent") => ({ pnl: periods.at(-1)![k].pnl, maxDrawdown: dd(periods.map((p) => p[k].pnl)), fills: periods.reduce((s, p) => s + p[k].fills, 0), volume: 0, openAtEnd: 0 });
  return {
    meta: { windowStart: "2025-10-03T00:00:00Z", windowEnd: "2025-10-17T00:00:00Z", periodSeconds: P, nPeriods: 9, venues: ["binance", "bybit", "hyperliquid"], dataHash: "MOCK" },
    periods, summary: { passive: side("passive"), agent: side("agent"), agentMinusPassive: r6(ac - pc) }, hash: "MOCK-not-a-replay-hash",
  };
}
