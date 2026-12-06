import fs from "node:fs";

/** Lines without a trailing "\r", so a file edited on Windows (CRLF) does not leak "\r" into keys. */
function lines(p: string): string[] {
  return fs.readFileSync(p, "utf8").replace(/\n$/, "").split("\n").map((l) => l.replace(/\r$/, ""));
}

export function readEnvFile(p: string): Record<string, string> {
  if (!fs.existsSync(p)) return {};
  return Object.fromEntries(
    lines(p).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

/** The file holds private keys: it is written owner-only (0600), and an existing file is tightened to 0600. */
export function mergeEnvFile(p: string, updates: Record<string, string>): void {
  const existing = fs.existsSync(p) ? lines(p) : [];
  const seen = new Set<string>();
  const out = existing.map((l) => {
    const k = l.match(/^([A-Z0-9_]+)=/)?.[1];
    if (k && k in updates) { seen.add(k); return `${k}=${updates[k]}`; }
    return l;
  });
  for (const [k, v] of Object.entries(updates)) if (!seen.has(k)) out.push(`${k}=${v}`);
  if (fs.existsSync(p)) fs.chmodSync(p, 0o600); // mode below applies only when the file is created
  fs.writeFileSync(p, out.join("\n") + "\n", { mode: 0o600 });
}
