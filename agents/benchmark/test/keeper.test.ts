import { describe, expect, it } from "vitest";
import { aprToWad } from "@fixpoint/shared";
import { runKeeper, type KeeperCursor } from "../src/keeper";
import { FakeChain } from "./helpers/fake-chain";

const w = aprToWad(0.1);
const quiet = () => {};

describe("runKeeper (reads the chain, not memory)", () => {
  it("does nothing before any rate is posted", async () => {
    expect(await runKeeper(new FakeChain(), { next: null }, quiet)).toEqual([]);
  });
  it("starts at the first posted period and skips periods with no rate", async () => {
    const c = new FakeChain();
    c.post(5_988_480, w); c.post(5_988_482, w); c.post(5_988_483, w);
    expect(await runKeeper(c, { next: null }, quiet)).toEqual([5_988_480, 5_988_482, 5_988_483]);
    expect(c.settledLog).toEqual([5_988_480, 5_988_482, 5_988_483]);
    expect(await runKeeper(c, { next: null }, quiet)).toEqual([]);
  });
  it("continues from lastSettled() when it has settled before, even with a fresh cursor (restart)", async () => {
    const c = new FakeChain();
    c.post(100, w); await c.settle(100); c.post(101, w); c.post(104, w);
    expect(await runKeeper(c, { next: null }, quiet)).toEqual([101, 104]);
  });
  it("bounds the number of getRate reads per run and resumes from its cursor", async () => {
    const c = new FakeChain();
    c.post(100, w); await c.settle(100); c.post(200, w);
    const cur: KeeperCursor = { next: null };
    expect(await runKeeper(c, cur, quiet, 50)).toEqual([]);
    expect(cur.next).toBe(151);
    expect(await runKeeper(c, cur, quiet, 50)).toEqual([200]);
  });
  it("stops at the first settle revert and retries that period next run", async () => {
    const c = new FakeChain();
    c.post(100, w); c.post(101, w);
    const orig = c.settle.bind(c);
    let fail = true;
    c.settle = async (p) => { if (p === 101 && fail) throw new Error("boom"); return orig(p); };
    const logs: string[] = [];
    const cur: KeeperCursor = { next: null };
    expect(await runKeeper(c, cur, (e) => logs.push(e))).toEqual([100]);
    expect(logs).toContain("settle_reverted");
    fail = false;
    expect(await runKeeper(c, cur, quiet)).toEqual([101]);
  });
  it("a cursor never passes lastPeriod + 1 (a later period can still be posted)", async () => {
    const c = new FakeChain();
    c.post(100, w);
    const cur: KeeperCursor = { next: null };
    await runKeeper(c, cur, quiet);
    expect(cur.next).toBe(101);
    c.post(103, w);
    expect(await runKeeper(c, cur, quiet)).toEqual([103]);
  });
});
