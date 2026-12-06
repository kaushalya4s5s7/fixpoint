import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { askStructured } from "../src/llm";
import { MmPerceptionSchema } from "../src/schemas";

const fake = (impl: () => Promise<unknown>) => ({ messages: { parse: impl } }) as unknown as Anthropic;
const good = { regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "ok" };

describe("askStructured", () => {
  const base = { model: "claude-sonnet-5-5", system: "s", user: "u", schema: MmPerceptionSchema, timeoutMs: 100 };
  it("returns the parsed value", async () => {
    const r = await askStructured({ ...base, client: fake(async () => ({ stop_reason: "end_turn", parsed_output: good })) });
    expect(r).toEqual({ ok: true, value: good });
  });
  it("maps refusal, schema failure and thrown errors to ok:false", async () => {
    expect((await askStructured({ ...base, client: fake(async () => ({ stop_reason: "refusal", parsed_output: null })) })).ok).toBe(false);
    expect((await askStructured({ ...base, client: fake(async () => ({ stop_reason: "end_turn", parsed_output: { regime: "?" } })) })).ok).toBe(false);
    const r = await askStructured({ ...base, client: fake(async () => { throw new Error("timeout"); }) });
    expect(r).toEqual({ ok: false, error: "Error: timeout" });
  });
});
