import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";

export const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "parity.json"), "utf8"));
export type Case = (typeof FX.cases)[number] & Record<string, any>;
export const cases: Case[] = FX.cases;

/** |ts − py| ≤ 1e-12 · max(1, |py|) */
export function close(ts: number, py: number, label = "") {
  const tol = 1e-12 * Math.max(1, Math.abs(py));
  if (!(Math.abs(ts - py) <= tol)) expect.fail(`${label}: ts=${ts} py=${py} diff=${Math.abs(ts - py)} > ${tol}`);
}
export function closeArr(ts: readonly number[], py: readonly number[], label = "") {
  expect(ts.length, `${label} length`).toBe(py.length);
  ts.forEach((v, i) => close(v, py[i]!, `${label}[${i}]`));
}
