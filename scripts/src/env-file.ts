import fs from "node:fs";

export function readEnvFile(p: string): Record<string, string> {
  if (!fs.existsSync(p)) return {};
  return Object.fromEntries(
    fs.readFileSync(p, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

export function mergeEnvFile(p: string, updates: Record<string, string>): void {
  const lines = fs.existsSync(p) ? fs.readFileSync(p, "utf8").replace(/\n$/, "").split("\n") : [];
  const seen = new Set<string>();
  const out = lines.map((l) => {
    const k = l.match(/^([A-Z0-9_]+)=/)?.[1];
    if (k && k in updates) { seen.add(k); return `${k}=${updates[k]}`; }
    return l;
  });
  for (const [k, v] of Object.entries(updates)) if (!seen.has(k)) out.push(`${k}=${v}`);
  fs.writeFileSync(p, out.join("\n") + "\n");
}
