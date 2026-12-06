import { describe, expect, it, vi } from "vitest";

// Review M8: a client constructor that throws (e.g. no credentials) must still yield ok:false, never a throw.
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error { status = 0 }
  class Anthropic { static APIError = APIError; constructor() { throw new Error("no credentials"); } }
  return { default: Anthropic };
});

describe("askStructured without an injected client", () => {
  it("returns ok:false when the Anthropic constructor throws", async () => {
    const { askStructured } = await import("../src/llm");
    const { MmPerceptionSchema } = await import("../src/schemas");
    const r = await askStructured({ model: "claude-sonnet-5-5", system: "s", user: "u", schema: MmPerceptionSchema, timeoutMs: 100 });
    expect(r).toEqual({ ok: false, error: "Error: no credentials" });
  });
});
