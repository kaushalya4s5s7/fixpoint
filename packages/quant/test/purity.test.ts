import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("purity (spec §5.2)", () => {
  const dir = path.join(import.meta.dirname, "..", "src");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
    it(`${f} has no I/O, clock or Math.random`, () => {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      expect(src).not.toMatch(/Date\.now|new Date|Math\.random|from "node:|require\(|fetch\(|process\./);
    });
  }
});
