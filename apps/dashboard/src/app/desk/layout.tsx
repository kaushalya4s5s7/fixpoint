import type { Metadata } from "next";
import type { ReactNode } from "react";

/** no-referrer: the attack token passes through this URL once, so never leak it to linked sites. */
export const metadata: Metadata = { title: "Live desk · Fixpoint", referrer: "no-referrer" };

export default function DeskLayout({ children }: { children: ReactNode }) {
  return children;
}
