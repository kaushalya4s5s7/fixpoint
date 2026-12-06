import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { BenchmarkStatus, HedgerPerceptionRaw, MmPerceptionRaw, Regime as QuantRegime } from "@fixpoint/quant";
import type { HedgerPerception, MmPerception, RateStatus, Regime } from "@fixpoint/shared";
import { RateStatus as RateStatusSchema, Regime as RegimeSchema } from "@fixpoint/shared";

// Review M15: quant re-declares these unions so it has no runtime dependency on shared. `tsc` (pnpm typecheck)
// fails here if the two copies drift apart in either direction.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const assertTrue = <T extends true>(): T => true as T;

describe("quant and shared agree on shared unions", () => {
  it("Regime and BenchmarkStatus are identical types", () => {
    assertTrue<Equal<QuantRegime, z.infer<typeof Regime>>>();
    assertTrue<Equal<BenchmarkStatus, z.infer<typeof RateStatus>>>();
    assertTrue<Equal<MmPerceptionRaw, MmPerception>>();
    assertTrue<Equal<HedgerPerceptionRaw, HedgerPerception>>();
    // Runtime echo so the test also fails if the zod enums change values without a type change.
    expect([...RegimeSchema.options].sort()).toEqual(["calm", "panic", "stressed"]);
    expect([...RateStatusSchema.options].sort()).toEqual(["DEGRADED", "JUMP_CONFIRMED", "JUMP_PENDING", "OK"]);
  });
});
