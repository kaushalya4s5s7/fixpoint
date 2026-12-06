import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "@fixpoint/shared";
import { fetchInputs, formatReport, MirrorError, IdentityMismatch, parseVerifyArgs, resolveIdentity, runVerify, type VerifyOpts } from "../src/verify-cli";

const HEDGER_EVM = "0x" + "bb".repeat(20);
const MM_EVM = "0x" + "aa".repeat(20);
const BENCH_EVM = "0x" + "dd".repeat(20);
const ENV = {
  FUNDING_SWAP_ADDRESS: "0x" + "12".repeat(20), TOPIC_RATE: "0.0.1", TOPIC_QUOTES: "0.0.2", TOPIC_DECISIONS: "0.0.3",
  BENCHMARK_ID: "0.0.11", MM_ID: "0.0.12", HEDGER_ID: "0.0.13",
  MM_KEY: "secret-must-not-matter",
};

describe("parseVerifyArgs", () => {
  it("falls back to env for every flag, with the public mirror by default; EVM overrides are optional", () => {
    const { opts, problems } = parseVerifyArgs([], ENV);
    expect(problems).toEqual([]);
    expect(opts).toMatchObject({
      mirror: "https://testnet.mirrornode.hedera.com", contract: ENV.FUNDING_SWAP_ADDRESS,
      topics: { rate: "0.0.1", quotes: "0.0.2", decisions: "0.0.3" }, payers: { benchmark: "0.0.11", mm: "0.0.12", hedger: "0.0.13" },
      hedger: undefined, mm: undefined, json: false,
    });
  });
  it("flags win over env; --topic aliases --decisions; trailing slash on the mirror is dropped", () => {
    const { opts } = parseVerifyArgs(["--topic", "0.0.9", "--mm-id", "0.0.99", "--mirror", "https://m.example/", "--json"], { ...ENV, HEDGER_EVM_ADDRESS: HEDGER_EVM });
    expect(opts!.topics.decisions).toBe("0.0.9");
    expect(opts!.payers.mm).toBe("0.0.99");
    expect(opts!.mirror).toBe("https://m.example");
    expect(opts!.hedger).toBe(HEDGER_EVM);
    expect(opts!.json).toBe(true);
  });
  it("reports every missing or malformed value (the payer ids are required: no identity check, no verify)", () => {
    const { opts, problems } = parseVerifyArgs(["--contract", "0x12", "--hedger", "nope"], {});
    expect(opts).toBeNull();
    expect(problems).toEqual(expect.arrayContaining([
      "--contract 0x12 is malformed", "missing --rate", "missing --quotes", "missing --decisions",
      "missing --benchmark-id", "missing --mm-id", "missing --hedger-id", "--hedger nope is malformed",
    ]));
  });
  it("rejects a flag whose value is another flag or absent (M7)", () => {
    const { opts, problems } = parseVerifyArgs(["--hedger-id", "--json", "--rate"], ENV);
    expect(opts).toBeNull();
    expect([...problems].sort()).toEqual(["--hedger-id needs a value", "--rate needs a value"]);
  });
  it("rejects a repeated flag", () => {
    const { opts, problems } = parseVerifyArgs(["--hedger-id", "0.0.1", "--hedger-id", "0.0.2"], ENV);
    expect(opts).toBeNull();
    expect(problems).toEqual(["--hedger-id given twice"]);
  });
});

// A fake mirror node serving the same JSON shapes as the real one, two pages for the RATE topic.
const MIRROR = "https://mirror.test";
const OTHER = "0x" + "cc".repeat(20);
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64");
const rate = (period: number, apr: number) => ({ v: 1, ts: 0, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: apr, status: "OK", venues: [] });
const log = (name: string, args: unknown[], ts: string) => {
  const l = fundingSwapInterface.encodeEventLog(name, args);
  return { timestamp: ts, topics: l.topics, data: l.data, transaction_hash: "0x" + "ab".repeat(32) };
};
function fakeMirror(ratePayer: string, o: { extraLogs?: object[]; status?: Record<string, number>; calls?: string[]; onChain?: { mm?: string; benchmark?: string } } = {}): typeof fetch {
  const pages: Record<string, object> = {
    "/api/v1/accounts/0.0.13": { account: "0.0.13", evm_address: HEDGER_EVM },
    "/api/v1/accounts/0.0.12": { account: "0.0.12", evm_address: MM_EVM },
    "/api/v1/accounts/0.0.11": { account: "0.0.11", evm_address: BENCH_EVM },
    [`/api/v1/contracts/${ENV.FUNDING_SWAP_ADDRESS}/results/logs?order=asc&limit=100`]:
      { logs: [log("RatePosted", [6n, 110_000_000_000_000_000n, 2n, false], "200.5"), ...(o.extraLogs ?? [])], links: { next: null } },
    "/api/v1/topics/0.0.1/messages?order=asc&limit=100":
      { messages: [{ sequence_number: 1, consensus_timestamp: "100.0", payer_account_id: ratePayer, message: b64(rate(5, 0.1)) }], links: { next: "/api/v1/topics/0.0.1/messages?order=asc&limit=100&sequencenumber=gt:1" } },
    "/api/v1/topics/0.0.1/messages?order=asc&limit=100&sequencenumber=gt:1":
      { messages: [{ sequence_number: 2, consensus_timestamp: "200.0", payer_account_id: ratePayer, message: b64(rate(6, 0.11)) }], links: { next: null } },
    "/api/v1/topics/0.0.2/messages?order=asc&limit=100": { messages: [], links: { next: null } },
    "/api/v1/topics/0.0.3/messages?order=asc&limit=100": { messages: [], links: { next: null } },
  };
  const roles = { mm: o.onChain?.mm ?? MM_EVM, benchmark: o.onChain?.benchmark ?? BENCH_EVM };
  return (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).slice(MIRROR.length);
    o.calls?.push(path);
    const forced = Object.entries(o.status ?? {}).find(([k]) => path.startsWith(k));
    if (forced) return new Response("err", { status: forced[1] });
    if (path === "/api/v1/contracts/call") {
      const { data, to } = JSON.parse(String(init?.body)) as { data: string; to: string };
      expect(init?.method).toBe("POST");
      expect(to).toBe(ENV.FUNDING_SWAP_ADDRESS);
      const fn = data === "0xe90eaa51" ? "mm" : data === "0x8903c5a2" ? "benchmark" : null;
      if (!fn) return new Response("bad selector", { status: 400 });
      return new Response(JSON.stringify({ result: fundingSwapInterface.encodeFunctionResult(fn, [roles[fn]]) }));
    }
    const body = pages[path];
    return body ? new Response(JSON.stringify(body)) : new Response("not found", { status: 404 });
  }) as typeof fetch;
}

describe("runVerify + formatReport", () => {
  const opts = (extra: string[] = []): VerifyOpts => parseVerifyArgs(["--mirror", MIRROR, ...extra], ENV).opts!;
  it("PASS end to end through the mirror shapes, following paging; EVM addresses come from the account ids", async () => {
    const { ids, result } = await runVerify(opts(), fakeMirror("0.0.11"));
    expect(ids).toEqual({ hedger: HEDGER_EVM, mm: MM_EVM, benchmark: BENCH_EVM });
    expect(result.ok).toBe(true);
    expect(result.rows).toHaveLength(1);
    const text = formatReport(opts(), ids, result);
    expect(text).toMatch(/PASS {2}RatePosted +200\.5 {2}← RATE #2 +0\.50s before/);
    expect(text).toMatch(/PASS: 1\/1 agent transactions/);
  });
  it("FAIL when the RATE was paid by another account", async () => {
    const { ids, result } = await runVerify(opts(), fakeMirror("0.0.12"));
    expect(result.ok).toBe(false);
    expect(formatReport(opts(), ids, result)).toMatch(/FAIL {2}RatePosted.*paid by 0\.0\.12, not the benchmark account 0\.0\.11/);
  });
  it("an open by another taker, with no --hedger flag, is not ours: never PASS, never FAIL (I1)", async () => {
    const opened = log("Opened", [1n, OTHER, MM_EVM, 0, 10_000_000_000n, 1n, 7n, 12n, 5n], "300.0");
    const { ids, result } = await runVerify(opts(), fakeMirror("0.0.11", { extraLogs: [opened] }));
    expect(result.skipped).toBe(1);
    expect(result.rows.map((r) => r.event)).toEqual(["RatePosted"]);
    const text = formatReport(opts(), ids, result);
    expect(text).toMatch(/PASS: 1\/1 .*1 open\(s\) by other takers: not ours/);
    expect(text).toMatch(/WARNING: 1 open\(s\) skipped as not ours and no hedger open was checked/);
  });
  it("an --hedger or --mm override that is not the account's address is refused (I1)", async () => {
    await expect(resolveIdentity(opts(["--hedger", OTHER]), fakeMirror("0.0.11"))).rejects.toBeInstanceOf(IdentityMismatch);
    await expect(resolveIdentity(opts(["--mm", OTHER]), fakeMirror("0.0.11"))).rejects.toBeInstanceOf(IdentityMismatch);
    await expect(resolveIdentity(opts(["--hedger", HEDGER_EVM.toUpperCase().replace("0X", "0x")]), fakeMirror("0.0.11"))).resolves.toEqual({ hedger: HEDGER_EVM, mm: MM_EVM, benchmark: BENCH_EVM });
  });
  it("the MM and benchmark ids must be the contract's mm() and benchmark() (exit 2)", async () => {
    await expect(resolveIdentity(opts(), fakeMirror("0.0.11", { onChain: { mm: OTHER } }))).rejects.toThrow(/--mm-id 0\.0\.12 is 0xaa.*contract's mm\(\) is 0xcc/);
    await expect(resolveIdentity(opts(), fakeMirror("0.0.11", { onChain: { benchmark: OTHER } }))).rejects.toBeInstanceOf(IdentityMismatch);
    await expect(resolveIdentity(opts(), fakeMirror("0.0.11", { status: { "/api/v1/contracts/call": 400 } }))).rejects.toBeInstanceOf(MirrorError);
  });
  it("mirror 404/500 reject with MirrorError (exit 3), for accounts, logs and topics (M6)", async () => {
    await expect(runVerify(opts(), fakeMirror("0.0.11", { status: { "/api/v1/accounts/0.0.13": 404 } }))).rejects.toBeInstanceOf(MirrorError);
    await expect(runVerify(opts(), fakeMirror("0.0.11", { status: { "/api/v1/contracts/": 500 } }))).rejects.toBeInstanceOf(MirrorError);
    await expect(runVerify(opts(), fakeMirror("0.0.11", { status: { "/api/v1/topics/0.0.3/": 500 } }))).rejects.toThrow(/mirror 500/);
  });
  it("reads the contract logs before any topic (I3)", async () => {
    const calls: string[] = [];
    await fetchInputs(opts(), fakeMirror("0.0.11", { calls }));
    expect(calls[0]).toMatch(/\/results\/logs/);
    expect(calls.slice(1).every((c) => c.startsWith("/api/v1/topics/"))).toBe(true);
  });
  it("prints the nothing-to-verify FAIL, owner pauses and unlinked counts", () => {
    const text = formatReport(opts(), { hedger: HEDGER_EVM, mm: MM_EVM, benchmark: BENCH_EVM }, {
      ok: false, skipped: 0, unlinked: { Settled: 3 }, warnings: [],
      rows: [{ event: "PausedSet", ts: "1.0", txHash: "0x", hcs: "unverified (owner)", status: "unverified", ok: false, leadNs: null, notes: ["owner pause"] }],
    });
    expect(text).toMatch(/---- {2}PausedSet/);
    expect(text).toMatch(/not decision-linked \(counted, not checked\): Settled 3/);
    expect(text).toMatch(/FAIL: 0\/0 .*1 owner pause\(s\) unverified.* — nothing to verify/);
  });
});
