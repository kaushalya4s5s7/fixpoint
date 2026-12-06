import { describe, expect, it } from "vitest";
import { cvarLower, cvarUpper, premium, quantileUpper, rollingSum, stressMove } from "../src/index";
import { cases, close, closeArr } from "./parity";

describe.each(cases)("risk parity: $name", (c) => {
  it("rollingSum(12) matches the cumsum construction", () => closeArr(rollingSum(c.input, 12), c.rollingSum12, "roll"));
  it("cvarUpper / cvarLower at q = 0.9, 0.95, 0.99", () => {
    for (const q of ["0.9", "0.95", "0.99"]) {
      close(cvarUpper(c.input, Number(q)), c.cvarUpper[q], `upper ${q}`);
      close(cvarLower(c.input, Number(q)), c.cvarLower[q], `lower ${q}`);
    }
  });
  it("premium on adverse-funding claims", () => {
    const claims = c.input.map((f: number) => Math.max(-f, 0));
    close(premium(claims, 0.15, 0.99), c.premium.l15_q99, "l15");
    close(premium(claims, 0.30, 0.95), c.premium.l30_q95, "l30");
  });
  it("quantileUpper", () => { for (const q of ["0.5", "0.95", "0.99"]) close(quantileUpper(c.input, Number(q)), c.quantileUpper[q], q); });
  it.runIf(c.stressMove_n12_h12 !== undefined)("stressMove(n=12, horizon=12, 0.99)", () => close(stressMove(c.input, 12, 12, 0.99), c.stressMove_n12_h12, "stress"));
});

describe("risk edges", () => {
  it("cvarUpper/premium of empty = 0; cvarLower of empty throws", () => {
    expect(cvarUpper([], 0.99)).toBe(0);
    expect(premium([])).toBe(0);
    expect(() => cvarLower([])).toThrow();
  });
  it("cvar picks exactly ceil(n(1-q)) points, with the float-rounding guard (100 × 0.05 = 5)", () => {
    const x = Array.from({ length: 100 }, (_, i) => i);
    expect(cvarLower(x, 0.95)).toBe(2); // mean of 0..4
    expect(cvarUpper(x, 0.95)).toBe(97); // mean of 95..99
  });
  it("stressMove throws when history is too short", () => expect(() => stressMove([0.1, 0.2, 0.3], 2, 5)).toThrow());
});
