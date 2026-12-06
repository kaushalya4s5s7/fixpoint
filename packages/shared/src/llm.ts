import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

export type LlmResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * One structured-output call. Never throws. Any failure (timeout, API error, refusal, truncation, schema mismatch)
 * returns ok:false so the caller applies its cautious default (rule 3, D20).
 */
export async function askStructured<S extends z.ZodType>(opts: {
  client?: Anthropic; model: string; system: string; user: string; schema: S; timeoutMs: number;
}): Promise<LlmResult<z.infer<S>>> {
  const client = opts.client ?? new Anthropic();
  try {
    const res = await client.messages.parse(
      {
        model: opts.model,
        max_tokens: 4000,
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
        output_config: { effort: "low", format: zodOutputFormat(opts.schema) },
      },
      { timeout: opts.timeoutMs, maxRetries: 0 },
    );
    if (res.stop_reason !== "end_turn") return { ok: false, error: `stop_reason ${res.stop_reason}` };
    const parsed = opts.schema.safeParse(res.parsed_output);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: "schema mismatch" };
  } catch (e) {
    if (e instanceof Anthropic.APIError) return { ok: false, error: `api ${e.status}` };
    return { ok: false, error: String(e) };
  }
}
