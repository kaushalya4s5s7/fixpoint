import { describe, expect, it } from "vitest";
import { fundingSwapInterface } from "@fixpoint/shared";
import { formatReport, parseVerifyArgs, runVerify, type VerifyOpts } from "../src/verify-cli";

const ENV = {
  FUNDING_SWAP_ADDRESS: "0x" + "12".repeat(20), TOPIC_RATE: "0.0.1", TOPIC_QUOTES: "0.0.2", TOPIC_DECISIONS: "0.0.3",
  BENCHMARK_ID: "0.0.11", MM_ID: "0.0.12", HEDGER_ID: "0.0.13", HEDGER_EVM_ADDRESS: "0x" + "bb".repeat(20),
  MM_KEY: "secret-must-not-matter",
};

describe("parseVerifyArgs", () => {
  it("falls back to env for every flag, with the public mirror by default", () => {
    const { opts, problems } = parseVerifyArgs([], ENV);
    expect(problems).toEqual([]);
    expect(opts).toMatchObject({
      mirror: "https://testnet.mirrornode.hedera.com", contract: ENV.FUNDING_SWAP_ADDRESS,
      topics: { rate: "0.0.1", quotes: "0.0.2", decisions: "0.0.3" }, payers: { benchmark: "0.0.11", mm: "0.0.12", hedger: "0.0.13" },
      hedger: ENV.HEDGER_EVM_ADDRESS, json: false,
    });
  });
  it("flags win over env; --topic aliases --decisions; trailing slash on the mirror is dropped", () => {
    const { opts } = parseVerifyArgs(["--topic", "0.0.9", "--mm-id", "0.0.99", "--mirror", "https://m.example/", "--json"], ENV);
    expect(opts!.topics.decisions).toBe("0.0.9");
    expect(opts!.payers.mm).toBe("0.0.99");
    expect(opts!.mirror).toBe("https://m.example");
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
});

// A fake mirror node serving the same JSON shapes as the real one, two pages for the RATE topic.
const MIRROR = "https://mirror.test";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64");
const rate = (period: number, apr: number) => ({ v: 1, ts: 0, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: apr, status: "OK", venues: [] });
function fakeMirror(ratePayer: string): typeof fetch {
  const ratePost = fundingSwapInterface.encodeEventLog("RatePosted", [6n, 110_000_000_000_000_000n, 2n, false]);
  const pages: Record<string, object> = {
    [`/api/v1/contracts/${ENV.FUNDING_SWAP_ADDRESS}/results/logs?order=asc&limit=100`]:
      { logs: [{ timestamp: "200.5", topics: ratePost.topics, data: ratePost.data, transaction_hash: "0x" + "ab".repeat(32) }], links: { next: null } },
    "/api/v1/topics/0.0.1/messages?order=asc&limit=100":
      { messages: [{ sequence_number: 1, consensus_timestamp: "100.0", payer_account_id: ratePayer, message: b64(rate(5, 0.1)) }], links: { next: "/api/v1/topics/0.0.1/messages?order=asc&limit=100&sequencenumber=gt:1" } },
    "/api/v1/topics/0.0.1/messages?order=asc&limit=100&sequencenumber=gt:1":
      { messages: [{ sequence_number: 2, consensus_timestamp: "200.0", payer_account_id: ratePayer, message: b64(rate(6, 0.11)) }], links: { next: null } },
    "/api/v1/topics/0.0.2/messages?order=asc&limit=100": { messages: [], links: { next: null } },
    "/api/v1/topics/0.0.3/messages?order=asc&limit=100": { messages: [], links: { next: null } },
  };
  return (async (url: string | URL) => {
    const body = pages[String(url).slice(MIRROR.length)];
    return body ? new Response(JSON.stringify(body)) : new Response("not found", { status: 404 });
  }) as typeof fetch;
}

describe("runVerify + formatReport", () => {
  const opts = (): VerifyOpts => ({ ...parseVerifyArgs(["--mirror", MIRROR], ENV).opts! });
  it("PASS end to end through the mirror shapes, following paging", async () => {
    const r = await runVerify(opts(), fakeMirror("0.0.11"));
    expect(r.ok).toBe(true);
    expect(r.rows).toHaveLength(1);
    const text = formatReport(opts(), r);
    expect(text).toMatch(/PASS {2}RatePosted +200\.5 {2}← RATE #2 +0\.50s before/);
    expect(text).toMatch(/PASS: 1\/1 agent transactions/);
  });
  it("FAIL when the RATE was paid by another account", async () => {
    const r = await runVerify(opts(), fakeMirror("0.0.12"));
    expect(r.ok).toBe(false);
    expect(formatReport(opts(), r)).toMatch(/FAIL {2}RatePosted.*paid by 0\.0\.12, not the benchmark account 0\.0\.11/);
  });
  it("prints the nothing-to-verify FAIL, owner pauses and unlinked counts", () => {
    const text = formatReport(opts(), {
      ok: false, skipped: 0, unlinked: { Settled: 3 },
      rows: [{ event: "PausedSet", ts: "1.0", txHash: "0x", hcs: "unverified (owner)", status: "unverified", ok: true, leadNs: null, notes: ["owner pause"] }],
    });
    expect(text).toMatch(/---- {2}PausedSet/);
    expect(text).toMatch(/not decision-linked \(counted, not checked\): Settled 3/);
    expect(text).toMatch(/FAIL: 0\/0 .*1 owner pause\(s\) unverified.* — nothing to verify/);
  });
});
