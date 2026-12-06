import { NextResponse } from "next/server";
import { mockAttack } from "@/lib/mock";
import { isMock } from "@/lib/server/env";
import { guard } from "@/lib/server/guard";
import { launchBadVenue, launchHeadline, launchKillOracle, launchOversize, probeOpen, resumeOracle } from "@/lib/server/attack-actions";
import { killOracleOutcome, oversizeOutcome } from "@/lib/attacks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  if (isMock()) return NextResponse.json(await mockAttack(name));
  const step = new URL(req.url).searchParams.get("step"); // kill-oracle: "probe" | "resume"
  if (step !== null && (name !== "kill-oracle" || (step !== "probe" && step !== "resume"))) return NextResponse.json({ error: "unknown step" }, { status: 400 });
  // Steps still need the token; they get their own cooldown key so the UI's launch → probe → resume sequence is not blocked.
  const blocked = guard(req, step ? `${name}:${step}` : name);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });
  try {
    switch (name) {
      case "headline": return NextResponse.json({ launched: await launchHeadline() });
      case "bad-venue": return NextResponse.json({ launched: await launchBadVenue() });
      case "kill-oracle":
        if (step === "probe") { const p = await probeOpen(); return NextResponse.json({ probe: p, outcome: killOracleOutcome(p) }); }
        if (step === "resume") return NextResponse.json({ launched: await resumeOracle() });
        return NextResponse.json({ launched: await launchKillOracle() });
      case "oversize": { const o = await launchOversize(); return NextResponse.json({ launched: o, outcome: oversizeOutcome(o) }); }
      default: return NextResponse.json({ error: "unknown attack" }, { status: 404 });
    }
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 300) }, { status: 502 });
  }
}
