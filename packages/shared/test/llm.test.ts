import { describe, expect, it } from "vitest";
import { askStructured } from "../src/llm";
import { MmPerceptionSchema } from "../src/schemas";

const KEY = "test-key-SECRET-123";
const good = { regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "ok" };

/** A Gemini generateContent response body carrying `text` in the first candidate (parts may also carry a thoughtSignature). */
const body = (text: string, finishReason = "STOP") => ({ candidates: [{ content: { role: "model", parts: [{ text, thoughtSignature: "sig" }] }, finishReason }] });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

type Call = { url: string; init: RequestInit };
function fakeFetch(respond: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    return respond(c);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const base = { model: "gemini-3.5-flash-lite", system: "SYS PROMPT", user: "USER TEXT", schema: MmPerceptionSchema, timeoutMs: 1000, apiKey: KEY };

describe("askStructured (Gemini)", () => {
  it("returns the parsed value for schema-valid JSON with finishReason STOP", async () => {
    const { fetchImpl } = fakeFetch(() => json(body(JSON.stringify(good))));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: true, value: good });
  });

  it("sends system prompt, user text, JSON mime type and schema; the key only in the x-goog-api-key header", async () => {
    const { fetchImpl, calls } = fakeFetch(() => json(body(JSON.stringify(good))));
    await askStructured({ ...base, fetchImpl });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    expect(url).not.toContain(KEY);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe(KEY);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const req = JSON.parse(String(init.body));
    expect(req.systemInstruction.parts[0].text).toBe("SYS PROMPT");
    expect(req.contents).toEqual([{ role: "user", parts: [{ text: "USER TEXT" }] }]);
    expect(req.generationConfig.responseMimeType).toBe("application/json");
    expect(req.generationConfig.responseJsonSchema.required).toContain("spreadMultiplier");
    expect(req.generationConfig.responseJsonSchema.$schema).toBeUndefined();
    expect(String(init.body)).not.toContain(KEY);
  });

  it.each(["SAFETY", "MAX_TOKENS", "RECITATION"])("finishReason %s → ok:false", async (fr) => {
    const { fetchImpl } = fakeFetch(() => json(body(JSON.stringify(good), fr)));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: `finishReason ${fr}` });
  });

  it("a blocked prompt (promptFeedback.blockReason, no candidates) → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => json({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "blocked PROHIBITED_CONTENT" });
  });

  it("no candidates at all → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => json({}));
    expect((await askStructured({ ...base, fetchImpl })).ok).toBe(false);
  });

  it.each([429, 500, 403])("HTTP %i → ok:false with api <status>, never echoing the body", async (status) => {
    const { fetchImpl } = fakeFetch(() => json({ error: { message: `bad key ${KEY}` } }, status));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: `api ${status}` });
  });

  it("non-JSON text → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => json(body("sure! regime is calm")));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "unparsable json" });
  });

  it("a non-JSON HTTP 200 body → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("<html>gateway</html>", { status: 200 }));
    expect((await askStructured({ ...base, fetchImpl })).ok).toBe(false);
  });

  it("schema mismatch → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => json(body(JSON.stringify({ regime: "yolo" }))));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "schema mismatch" });
  });

  it("fetch throwing → ok:false, and the error string never contains the key", async () => {
    const { fetchImpl } = fakeFetch(() => { throw new Error(`network down ${KEY}`); });
    const r = await askStructured({ ...base, fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatch(/network down/);
      expect(r.error).not.toContain(KEY);
    }
  });

  it("times out via AbortSignal → ok:false", async () => {
    const { fetchImpl } = fakeFetch(({ init }) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    expect(await askStructured({ ...base, timeoutMs: 20, fetchImpl })).toEqual({ ok: false, error: "timeout" });
  });

  it("a null JSON body → ok:false unparsable response", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("null", { status: 200 }));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "unparsable response" });
  });

  it("a candidate with no content → ok:false empty content", async () => {
    const { fetchImpl } = fakeFetch(() => json({ candidates: [{ finishReason: "STOP" }] }));
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "empty content" });
  });

  it("non-code finishReason / blockReason values never reach the error string", async () => {
    const a = fakeFetch(() => json(body("{}", `leak ${KEY} body text`)));
    expect(await askStructured({ ...base, fetchImpl: a.fetchImpl })).toEqual({ ok: false, error: "finishReason other" });
    const b = fakeFetch(() => json({ promptFeedback: { blockReason: "some body text" } }));
    expect(await askStructured({ ...base, fetchImpl: b.fetchImpl })).toEqual({ ok: false, error: "blocked other" });
  });

  it("a key with invalid header chars → ok:false, the error is redacted", async () => {
    const badKey = "bad\nkey-SECRET-999";
    // Validate headers the way real fetch does; Node's TypeError echoes the header value.
    const { fetchImpl } = fakeFetch(({ init }) => { new Headers(init.headers); return json(body(JSON.stringify(good))); });
    const r = await askStructured({ ...base, apiKey: badKey, fetchImpl });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("[redacted]");
      expect(r.error).not.toContain(badKey);
      expect(r.error).not.toContain("SECRET-999");
    }
  });

  it("a thrown prototype-less value (String() throws) → ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => { throw Object.create(null); });
    expect(await askStructured({ ...base, fetchImpl })).toEqual({ ok: false, error: "unknown error" });
  });

  it("long error strings are capped at 200 chars", async () => {
    const { fetchImpl } = fakeFetch(() => { throw new Error("x".repeat(1000)); });
    const r = await askStructured({ ...base, fetchImpl });
    expect(!r.ok && r.error.length).toBe(200);
  });

  it("no API key → ok:false without calling fetch", async () => {
    const { fetchImpl, calls } = fakeFetch(() => json(body(JSON.stringify(good))));
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      expect(await askStructured({ ...base, apiKey: undefined, fetchImpl })).toEqual({ ok: false, error: "no GEMINI_API_KEY" });
      expect(await askStructured({ ...base, apiKey: "  ", fetchImpl })).toEqual({ ok: false, error: "no GEMINI_API_KEY" });
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
    expect(calls).toHaveLength(0);
  });

  it("defaults the key to process.env.GEMINI_API_KEY", async () => {
    const { fetchImpl, calls } = fakeFetch(() => json(body(JSON.stringify(good))));
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "env-key";
    try {
      expect((await askStructured({ ...base, apiKey: undefined, fetchImpl })).ok).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prev;
    }
    expect(new Headers(calls[0]!.init.headers).get("x-goog-api-key")).toBe("env-key");
  });
});
