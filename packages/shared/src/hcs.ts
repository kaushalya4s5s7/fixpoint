import { randomBytes } from "node:crypto";
import { Client, TopicId, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { HcsMessageSchema, type DecisionMsg, type HcsMessage } from "./schemas";

export const MAX_MESSAGE_BYTES = 1024;
export class MessageTooLarge extends Error {}

export function makeNonce(): string {
  return randomBytes(4).toString("hex");
}

export function encodeMessage(msg: HcsMessage): Uint8Array {
  const parsed = HcsMessageSchema.parse(msg);
  const bytes = new TextEncoder().encode(JSON.stringify(parsed));
  if (bytes.length > MAX_MESSAGE_BYTES) throw new MessageTooLarge(`${bytes.length} bytes > ${MAX_MESSAGE_BYTES}`);
  return bytes;
}

export function decodeMessage(base64: string): HcsMessage | null {
  try {
    const res = HcsMessageSchema.safeParse(JSON.parse(Buffer.from(base64, "base64").toString("utf8")));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

type Scalar = number | string | boolean | null;
const finiteOrNull = <V extends Scalar>(r: Record<string, V>): Record<string, V | null> =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" && !Number.isFinite(v) ? null : v]));

/**
 * Bring a DECISION inside the schema's bounds without losing its meaning: check names ≤24 and details ≤80 chars,
 * at most 8 checks (failing checks are kept first, original order preserved), llm.model ≤40 chars, and non-finite
 * numbers in quant / action / llm.proposed become null (the schema allows null there). llm.applied does not allow
 * null: a non-finite applied value is a bug, so it is left to fail validation, and the caller then takes no action.
 */
function sanitizeDecision(msg: DecisionMsg): DecisionMsg {
  const all = msg.policy.checks.map((c, i) => ({ c, i }));
  const kept = all.length <= 8 ? all
    : [...all.filter((x) => !x.c.ok), ...all.filter((x) => x.c.ok)].slice(0, 8).sort((a, b) => a.i - b.i);
  const checks = kept.map(({ c }) => ({ ...c, name: c.name.slice(0, 24), ...(c.detail !== undefined ? { detail: c.detail.slice(0, 80) } : {}) }));
  return {
    ...msg,
    quant: finiteOrNull(msg.quant),
    action: finiteOrNull(msg.action),
    llm: msg.llm ? { ...msg.llm, model: msg.llm.model.slice(0, 40), proposed: finiteOrNull(msg.llm.proposed) } : null,
    policy: { ...msg.policy, checks },
  };
}

/** Sanitize (see above), then shrink to ≤1024 bytes by cutting llm.reason, then check details. Throws if it still does not fit. */
export function fitDecision(msg: DecisionMsg): DecisionMsg {
  let m = sanitizeDecision(msg);
  for (const len of [240, 160, 100, 60, 20]) {
    m = { ...m, llm: m.llm ? { ...m.llm, reason: m.llm.reason.slice(0, len) } : null };
    try { encodeMessage(m); return m; } catch (e) { if (!(e instanceof MessageTooLarge)) throw e; }
  }
  m = { ...m, policy: { ...m.policy, checks: m.policy.checks.map(({ name, ok }) => ({ name, ok })) } };
  encodeMessage(m);
  return m;
}

export interface Submitted { seq: bigint; topicId: string }

/** Rule 2: callers await this and act only once it resolves with a sequence number. Any throw means no action. */
export async function submitMessage(client: Client, topicId: string, msg: HcsMessage): Promise<Submitted> {
  const bytes = encodeMessage(msg);
  const resp = await new TopicMessageSubmitTransaction().setTopicId(TopicId.fromString(topicId)).setMessage(bytes).execute(client);
  const receipt = await resp.getReceipt(client);
  if (receipt.topicSequenceNumber == null) throw new Error("HCS receipt without sequence number");
  return { seq: BigInt(receipt.topicSequenceNumber.toString()), topicId };
}

export interface TopicEntry { seq: bigint; consensusTs: string; payer: string; msg: HcsMessage | null }
interface MirrorMsg { sequence_number: number; consensus_timestamp: string; payer_account_id: string; message: string }

function toEntry(m: MirrorMsg): TopicEntry {
  return { seq: BigInt(m.sequence_number), consensusTs: m.consensus_timestamp, payer: m.payer_account_id, msg: decodeMessage(m.message) };
}

export interface ReadOpts { afterSeq?: bigint; limit?: number; fetchFn?: typeof fetch }

/** Read a topic ascending by sequence number, following links.next, up to opts.limit entries (default 10 000). */
export async function readTopic(mirrorUrl: string, topicId: string, opts: ReadOpts = {}): Promise<TopicEntry[]> {
  const f = opts.fetchFn ?? fetch;
  const max = opts.limit ?? 10_000;
  const q = opts.afterSeq != null ? `&sequencenumber=gt:${opts.afterSeq}` : "";
  let url: string | null = `${mirrorUrl}/api/v1/topics/${topicId}/messages?order=asc&limit=100${q}`;
  const out: TopicEntry[] = [];
  while (url && out.length < max) {
    const res = await f(url);
    if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
    const body = (await res.json()) as { messages: MirrorMsg[]; links: { next: string | null } };
    out.push(...body.messages.map(toEntry));
    url = body.links.next ? `${mirrorUrl}${body.links.next}` : null;
  }
  return out.slice(0, max);
}

/** The newest n entries, returned ascending. */
export async function readLatest(mirrorUrl: string, topicId: string, n: number, fetchFn: typeof fetch = fetch): Promise<TopicEntry[]> {
  const res = await fetchFn(`${mirrorUrl}/api/v1/topics/${topicId}/messages?order=desc&limit=${Math.min(n, 100)}`);
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  const body = (await res.json()) as { messages: MirrorMsg[] };
  return body.messages.map(toEntry).reverse();
}

export async function getMessage(mirrorUrl: string, topicId: string, seq: bigint, fetchFn: typeof fetch = fetch): Promise<TopicEntry | null> {
  const res = await fetchFn(`${mirrorUrl}/api/v1/topics/${topicId}/messages/${seq}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror ${res.status}`);
  return toEntry((await res.json()) as MirrorMsg);
}
