import { describe, expect, it } from "vitest";
import { applyHedgerPerception, chooseHedgeRatio } from "../src/index";
import { cases, close } from "./parity";

describe.each(cases.filter((c) => c.hedge))("hedge ratio parity: $name", (c) => {
  for (const lim of ["-0.05", "0", "0.05", "1"]) {
    it(`cvarLimit ${lim}`, () => {
      const py = c.hedge[lim === "0" ? "0.0" : lim === "1" ? "1.0" : lim];
      const ts = chooseHedgeRatio({ sums: c.sims_n12_p200_s7, K: c.hedgeK, n: 12, cvarLimit: Number(lim) });
      expect(ts.ratio).toBe(py.ratio);
      expect(ts.feasible).toBe(py.feasible);
      ts.table.forEach((row, i) => { close(row.mean, py.table[i].mean, "mean"); close(row.cvar, py.table[i].cvar, "cvar"); expect(row.feasible).toBe(py.table[i].feasible); });
    });
  }
});

describe("hedge rules", () => {
  it("full hedge locks K: ratio 1 has zero dispersion", () => {
    const r = chooseHedgeRatio({ sums: [1.2, -0.5, 0.3], K: 0.1, n: 12, cvarLimit: -0.1 });
    const full = r.table.find((t) => t.ratio === 1)!;
    expect(full.mean).toBeCloseTo(0.1, 15);
    expect(full.cvar).toBeCloseTo(0.1, 15);
  });
  it("picks the smallest feasible ratio; returns max ratio + feasible:false when none qualify", () => {
    expect(chooseHedgeRatio({ sums: [1.2, 1.2], K: 0.05, n: 12, cvarLimit: 0 }).ratio).toBe(0);
    const none = chooseHedgeRatio({ sums: [-12, -12], K: -0.5, n: 12, cvarLimit: 0.1 });
    expect(none).toMatchObject({ ratio: 1, feasible: false });
  });
  it("LLM may only LOWER cvarLimit (hedge more); broken LLM leaves it unchanged", () => {
    expect(applyHedgerPerception(0.05, { regime: "panic", cvarLimit: 0.0, reason: "r" }).cvarLimit).toBe(0.0);
    const raised = applyHedgerPerception(0.05, { regime: "calm", cvarLimit: 0.5, reason: "go big" });
    expect(raised.cvarLimit).toBe(0.05);
    expect(raised.clamps).toEqual([{ field: "cvarLimit", proposed: 0.5, applied: 0.05 }]);
    expect(applyHedgerPerception(0.05, null)).toMatchObject({ cvarLimit: 0.05, fallback: true });
    expect(applyHedgerPerception(0.05, { regime: "calm", cvarLimit: Number.NaN, reason: "" })).toMatchObject({ cvarLimit: 0.05, fallback: true });
  });
});
