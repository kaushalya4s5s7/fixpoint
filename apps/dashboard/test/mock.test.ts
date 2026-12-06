import { describe, expect, it } from "vitest";
import { HcsMessageSchema } from "@fixpoint/shared";
import { buildFeed } from "@/lib/feed";
import { mockAttack, mockRaw } from "@/lib/mock";

const NOW = 1_796_542_000;

describe("mockRaw", () => {
  const raw = mockRaw(NOW);
  it("has the planned shape and valid v1 messages", () => {
    expect(raw.rate).toHaveLength(40);
    expect(raw.decisions.filter((e) => e.msg?.kind === "DECISION" && e.msg.agent === "market-maker")).toHaveLength(20);
    expect(raw.decisions.filter((e) => e.msg?.kind === "DECISION" && e.msg.agent === "hedger")).toHaveLength(10);
    expect(raw.quotes).toHaveLength(4);
    expect(raw.events).toHaveLength(6);
    expect(raw.chain?.fresh).toBe(true);
    for (const e of [...raw.rate, ...raw.quotes, ...raw.decisions]) expect(HcsMessageSchema.safeParse(e.msg).success).toBe(true);
  });
  it("feeds every panel and shows each refusal kind", () => {
    const f = buildFeed(raw, true);
    expect(f.mock).toBe(true);
    expect(f.rate?.status).toBe("OK");
    expect(f.rateHistory.length).toBeGreaterThan(30);
    expect(f.mm).not.toBeNull();
    expect(f.hedger).not.toBeNull();
    expect(f.quotes.length).toBeGreaterThan(0);
    expect(new Set(f.events.map((e) => e.name))).toEqual(new Set(["RatePosted", "Opened", "PausedSet", "LargeApproved"]));
    const what = f.refusals.map((r) => r.what).join("\n");
    expect(what).toMatch(/binance flagged outlier/);
    expect(what).toMatch(/clamped spreadMultiplier 0.1 → 1/);
    expect(what).toMatch(/SKIP: /);
    expect(() => JSON.stringify(f)).not.toThrow();
  });
  it("moves with the clock", () => {
    expect(buildFeed(mockRaw(NOW + 600), true).rate?.period).toBeGreaterThan(buildFeed(raw, true).rate!.period);
  });
});

describe("mockAttack", () => {
  it("returns a MOCK-prefixed refusal for each attack", async () => {
    for (const n of ["headline", "bad-venue", "kill-oracle", "oversize"]) {
      const r = await mockAttack(n, 0);
      expect(r.outcome?.status).toBe("refused");
      expect(r.outcome?.detail).toMatch(/^MOCK: /);
    }
  });
  it("rejects an unknown attack", async () => {
    expect((await mockAttack("nope", 0)).error).toBeTruthy();
  });
});

describe("mockAttack name lookup", () => {
  it("does not treat Object.prototype keys as attacks", async () => {
    for (const n of ["toString", "constructor", "__proto__", "hasOwnProperty"]) expect((await mockAttack(n, 0)).error).toBe("unknown attack");
  });
});
