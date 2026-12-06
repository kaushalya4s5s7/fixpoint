import { describe, expect, it } from "vitest";
import { runSteps, waitFor } from "../src/e2e-core";

describe("waitFor", () => {
  it("resolves with the first truthy value", async () => {
    let n = 0;
    expect(await waitFor(async () => (++n >= 3 ? n : null), { timeoutMs: 1000, everyMs: 1 })).toBe(3);
  });
  it("treats a throwing probe as not-yet and keeps polling", async () => {
    let n = 0;
    expect(await waitFor(async () => { if (++n < 3) throw new Error("mirror 503"); return "up"; }, { timeoutMs: 1000, everyMs: 1 })).toBe("up");
  });
  it("throws with the label on timeout", async () => {
    await expect(waitFor(async () => null, { timeoutMs: 20, everyMs: 5, label: "3 periods" })).rejects.toThrow(/timeout: 3 periods/);
  });
});

describe("runSteps", () => {
  it("runs in order, records results, stops at the first failure", async () => {
    const seen: string[] = [];
    const logged: string[] = [];
    const r = await runSteps([
      { name: "a", run: async () => { seen.push("a"); return "ok a"; } },
      { name: "b", run: async () => { throw new Error("boom"); } },
      { name: "c", run: async () => { seen.push("c"); return "ok c"; } },
    ], (x) => logged.push(x.name));
    expect(seen).toEqual(["a"]);
    expect(logged).toEqual(["a", "b"]);
    expect(r.map((x) => [x.name, x.ok])).toEqual([["a", true], ["b", false]]);
    expect(r[0]!.detail).toBe("ok a");
    expect(r[1]!.detail).toMatch(/boom/);
  });
});
