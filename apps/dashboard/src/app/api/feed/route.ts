import { NextResponse } from "next/server";
import { buildFeed } from "@/lib/feed";
import { mockRaw } from "@/lib/mock";
import { isMock } from "@/lib/server/env";
import { readRaw } from "@/lib/server/read";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const mock = isMock();
    const raw = mock ? mockRaw(Math.floor(Date.now() / 1000)) : await readRaw();
    return NextResponse.json(buildFeed(raw, mock), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 300) }, { status: 502 });
  }
}
