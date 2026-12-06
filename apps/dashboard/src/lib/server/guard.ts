import "server-only";

const last = new Map<string, number>();
const COOLDOWN_MS = 120_000;

/** Optional shared token + per-instance cooldown. Returns an error message or null. */
export function guard(req: Request, name: string): string | null {
  const token = process.env.ATTACK_TOKEN;
  if (token && req.headers.get("x-attack-token") !== token) return "attack token required";
  const t = last.get(name) ?? 0;
  if (Date.now() - t < COOLDOWN_MS) return `cooldown: try again in ${Math.ceil((COOLDOWN_MS - (Date.now() - t)) / 1000)} s`;
  last.set(name, Date.now());
  return null;
}
