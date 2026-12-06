import { fundingSwapInterface, loadConfig, readContractEvents, readTopic, type TopicEntry } from "@fixpoint/shared";
import { verifyEvents, type VerifyInput, type VerifyResult } from "./verify-core";

/** Everything `pnpm verify` needs. All of it is public: contract address, topic ids, account ids. No keys. */
export interface VerifyOpts {
  mirror: string;
  contract: string;
  topics: { rate: string; quotes: string; decisions: string };
  payers: { benchmark: string; mm: string; hedger: string };
  /** Optional overrides; each must equal the EVM address the mirror node reports for the matching account id. */
  hedger?: string;
  mm?: string;
  json: boolean;
}
/** The agents' EVM addresses, derived from their account ids on the mirror node. */
export interface Identity { hedger: string; mm: string; benchmark: string }

/**
 * Exit codes: 0 PASS · 1 FAIL · 2 usage (bad/missing/repeated flag, an account id that is not the contract's mm()/benchmark(),
 * or an --hedger/--mm override that does not match the account) · 3 mirror read failed · 4 verify error (a bug in the verifier, not a verdict).
 */
export const EXIT = { pass: 0, fail: 1, usage: 2, mirror: 3, verifyError: 4 } as const;

export const USAGE =
  "usage: pnpm verify --contract 0x… --rate 0.0.R --quotes 0.0.Q --decisions 0.0.D " +
  "--benchmark-id 0.0.B --mm-id 0.0.M --hedger-id 0.0.H [--hedger 0x…] [--mm 0x…] [--mirror URL] [--json] [--no-env]\n" +
  "  --topic is an alias for --decisions. The hedger and MM EVM addresses are read from the mirror node for --hedger-id\n" +
  "  and --mm-id; --hedger / --mm are optional overrides that must match. Missing flags fall back to the environment and\n" +
  "  .env.local unless --no-env. Exit: 0 PASS, 1 FAIL, 2 usage, 3 mirror read failed, 4 verify error.";

const ID = /^0\.0\.\d+$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;

/** Flags win over env. Returns the problems instead of throwing so the CLI can print them all with the usage line. */
export function parseVerifyArgs(argv: readonly string[], env: Record<string, string | undefined>): { opts: VerifyOpts | null; problems: string[] } {
  const problems: string[] = [];
  const flag = (k: string) => {
    const i = argv.indexOf(`--${k}`);
    if (i < 0) return undefined;
    if (argv.indexOf(`--${k}`, i + 1) >= 0) { problems.push(`--${k} given twice`); return ""; }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) { problems.push(`--${k} needs a value`); return ""; }
    return v;
  };
  const pick = (keys: string[], envKey: string) => { for (const k of keys) { const v = flag(k); if (v !== undefined) return v || undefined; } return env[envKey]?.trim() || undefined; };
  const need = (name: string, v: string | undefined, re: RegExp) => {
    if (!v) { if (!problems.some((p) => p.startsWith(`--${name} `))) problems.push(`missing --${name}`); }
    else if (!re.test(v)) problems.push(`--${name} ${v} is malformed`);
    return v ?? "";
  };
  const optional = (name: string, v: string | undefined) => { if (v !== undefined && !EVM.test(v)) problems.push(`--${name} ${v} is malformed`); return v; };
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
  const hedger = optional("hedger", pick(["hedger"], "HEDGER_EVM_ADDRESS"));
  const mm = optional("mm", pick(["mm"], "MM_EVM_ADDRESS"));
  let mirror = "";
  try { mirror = loadConfig("verify", { MIRROR_URL: pick(["mirror"], "MIRROR_URL") }).MIRROR_URL; }
  catch (e) { problems.push(String(e instanceof Error ? e.message : e)); }
  if (problems.length) return { opts: null, problems };
  return { opts: { mirror, contract, topics, payers, hedger, mm, json: argv.includes("--json") }, problems };
}

/** A mirror read failed (network, 4xx/5xx, unexpected body): exit 3. */
export class MirrorError extends Error {}
/** An account id does not match the contract's stored role, or an --hedger/--mm override disagrees with the account: exit 2. */
export class IdentityMismatch extends Error {}

async function mirrorRead<T>(what: string, p: () => Promise<T>): Promise<T> {
  try { return await p(); } catch (e) { throw e instanceof MirrorError ? e : new MirrorError(`${what}: ${String(e)}`); }
}

async function evmOf(mirror: string, id: string, fetchFn: typeof fetch): Promise<string> {
  return mirrorRead(`account ${id}`, async () => {
    const res = await fetchFn(`${mirror}/api/v1/accounts/${id}`);
    if (!res.ok) throw new Error(`mirror ${res.status}`);
    const evm = ((await res.json()) as { evm_address?: unknown }).evm_address;
    if (typeof evm !== "string" || !EVM.test(evm)) throw new Error(`no evm_address for ${id}`);
    return evm.toLowerCase();
  });
}

/** A no-key view call through the mirror node (`POST /api/v1/contracts/call`), for an address-returning getter. */
async function contractAddress(mirror: string, contract: string, fn: "mm" | "benchmark", fetchFn: typeof fetch): Promise<string> {
  return mirrorRead(`contract ${fn}()`, async () => {
    const res = await fetchFn(`${mirror}/api/v1/contracts/call`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: fundingSwapInterface.encodeFunctionData(fn, []), to: contract, block: "latest" }),
    });
    if (!res.ok) throw new Error(`mirror ${res.status}`);
    const out = ((await res.json()) as { result?: unknown }).result;
    if (typeof out !== "string") throw new Error(`no result for ${fn}()`);
    return String(fundingSwapInterface.decodeFunctionResult(fn, out)[0]).toLowerCase();
  });
}

/**
 * The agents' EVM addresses come from the mirror node, never from a free-form flag: FundingSwap.open accepts any
 * msg.sender citing any decisionSeq, so the taker filter must be bound to the hedger account (review I1), and
 * PausedSet.by / Opened.mm / QUOTE.mm to the MM account (I2). The MM and benchmark ids are then bound to the contract:
 * their EVM addresses must equal what FundingSwap stores in mm() and benchmark(), so a judge cannot be handed the wrong
 * ids. The hedger has no on-chain role, so its id cannot be checked this way (verifyEvents warns instead).
 */
export async function resolveIdentity(o: VerifyOpts, fetchFn: typeof fetch = fetch): Promise<Identity> {
  const [hedger, mm, benchmark, onMm, onBench] = await Promise.all([
    evmOf(o.mirror, o.payers.hedger, fetchFn), evmOf(o.mirror, o.payers.mm, fetchFn), evmOf(o.mirror, o.payers.benchmark, fetchFn),
    contractAddress(o.mirror, o.contract, "mm", fetchFn), contractAddress(o.mirror, o.contract, "benchmark", fetchFn),
  ]);
  if (mm !== onMm) throw new IdentityMismatch(`--mm-id ${o.payers.mm} is ${mm}, but the contract's mm() is ${onMm}`);
  if (benchmark !== onBench) throw new IdentityMismatch(`--benchmark-id ${o.payers.benchmark} is ${benchmark}, but the contract's benchmark() is ${onBench}`);
  if (o.hedger && o.hedger.toLowerCase() !== hedger) throw new IdentityMismatch(`--hedger ${o.hedger} is not the EVM address of ${o.payers.hedger} (${hedger})`);
  if (o.mm && o.mm.toLowerCase() !== mm) throw new IdentityMismatch(`--mm ${o.mm} is not the EVM address of ${o.payers.mm} (${mm})`);
  return { hedger, mm, benchmark };
}

export type Fetched = Pick<VerifyInput, "events" | "rates" | "decisions" | "quotes">;

/**
 * Contract events first, topics second, never in parallel (review I3). An agent writes its HCS message before its tx, so
 * every message an event we have seen links to already exists when the topics are read. Reading in parallel could
 * see a fresh event whose topic page was fetched a moment earlier, and FAIL an honest tx as "missing".
 */
export async function fetchInputs(o: VerifyOpts, fetchFn: typeof fetch = fetch): Promise<Fetched> {
  const asMap = (es: TopicEntry[]) => new Map(es.map((e) => [e.seq, e]));
  const all = { limit: Number.MAX_SAFE_INTEGER, fetchFn };
  const events = await mirrorRead("contract logs", () => readContractEvents(o.mirror, o.contract, { fetchFn }));
  const [decisions, rates, quotes] = await mirrorRead("topics", () => Promise.all([
    readTopic(o.mirror, o.topics.decisions, all),
    readTopic(o.mirror, o.topics.rate, all),
    readTopic(o.mirror, o.topics.quotes, all),
  ]));
  return { events, decisions: asMap(decisions), rates: asMap(rates), quotes: asMap(quotes) };
}

/** All three phases. The CLI runs them one by one to map failures to exit codes. */
export async function runVerify(o: VerifyOpts, fetchFn: typeof fetch = fetch): Promise<{ ids: Identity; result: VerifyResult }> {
  const ids = await resolveIdentity(o, fetchFn);
  const data = await fetchInputs(o, fetchFn);
  return { ids, result: verifyEvents({ ...data, payers: o.payers, hedger: ids.hedger, mm: ids.mm }) };
}

export function formatJson(r: VerifyResult): string {
  return JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1);
}

export function formatReport(o: VerifyOpts, ids: Identity, r: VerifyResult): string {
  const out = [
    `mirror   ${o.mirror}`,
    `contract ${o.contract}`,
    `topics   RATE ${o.topics.rate} · QUOTES ${o.topics.quotes} · DECISIONS ${o.topics.decisions}`,
    `payers   benchmark ${o.payers.benchmark} · market-maker ${o.payers.mm} · hedger ${o.payers.hedger}`,
    `evm      benchmark ${ids.benchmark} · market-maker ${ids.mm} (both = contract roles) · hedger (the only taker checked) ${ids.hedger}`,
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
    r.skipped ? `${r.skipped} open(s) by other takers: not ours, not checked` : "",
  ].filter(Boolean);
  const counted = Object.entries(r.unlinked).map(([k, v]) => `${k} ${v}`).join(", ");
  out.push("");
  if (counted) out.push(`not decision-linked (counted, not checked): ${counted}`);
  for (const w of r.warnings) out.push(`WARNING: ${w}`);
  out.push(`${r.ok ? "PASS" : "FAIL"}: ${pass}/${n} agent transactions are preceded by a matching HCS message from the right account` +
    `${extras.length ? ` (${extras.join("; ")})` : ""}${pass === 0 && fail === 0 ? " — nothing to verify" : ""}`);
  return out.join("\n");
}
