import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Every module specifier in an import / export-from / dynamic import / require. */
function importSpecifiers(src: string): string[] {
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
  return [...src.matchAll(re)].map((m) => m[1]!);
}

/** Ambient clock, entropy and I/O sources a pure module must not touch. */
const FORBIDDEN = /\bDate\b|Math\.random|\bperformance\b|\bcrypto\b|\bglobalThis\b|\bprocess\b|\bfetch\b|\brequire\b|\bsetTimeout\b|\bsetInterval\b/;

describe("purity (spec §5.2)", () => {
  const dir = path.join(import.meta.dirname, "..", "src");
  const files = fs.readdirSync(dir).filter((x) => x.endsWith(".ts")); // top level only: src/cli/ may do I/O
  it("scans the core modules", () => expect(files.length).toBeGreaterThanOrEqual(9));
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    it(`${f} imports only sibling modules ("./")`, () => {
      for (const spec of importSpecifiers(src)) expect(spec, `${f} imports ${spec}`).toMatch(/^\.\//);
    });
    it(`${f} uses no clock, entropy or I/O globals`, () => expect(src).not.toMatch(FORBIDDEN));
  }
});

describe("purity guard self-test", () => {
  it("finds non-relative imports of every form", () => {
    const src = `import fs from "node:fs";\nexport * from "./a";\nimport type { X } from "zod";\nconst m = await import("os");\nimport "side-effect";\nconst r = require("x");`;
    expect(importSpecifiers(src)).toEqual(["node:fs", "./a", "zod", "os", "side-effect", "x"]);
  });
  it("flags forbidden globals but not lookalike words", () => {
    for (const bad of ["Date.now()", "new Date()", "Math.random()", "performance.now()", "crypto.getRandomValues(a)", "globalThis.x", "process.env.X"]) {
      expect(bad).toMatch(FORBIDDEN);
    }
    expect("const updated = 1; // processed, cryptographic").not.toMatch(FORBIDDEN);
  });
});
