import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

export const COOLDOWN_MS = 120_000;
export interface Refusal { status: 401 | 403 | 429; error: string }

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Live attacks spend testnet HBAR from the NEWS poster and hedger accounts, so ATTACK_TOKEN is required:
 * unset means attacks are disabled. The header is compared in constant time (hashing both sides first
 * gives timingSafeEqual equal-length inputs and hides the token length).
 */
export function checkToken(req: Request): Refusal | null {
  const token = process.env.ATTACK_TOKEN?.trim();
  if (!token) return { status: 403, error: "attacks disabled: ATTACK_TOKEN not set" };
  const given = req.headers.get("x-attack-token");
  if (given === null || !timingSafeEqual(digest(given), digest(token))) return { status: 401, error: "attack token missing or wrong" };
  return null;
}

const last = new Map<string, number>();

/** Per-instance cooldown (a serverless instance only sees its own requests; see newsCooldown for the shared one). */
export function takeCooldown(key: string, nowMs = Date.now()): Refusal | null {
  const t = last.get(key);
  if (t !== undefined && nowMs - t < COOLDOWN_MS) return { status: 429, error: `cooldown: try again in ${Math.ceil((COOLDOWN_MS - (nowMs - t)) / 1000)} s` };
  last.set(key, nowMs);
  return null;
}

/**
 * Cross-instance cooldown: the NEWS topic is the shared clock. Every attack posts NEWS, so if the latest NEWS
 * message reached consensus less than 120 s ago, another attack (from any instance) is still in flight.
 */
export function newsCooldown(latestNewsTs: string | null, nowMs = Date.now()): Refusal | null {
  if (latestNewsTs === null) return null;
  const ageMs = nowMs - Number(latestNewsTs) * 1000;
  if (ageMs < COOLDOWN_MS) return { status: 429, error: `cooldown: another attack ran ${Math.floor(ageMs / 1000)} s ago; try again in ${Math.ceil((COOLDOWN_MS - ageMs) / 1000)} s` };
  return null;
}
