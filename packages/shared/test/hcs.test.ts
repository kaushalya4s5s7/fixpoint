import { describe, expect, it, vi } from "vitest";
import { decodeMessage, encodeMessage, fitDecision, MessageTooLarge, readTopic } from "../src/hcs";
import type { DecisionMsg } from "../src/schemas";

const dec: DecisionMsg = { v: 1, ts: 1, nonce: "n", kind: "DECISION", agent: "market-maker", decision: "QUOTE",
  inputsHash: "0x" + "0".repeat(64), quant: { theo: 0.1 }, llm: { model: "m", regime: "calm", fallback: false, proposed: {}, applied: {}, reason: "x".repeat(240) },
  policy: { ok: true, checks: [] }, action: {} };

describe("hcs codec", () => {
  it("encodes, validates and decodes", () => {
    const b64 = Buffer.from(encodeMessage(dec)).toString("base64");
    expect(decodeMessage(b64)).toEqual(dec);
    expect(decodeMessage(Buffer.from("not json").toString("base64"))).toBeNull();
  });
  it("refuses messages over 1024 bytes and trims decisions to fit", () => {
    const big = { ...dec, quant: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, 0.123456789])) };
    expect(() => encodeMessage(big)).toThrow(MessageTooLarge);
    const fat = { ...dec, quant: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 0.123456789])) };
    const fitted = fitDecision(fat);
    expect(encodeMessage(fitted).length).toBeLessThanOrEqual(1024);
    expect(fitted.llm!.reason.length).toBeLessThan(240);
  });
});

describe("fitDecision sanitizing (review M1)", () => {
  it("truncates check names and details, caps checks at 8, and nulls non-finite quant/action/proposed numbers", () => {
    const messy: DecisionMsg = { ...dec, llm: { ...dec.llm!, reason: "short", proposed: { spreadMultiplier: Number.NaN, pause: false } },
      quant: { theo: Number.POSITIVE_INFINITY, bid: 0.1, tag: "x" }, action: { size: Number.NaN, side: 0 },
      policy: { ok: false, checks: Array.from({ length: 12 }, (_, i) => ({ name: `check-${i}-${"n".repeat(40)}`, ok: i % 2 === 0, detail: "d".repeat(200) })) } };
    const fitted = fitDecision(messy);
    expect(fitted.policy.checks).toHaveLength(8);
    expect(fitted.policy.checks[0]!.name).toHaveLength(24);
    // 8 full-length details do not fit in 1024 bytes alongside the rest, so the size pass drops them here.
    const few = fitDecision({ ...dec, llm: null, policy: { ok: true, checks: [{ name: "n".repeat(30), ok: true, detail: "d".repeat(200) }] } });
    expect(few.policy.checks[0]).toEqual({ name: "n".repeat(24), ok: true, detail: "d".repeat(80) });
    expect(fitted.quant).toEqual({ theo: null, bid: 0.1, tag: "x" });
    expect(fitted.action).toEqual({ size: null, side: 0 });
    expect(fitted.llm!.proposed).toEqual({ spreadMultiplier: null, pause: false });
    expect(() => encodeMessage(fitted)).not.toThrow();
  });
  it("keeps a failing check when capping, so policy.ok=false is still explained", () => {
    const checks = [...Array.from({ length: 9 }, (_, i) => ({ name: `ok${i}`, ok: true })), { name: "caps", ok: false }];
    const fitted = fitDecision({ ...dec, policy: { ok: false, checks } });
    expect(fitted.policy.checks).toHaveLength(8);
    expect(fitted.policy.checks.some((c) => c.name === "caps" && !c.ok)).toBe(true);
  });
});

describe("readTopic", () => {
  it("follows pagination and parses entries in sequence order", async () => {
    const msg = (seq: number) => ({ sequence_number: seq, consensus_timestamp: `17650000${seq}.000000001`, payer_account_id: "0.0.5",
      message: Buffer.from(encodeMessage({ ...dec, nonce: `n${seq}` })).toString("base64") });
    const fetchFn = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [msg(1), msg(2)], links: { next: "/api/v1/topics/0.0.1/messages?page=2" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [msg(3)], links: { next: null } }) });
    const out = await readTopic("https://m", "0.0.1", { fetchFn: fetchFn as unknown as typeof fetch });
    expect(out.map((e) => e.seq)).toEqual([1n, 2n, 3n]);
    expect(out[2]!.msg?.kind).toBe("DECISION");
    expect(fetchFn.mock.calls[1]![0]).toBe("https://m/api/v1/topics/0.0.1/messages?page=2");
  });
});
