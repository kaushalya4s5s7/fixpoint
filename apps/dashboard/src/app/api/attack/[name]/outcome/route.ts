import { NextResponse } from "next/server";
import { badVenueOutcome, headlineOutcome } from "@/lib/attacks";
import { buildFeed, rateViews } from "@/lib/feed";
import { isMock } from "@/lib/server/env";
import { readRaw } from "@/lib/server/read";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const since = new URL(req.url).searchParams.get("since");
  if (isMock() || !since) return NextResponse.json({ status: "pending", detail: "no launch timestamp", links: [] });
  let raw;
  try { raw = await readRaw(); }
  catch (e) {
    console.error("[attack outcome] mirror read:", e); // full detail stays in the server log
    return NextResponse.json({ status: "pending", detail: "mirror read failed, retrying", links: [] }); // keep the UI polling
  }
  if (name === "headline") return NextResponse.json(headlineOutcome(since, buildFeed(raw, false).decisions.filter((d) => d.agent === "market-maker")));
  if (name === "bad-venue") return NextResponse.json(badVenueOutcome(since, "binance", rateViews(raw)));
  return NextResponse.json({ error: "no polled outcome for this attack" }, { status: 400 });
}
