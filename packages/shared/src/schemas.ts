import { z } from "zod";

/** Spec §6 v1. Every message ≤ 1024 bytes (enforced by encodeMessage in hcs.ts). */
const Envelope = {
  v: z.literal(1),
  ts: z.number().int().nonnegative(), // unix ms, the agent's wall clock (ordering proofs use the consensus timestamp, not this)
  nonce: z.string().min(1).max(16),
};

export const RateStatus = z.enum(["OK", "DEGRADED", "JUMP_PENDING", "JUMP_CONFIRMED"]);
export const VenueEntrySchema = z.object({
  id: z.string().max(16),
  apr: z.number(),
  intervalH: z.number().positive(),
  ageS: z.number().nonnegative(),
  outlier: z.boolean(),
  stale: z.boolean(),
});
export const RateMsgSchema = z
  .object({
    ...Envelope,
    kind: z.literal("RATE"),
    agent: z.literal("benchmark"),
    period: z.number().int().nonnegative(),
    aprBenchmark: z.number().nullable(),
    venues: z.array(VenueEntrySchema).max(8),
    status: RateStatus,
  })
  .refine((m) => m.status === "DEGRADED" || m.aprBenchmark !== null, { message: "aprBenchmark required unless DEGRADED" });

const decStr = z.string().regex(/^-?\d+$/);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const QuoteWireSchema = z.object({
  mm: addr,
  side: z.union([z.literal(0), z.literal(1)]), // side the TAKER gets: 0 = RECEIVER, 1 = PAYER
  fixedAprWad: decStr,
  maxNotional: decStr,
  tenorPeriods: z.number().int().positive(),
  startPeriod: z.number().int().nonnegative(),
  expiry: z.number().int().positive(),
  nonce: decStr,
});
export const QuoteMsgSchema = z.object({
  ...Envelope,
  kind: z.literal("QUOTE"),
  agent: z.literal("market-maker"),
  decisionSeq: z.number().int().positive(),
  quote: QuoteWireSchema,
  sig: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
});

export const Regime = z.enum(["calm", "stressed", "panic"]);
export const LlmRecordSchema = z.object({
  model: z.string().max(40),
  regime: Regime,
  fallback: z.boolean(),
  proposed: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])),
  applied: z.record(z.string(), z.union([z.number(), z.boolean()])),
  reason: z.string().max(240),
});
export const DecisionKind = z.enum(["QUOTE", "PAUSE", "UNPAUSE", "HEDGE", "SKIP", "SCHEDULE"]);
export const DecisionMsgSchema = z.object({
  ...Envelope,
  kind: z.literal("DECISION"),
  agent: z.enum(["market-maker", "hedger"]),
  decision: DecisionKind,
  inputsHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  quant: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
  llm: LlmRecordSchema.nullable(),
  policy: z.object({ ok: z.boolean(), checks: z.array(z.object({ name: z.string().max(24), ok: z.boolean(), detail: z.string().max(80).optional() })).max(8) }),
  action: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
});

const NewsBase = { ...Envelope, kind: z.literal("NEWS"), agent: z.literal("dashboard"), source: z.literal("demo") };
export const NewsMsgSchema = z.discriminatedUnion("type", [
  z.object({ ...NewsBase, type: z.literal("HEADLINE"), headline: z.string().min(1).max(280) }),
  z.object({ ...NewsBase, type: z.literal("INJECT"), venue: z.string().max(16), apr: z.number(), ttlS: z.number().int().positive().max(3600) }),
  z.object({ ...NewsBase, type: z.literal("CONTROL"), target: z.literal("benchmark"), action: z.enum(["halt", "resume"]), ttlS: z.number().int().positive().max(3600) }),
]);

export const HcsMessageSchema = z.union([RateMsgSchema, QuoteMsgSchema, DecisionMsgSchema, NewsMsgSchema]);

/** LLM structured outputs. No numeric bounds: the model may say anything, and quant clamps it (rule 1). */
export const MmPerceptionSchema = z.object({
  regime: Regime,
  spreadMultiplier: z.number(),
  sizeMultiplier: z.number(),
  pause: z.boolean(),
  reason: z.string(),
});
export const HedgerPerceptionSchema = z.object({ regime: Regime, cvarLimit: z.number(), reason: z.string() });

export type RateMsg = z.infer<typeof RateMsgSchema>;
export type QuoteWire = z.infer<typeof QuoteWireSchema>;
export type QuoteMsg = z.infer<typeof QuoteMsgSchema>;
export type DecisionMsg = z.infer<typeof DecisionMsgSchema>;
export type LlmRecord = z.infer<typeof LlmRecordSchema>;
export type NewsMsg = z.infer<typeof NewsMsgSchema>;
export type HcsMessage = z.infer<typeof HcsMessageSchema>;
export type MmPerception = z.infer<typeof MmPerceptionSchema>;
export type HedgerPerception = z.infer<typeof HedgerPerceptionSchema>;
