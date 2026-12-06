import { describe, expect, it } from "vitest";
import { haltTtlS } from "@/lib/server/attack-actions";

describe("haltTtlS", () => {
  it("is staleAfter + 300 s so the halt outlives the wait for staleness plus the probe", () => {
    expect(haltTtlS(300n)).toBe(600);
    expect(haltTtlS(600)).toBe(900);
  });
  it("falls back to 900 s when the caps cannot be read or are nonsense", () => {
    expect(haltTtlS(null)).toBe(900);
    expect(haltTtlS(0n)).toBe(900);
  });
  it("is capped at the NEWS schema's 3600 s maximum", () => {
    expect(haltTtlS(7200n)).toBe(3600);
  });
});
