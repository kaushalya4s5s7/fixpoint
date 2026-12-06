import { describe, expect, it, vi } from "vitest";
import type { TopicEntry } from "@fixpoint/shared";
import { makeNewsReader } from "../src/news";

const NOW = 1_765_000_000;
const entry = (seq: number, atS: number, type = "CONTROL"): TopicEntry => ({
  seq: BigInt(seq), consensusTs: `${atS}.000000001`, payer: "0.0.1",
  msg: { v: 1, ts: atS * 1000, nonce: "n", kind: "NEWS", agent: "dashboard", source: "demo", type, target: "benchmark", action: "halt", ttlS: 900 } as any,
});

describe("makeNewsReader", () => {
  it("first read takes only the latest messages from the last hour, then pages forward from the cursor", async () => {
    const latest = vi.fn(async () => [entry(1, NOW - 7200), entry(2, NOW - 30)]);
    const after = vi.fn(async () => [entry(3, NOW - 5)]);
    const read = makeNewsReader({ latest, after }, () => NOW, () => {});
    expect((await read()).map((e) => e.atS)).toEqual([NOW - 30]);
    expect(latest).toHaveBeenCalledTimes(1);
    expect((await read()).map((e) => e.atS)).toEqual([NOW - 30, NOW - 5]);
    expect(after).toHaveBeenCalledWith(2n);
  });
  it("a first-call failure throws (the tick logs news_unavailable and treats it as no injections)", async () => {
    const read = makeNewsReader({ latest: async () => { throw new Error("mirror 503"); }, after: async () => [] }, () => NOW, () => {});
    await expect(read()).rejects.toThrow(/503/);
  });
  it("a later failure keeps what is already known (a live halt stays in force) and logs news_unavailable", async () => {
    const logs: string[] = [];
    const read = makeNewsReader({ latest: async () => [entry(1, NOW - 10)], after: async () => { throw new Error("timeout"); } }, () => NOW, (e) => logs.push(e));
    await read();
    expect((await read()).length).toBe(1);
    expect(logs).toContain("news_unavailable");
  });
  it("skips non-NEWS and undecodable entries", async () => {
    const bad = { ...entry(1, NOW - 10), msg: null };
    const read = makeNewsReader({ latest: async () => [bad], after: async () => [] }, () => NOW, () => {});
    expect(await read()).toEqual([]);
  });
});
