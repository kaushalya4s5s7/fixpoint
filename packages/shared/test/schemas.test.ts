import { describe, expect, it } from "vitest";
import { DecisionMsgSchema, HcsMessageSchema, MmPerceptionSchema, NewsMsgSchema, RateMsgSchema } from "../src/schemas";
import { canonicalJson, sha256Hex } from "../src/hash";

const env = { v: 1 as const, ts: 1765000000000, nonce: "a1b2c3d4" };

describe("HCS schemas v1", () => {
  it("accepts a RATE message and rejects an unknown status", () => {
    const m = { ...env, kind: "RATE", agent: "benchmark", period: 5883333, aprBenchmark: 0.11, status: "OK",
      venues: [{ id: "binance", apr: 0.11, intervalH: 8, ageS: 3, outlier: false, stale: false }] };
    expect(RateMsgSchema.parse(m).status).toBe("OK");
    expect(() => RateMsgSchema.parse({ ...m, status: "MAYBE" })).toThrow();
  });
  it("allows a null benchmark only for non-OK statuses", () => {
    const m = { ...env, kind: "RATE", agent: "benchmark", period: 1, aprBenchmark: null, status: "DEGRADED", venues: [] };
    expect(RateMsgSchema.safeParse(m).success).toBe(true);
    expect(RateMsgSchema.safeParse({ ...m, status: "OK" }).success).toBe(false);
  });
  it("discriminates the union by kind", () => {
    const d = { ...env, kind: "DECISION", agent: "market-maker", decision: "QUOTE", inputsHash: "0x" + "ab".repeat(32),
      quant: { theo: 0.1 }, llm: null, policy: { ok: true, checks: [{ name: "inventory", ok: true }] }, action: { quotes: 2 } };
    expect(HcsMessageSchema.parse(d).kind).toBe("DECISION");
    expect(DecisionMsgSchema.safeParse({ ...d, agent: "benchmark" }).success).toBe(false);
  });
  it("parses the three NEWS types", () => {
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "HEADLINE", headline: "x", source: "demo" }).type).toBe("HEADLINE");
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "INJECT", venue: "binance", apr: -3, ttlS: 600, source: "demo" }).type).toBe("INJECT");
    expect(NewsMsgSchema.parse({ ...env, kind: "NEWS", agent: "dashboard", type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900, source: "demo" }).type).toBe("CONTROL");
  });
  it("accepts any numbers from the LLM; clamping happens in quant, not here", () => {
    expect(MmPerceptionSchema.parse({ regime: "calm", spreadMultiplier: 0.1, sizeMultiplier: 9, pause: false, reason: "r" }).spreadMultiplier).toBe(0.1);
  });
  it("hashes canonically (key order independent)", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe('{"a":[2,{"c":0,"d":1}],"b":1}');
    expect(sha256Hex({ b: 1, a: 2 })).toBe(sha256Hex({ a: 2, b: 1 }));
    expect(sha256Hex({ a: 1 })).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
