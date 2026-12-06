import { loadConfig, readContractEvents, readTopic, type TopicEntry } from "@fixpoint/shared";
import { verifyEvents, type VerifyResult } from "./verify-core";

/** Everything `pnpm verify` needs. All of it is public: contract address, topic ids, account ids. No keys. */
export interface VerifyOpts {
  mirror: string;
  contract: string;
  topics: { rate: string; quotes: string; decisions: string };
  payers: { benchmark: string; mm: string; hedger: string };
  hedger?: string;
  json: boolean;
}

export const USAGE =
  "usage: pnpm verify --contract 0x… --rate 0.0.R --quotes 0.0.Q --decisions 0.0.D " +
  "--benchmark-id 0.0.B --mm-id 0.0.M --hedger-id 0.0.H [--hedger 0x…] [--mirror URL] [--json] [--no-env]\n" +
  "  (--topic is an alias for --decisions; missing flags fall back to the environment / .env.local unless --no-env)";

const ID = /^0\.0\.\d+$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;

/** Flags win over env. Returns the problems instead of throwing so the CLI can print them all with the usage line. */
export function parseVerifyArgs(argv: readonly string[], env: Record<string, string | undefined>): { opts: VerifyOpts | null; problems: string[] } {
  const flag = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
  const pick = (keys: string[], envKey: string) => { for (const k of keys) { const v = flag(k); if (v !== undefined) return v; } return env[envKey]?.trim() || undefined; };
  const problems: string[] = [];
  const need = (name: string, v: string | undefined, re: RegExp) => {
    if (!v) problems.push(`missing --${name}`);
    else if (!re.test(v)) problems.push(`--${name} ${v} is malformed`);
    return v ?? "";
  };
  const contract = need("contract", pick(["contract"], "FUNDING_SWAP_ADDRESS"), EVM);
  const topics = {
    rate: need("rate", pick(["rate"], "TOPIC_RATE"), ID),
    quotes: need("quotes", pick(["quotes"], "TOPIC_QUOTES"), ID),
    decisions: need("decisions", pick(["decisions", "topic"], "TOPIC_DECISIONS"), ID),
  };
  const payers = {
    benchmark: need("benchmark-id", pick(["benchmark-id"], "BENCHMARK_ID"), ID),
    mm: need("mm-id", pick(["mm-id"], "MM_ID"), ID),
    hedger: need("hedger-id", pick(["hedger-id"], "HEDGER_ID"), ID),
  };
  const hedger = pick(["hedger"], "HEDGER_EVM_ADDRESS");
  if (hedger !== undefined && !EVM.test(hedger)) problems.push(`--hedger ${hedger} is malformed`);
  let mirror = "";
  try { mirror = loadConfig("verify", { MIRROR_URL: pick(["mirror"], "MIRROR_URL") }).MIRROR_URL; }
  catch (e) { problems.push(String(e instanceof Error ? e.message : e)); }
  if (problems.length) return { opts: null, problems };
  return { opts: { mirror, contract, topics, payers, hedger, json: argv.includes("--json") }, problems };
}

/** Fetch everything from the public mirror node and run the pure check. */
export async function runVerify(o: VerifyOpts, fetchFn: typeof fetch = fetch): Promise<VerifyResult> {
  const asMap = (es: TopicEntry[]) => new Map(es.map((e) => [e.seq, e]));
  const all = { limit: Number.MAX_SAFE_INTEGER, fetchFn };
  const [events, decisions, rates, quotes] = await Promise.all([
    readContractEvents(o.mirror, o.contract, { fetchFn }),
    readTopic(o.mirror, o.topics.decisions, all),
    readTopic(o.mirror, o.topics.rate, all),
    readTopic(o.mirror, o.topics.quotes, all),
  ]);
  return verifyEvents({ events, decisions: asMap(decisions), rates: asMap(rates), quotes: asMap(quotes), payers: o.payers, hedger: o.hedger });
}

export function formatJson(r: VerifyResult): string {
  return JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1);
}

export function formatReport(o: VerifyOpts, r: VerifyResult): string {
  const out = [
    `mirror   ${o.mirror}`,
    `contract ${o.contract}`,
    `topics   RATE ${o.topics.rate} · QUOTES ${o.topics.quotes} · DECISIONS ${o.topics.decisions}`,
    `payers   benchmark ${o.payers.benchmark} · market-maker ${o.payers.mm} · hedger ${o.payers.hedger}${o.hedger ? ` (taker ${o.hedger})` : ""}`,
    "",
  ];
  for (const row of r.rows) {
    const tag = row.status === "pass" ? "PASS" : row.status === "fail" ? "FAIL" : "----";
    const lead = row.leadNs === null ? "" : `${(Number(row.leadNs) / 1e9).toFixed(2)}s before`;
    const notes = row.notes.length ? `  ${row.status === "fail" ? "✗" : "·"} ${row.notes.join("; ")}` : "";
    out.push(`${tag}  ${row.event.padEnd(13)} ${row.ts}  ← ${row.hcs.padEnd(18)} ${lead}${notes}`);
  }
  const pass = r.rows.filter((x) => x.status === "pass").length;
  const fail = r.rows.filter((x) => x.status === "fail").length;
  const unv = r.rows.filter((x) => x.status === "unverified").length;
  const n = pass + fail;
  const extras = [
    unv ? `${unv} owner pause(s) unverified (owner, no decision link)` : "",
    r.skipped ? `${r.skipped} open(s) by other takers skipped` : "",
  ].filter(Boolean);
  const counted = Object.entries(r.unlinked).map(([k, v]) => `${k} ${v}`).join(", ");
  out.push("");
  if (counted) out.push(`not decision-linked (counted, not checked): ${counted}`);
  out.push(`${r.ok ? "PASS" : "FAIL"}: ${pass}/${n} agent transactions are preceded by a matching HCS message from the right account` +
    `${extras.length ? ` (${extras.join("; ")})` : ""}${pass === 0 && fail === 0 ? " — nothing to verify" : ""}`);
  return out.join("\n");
}
