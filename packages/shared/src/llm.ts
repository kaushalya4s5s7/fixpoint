import { z } from "zod";

export type LlmResult<T> = { ok: true; value: T } | { ok: false; error: string };

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

/** zod 4 JSON Schema for Gemini's responseJsonSchema, without the `$schema` dialect marker. */
function responseSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/**
 * One structured-output call to Gemini (D20, amended). Never throws. Any failure (no key, timeout, HTTP error,
 * blocked prompt, non-STOP finish, unparsable JSON, schema mismatch) returns ok:false so the caller applies its
 * cautious default (rule 3). No retries. The key travels only in the x-goog-api-key header and is scrubbed from errors.
 */
export async function askStructured<S extends z.ZodType>(opts: {
  model: string; system: string; user: string; schema: S; timeoutMs: number;
  /** Defaults to process.env.GEMINI_API_KEY. */
  apiKey?: string;
  /** Test injection; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}): Promise<LlmResult<z.infer<S>>> {
  const key = (opts.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!key) return { ok: false, error: "no GEMINI_API_KEY" };
  const scrub = (s: string) => s.split(key).join("[redacted]");
  try {
    const doFetch = opts.fetchImpl ?? globalThis.fetch;
    const signal = AbortSignal.timeout(opts.timeoutMs);
    const res = await doFetch(`${GEMINI_BASE}/${encodeURIComponent(opts.model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.system }] },
        contents: [{ role: "user", parts: [{ text: opts.user }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: responseSchema(opts.schema) },
      }),
      signal,
    });
    // The body of an error response is never surfaced: it can echo request details.
    if (!res.ok) return { ok: false, error: `api ${res.status}` };
    const data = (await res.json()) as GeminiResponse;
    const blocked = data.promptFeedback?.blockReason;
    if (blocked) return { ok: false, error: `blocked ${blocked}` };
    const cand = data.candidates?.[0];
    if (!cand) return { ok: false, error: "no candidates" };
    if (cand.finishReason !== "STOP") return { ok: false, error: `finishReason ${cand.finishReason}` };
    const text = (cand.content?.parts ?? []).map((p) => p.text ?? "").join("");
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return { ok: false, error: "unparsable json" }; }
    const parsed = opts.schema.safeParse(raw);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: "schema mismatch" };
  } catch (e) {
    if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) return { ok: false, error: "timeout" };
    return { ok: false, error: scrub(String(e)) };
  }
}
