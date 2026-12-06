import { NextResponse } from "next/server";
import { buildFeed } from "@/lib/feed";
import { mockRaw } from "@/lib/mock";
import { isMock } from "@/lib/server/env";
import { readRaw } from "@/lib/server/read";

export const dynamic = "force-dynamic";

/** Live: every open tab polls every 5 s, so let the CDN serve one read to all of them for ~3 s. */
const LIVE_CACHE = "public, s-maxage=3, stale-while-revalidate=5";

export async function GET() {
  try {
    const mock = isMock();
    const raw = mock ? mockRaw(Math.floor(Date.now() / 1000)) : await readRaw();
    return NextResponse.json(buildFeed(raw, mock), { headers: { "cache-control": mock ? "no-store" : LIVE_CACHE } });
  } catch (e) {
    console.error("[feed] read failed:", e); // full detail (config errors, mirror status) stays in the server log
    return NextResponse.json({ error: "feed read failed; see server logs" }, { status: 502 });
  }
}
