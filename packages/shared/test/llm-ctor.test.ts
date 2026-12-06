import { afterEach, describe, expect, it, vi } from "vitest";
import { askStructured } from "../src/llm";
import { MmPerceptionSchema } from "../src/schemas";

// Review M8 (carried over to Gemini): with no injected fetch, askStructured uses the global fetch and still never throws.
describe("askStructured without an injected fetch", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses globalThis.fetch and maps its failure to ok:false", async () => {
    const spy = vi.fn(async () => { throw new TypeError("fetch failed"); });
    vi.stubGlobal("fetch", spy);
    const r = await askStructured({ model: "gemini-3.5-flash-lite", system: "s", user: "u", schema: MmPerceptionSchema, timeoutMs: 100, apiKey: "k" });
    expect(spy).toHaveBeenCalledOnce();
    expect(r).toEqual({ ok: false, error: "TypeError: fetch failed" });
  });
});
