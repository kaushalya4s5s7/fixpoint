import { NextResponse } from "next/server";
import { mockAttack } from "@/lib/mock";
import { isMock } from "@/lib/server/env";
import { checkToken, newsCooldown, takeCooldown } from "@/lib/server/guard";
import { latestNewsTs, launchBadVenue, launchHeadline, launchKillOracle, launchOversize, probeOpen, resumeOracle } from "@/lib/server/attack-actions";
import { killOracleOutcome, oversizeOutcome } from "@/lib/attacks";
import type { AttackName } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ATTACKS: readonly AttackName[] = ["headline", "bad-venue", "kill-oracle", "oversize"];
const isAttack = (n: string): n is AttackName => (ATTACKS as readonly string[]).includes(n);

function fail(where: string, e: unknown, error: string) {
  console.error(`[attack] ${where}:`, e); // full detail stays in the server log
  return NextResponse.json({ error }, { status: 502 });
}

export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  if (!isAttack(name)) return NextResponse.json({ error: "unknown attack" }, { status: 404 });
  if (isMock()) return NextResponse.json(await mockAttack(name));
  const step = new URL(req.url).searchParams.get("step"); // kill-oracle: "probe" | "resume"
  if (step !== null && (name !== "kill-oracle" || (step !== "probe" && step !== "resume"))) return NextResponse.json({ error: "unknown step" }, { status: 400 });

  const denied = checkToken(req);
  if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status });
  // Cross-instance cooldown before any new attack. The kill-oracle steps are exempt: they follow our own halt, which is
  // normally the latest NEWS. A 429 on probe would lose the outcome against an already-stale contract; a 429 on resume
  // would leave the benchmark halted. Both still need the token and keep their own per-instance cooldown below.
  if (step === null) {
    let ts: string | null;
    try { ts = await latestNewsTs(); } catch (e) { return fail("cooldown read", e, "cannot read the NEWS topic to check the cooldown; nothing sent"); }
    const busy = newsCooldown(ts);
    if (busy) return NextResponse.json({ error: busy.error }, { status: busy.status });
  }
  // Steps get their own per-instance cooldown key so the UI's launch → probe → resume sequence is not blocked.
  const cooling = takeCooldown(step ? `${name}:${step}` : name);
  if (cooling) return NextResponse.json({ error: cooling.error }, { status: cooling.status });

  try {
    switch (name) {
      case "headline": return NextResponse.json({ launched: await launchHeadline() });
      case "bad-venue": return NextResponse.json({ launched: await launchBadVenue() });
      case "kill-oracle":
        if (step === "probe") { const p = await probeOpen(); return NextResponse.json({ probe: p, outcome: killOracleOutcome(p) }); }
        if (step === "resume") return NextResponse.json({ launched: await resumeOracle() });
        return NextResponse.json({ launched: await launchKillOracle() });
      case "oversize": { const o = await launchOversize(); return NextResponse.json({ launched: o, outcome: oversizeOutcome(o) }); }
    }
  } catch (e) {
    return fail(`${name}${step ? `:${step}` : ""}`, e, "attack failed; see server logs");
  }
}
