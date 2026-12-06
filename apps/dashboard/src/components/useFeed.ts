"use client";
import { useEffect, useState } from "react";
import type { FeedView } from "@/lib/types";

export function useFeed(intervalMs = 5000): { feed: FeedView | null; error: string | null } {
  const [feed, setFeed] = useState<FeedView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch("/api/feed", { cache: "no-store" });
        const j = await r.json();
        if (!alive) return;
        if (j.error) setError(j.error); else { setFeed(j); setError(null); }
      } catch (e) { if (alive) setError(String(e)); }
    };
    tick();
    const id = setInterval(tick, intervalMs);
    return () => { alive = false; clearInterval(id); };
  }, [intervalMs]);
  return { feed, error };
}
