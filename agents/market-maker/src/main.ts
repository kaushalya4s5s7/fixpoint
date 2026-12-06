import { pathToFileURL } from "node:url";
import {
  fitDecision, fusdToUnits, GAS, hederaClient, loadConfig, loadEnvFiles, makeNonce, quoteToWire, signQuote, submitMessage, wadToApr, type Quote,
} from "@fixpoint/shared";
import type { MmPerceptionRaw } from "@fixpoint/quant";
import { decideMm, type MmDecision, type MmState } from "./decide";
import { assertIsMm, ensureMargin, loadSeed, makeChain, makeGatherer } from "./io";
import { buildPerceptionInput, perceive, type PerceptionFacts } from "./perceive";

export interface TickDeps {
  gather: () => Promise<{ state: MmState; facts: PerceptionFacts }>;
  perceive: (facts: PerceptionFacts) => Promise<{ raw: MmPerceptionRaw | null; error: string | null }>;
  decide: (s: MmState, raw: MmPerceptionRaw | null) => MmDecision;
  /** Must envelope + fitDecision + submit; resolves with the HCS sequence number. Any throw (incl. fitDecision) = no action. */
  submitDecision: (d: MmDecision["decision"]) => Promise<bigint>;
  publishQuote: (q: Quote, decisionSeq: bigint) => Promise<bigint>;
  setPaused: (paused: boolean, decisionSeq: bigint) => Promise<string>;
  log: (event: string, data?: Record<string, unknown>) => void;
}

/** One MM tick. Rule 2: DECISION on HCS first; QUOTEs and the pause tx only after, carrying its sequence number. */
export async function tick(d: TickDeps): Promise<void> {
  const { state, facts } = await d.gather();
  let p: { raw: MmPerceptionRaw | null; error: string | null };
  try { p = await d.perceive(facts); } catch (e) { p = { raw: null, error: String(e) }; } // rule 3: broken LLM → cautious default
  if (p.error) d.log("llm_fallback", { error: p.error });
  const dec = d.decide(state, p.raw);
  let seq: bigint;
  try {
    seq = await d.submitDecision(dec.decision);
    if (!(seq > 0n)) throw new Error(`no usable HCS sequence number (${seq})`);
  } catch (e) {
    d.log("hcs_failed_no_action", { error: String(e), decision: dec.decision.decision });
    return;
  }
  d.log("decision", { seq, decision: dec.decision.decision, quant: dec.decision.quant, clamps: dec.decision.quant.clamped, action: dec.decision.action });
  for (const q of dec.quotes) {
    try { d.log("quote", { seq: await d.publishQuote(q, seq), side: q.side, apr: wadToApr(q.fixedAprWad), decisionSeq: seq }); }
    catch (e) { d.log("quote_publish_failed", { error: String(e), side: q.side, decisionSeq: seq }); }
  }
  if (dec.pauseAction) {
    const pause = dec.pauseAction === "pause";
    try { d.log("paused_tx", { tx: await d.setPaused(pause, seq), pause, decisionSeq: seq }); }
    catch (e) { d.log("pause_tx_failed", { error: String(e), pause, decisionSeq: seq }); }
  }
}

const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), agent: "market-maker", event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

async function main() {
  loadEnvFiles();
  const cfg = loadConfig("mm");
  const client = hederaClient(cfg.MM_ID, cfg.MM_KEY);
  const chain = makeChain(cfg);
  const seed = loadSeed(cfg);
  log("start", { seedPoints: seed.length, model: cfg.LLM_MODEL, mm: chain.wallet.address });
  await assertIsMm(chain); // M4: a wrong MM_KEY would sign quotes the contract rejects (WrongMm); exit via main().catch → fatal
  try {
    const m = await ensureMargin(chain, cfg.FUNDING_SWAP_ADDRESS, fusdToUnits(200_000));
    log(m.need > m.deposited ? "margin_short" : "margin_ok", m);
  } catch (e) {
    log("margin_error", { error: String(e) }); // M3: quoting can go on; the contract checks margin on every open
  }
  const gather = makeGatherer(cfg, chain, seed);
  let counter = 0n;

  const deps: TickDeps = {
    gather: async () => {
      const nowS = Math.floor(Date.now() / 1000);
      const g = await gather(nowS);
      counter += 10n;
      return { state: { ...g.state, nonceBase: BigInt(nowS) * 1_000_000n + counter }, facts: g.facts };
    },
    perceive: (facts) => perceive(buildPerceptionInput(facts), { apiKey: cfg.GEMINI_API_KEY, model: cfg.LLM_MODEL, timeoutMs: cfg.LLM_TIMEOUT_MS }),
    decide: decideMm,
    submitDecision: async (body) => (await submitMessage(client, cfg.TOPIC_DECISIONS, fitDecision({ v: 1, ts: Date.now(), nonce: makeNonce(), ...body }))).seq,
    publishQuote: async (q, seq) => {
      const sig = await signQuote(chain.wallet, chain.domain, q);
      return (await submitMessage(client, cfg.TOPIC_QUOTES, { v: 1, ts: Date.now(), nonce: makeNonce(), kind: "QUOTE", agent: "market-maker", decisionSeq: Number(seq), quote: quoteToWire(q), sig })).seq;
    },
    setPaused: async (paused, seq) => {
      const tx = await chain.swap.setPaused!(paused, seq, { gasLimit: GAS.small });
      await tx.wait();
      return tx.hash as string;
    },
    log,
  };
  for (;;) {
    try { await tick(deps); } catch (e) { log("tick_error", { error: String(e) }); }
    await new Promise((r) => setTimeout(r, cfg.MM_TICK_SECONDS * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { log("fatal", { error: String(e) }); process.exit(1); });
