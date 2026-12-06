"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PROOF_URL } from "@/lib/site";

const ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/desk", label: "Live desk" },
  { href: "/replay", label: "Backtest" },
] as const;

const BASE = "rounded px-2 py-1 sm:px-3";

export function Nav() {
  const path = usePathname();
  return (
    <nav className="flex flex-wrap gap-1 text-sm sm:ml-auto" aria-label="Views">
      {ITEMS.map((i) => {
        const active = i.href === "/" ? path === "/" : path.startsWith(i.href);
        return (
          <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}
            className={`${BASE} ${active ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{i.label}</Link>
        );
      })}
      <a href={PROOF_URL} target="_blank" rel="noreferrer" className={`${BASE} text-muted hover:text-text`}>
        Proofs<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </nav>
  );
}
