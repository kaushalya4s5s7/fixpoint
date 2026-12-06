"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { FeedView } from "@/lib/types";
import { useFeed } from "../useFeed";

/** `nowMs` is the browser clock, ticked every 5 s (0 before the first tick), used to drop expired quotes. */
type FeedState = { feed: FeedView | null; error: string | null; nowMs: number };
const Ctx = createContext<FeedState>({ feed: null, error: null, nowMs: 0 });

/** One /api/feed poller for the whole landing page; server-rendered children pass straight through. */
export function FeedProvider({ children }: { children: ReactNode }) {
  const { feed, error } = useFeed(10_000);
  const [nowMs, setNowMs] = useState(0);
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 5000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  return <Ctx.Provider value={{ feed, error, nowMs }}>{children}</Ctx.Provider>;
}
export const useLandingFeed = () => useContext(Ctx);
