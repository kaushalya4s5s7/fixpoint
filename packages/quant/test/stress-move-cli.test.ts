import { describe, expect, it } from "vitest";
import { parseStressMoveInput } from "../src/cli/stress-move-args";

describe("stress-move CLI input validation", () => {
  const series = Array.from({ length: 40 }, (_, i) => 0.1 + 0.01 * Math.sin(i));
  it("accepts an array or {apr: [...]} with defaults n = horizon = 12", () => {
    expect(parseStressMoveInput(series, [])).toEqual({ series, n: 12, horizon: 12 });
    expect(parseStressMoveInput({ apr: series }, ["4", "6"])).toEqual({ series, n: 4, horizon: 6 });
  });
  it("rejects a non-array, empty or non-finite series", () => {
    expect(() => parseStressMoveInput({ foo: 1 }, [])).toThrow(/array of numbers/);
    expect(() => parseStressMoveInput([], [])).toThrow(/array of numbers/);
    expect(() => parseStressMoveInput([0.1, "0.2", 0.3], [])).toThrow(/index 1/);
    expect(() => parseStressMoveInput([0.1, null, 0.3], [])).toThrow(/index 1/);
  });
  it("rejects non-integer or < 1 n and horizon", () => {
    for (const bad of ["0", "-3", "2.5", "abc", "NaN", ""]) {
      expect(() => parseStressMoveInput(series, [bad])).toThrow(/n must be an integer >= 1/);
      expect(() => parseStressMoveInput(series, ["12", bad])).toThrow(/horizon must be an integer >= 1/);
    }
  });
});
