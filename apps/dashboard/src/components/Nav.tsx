"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PROOF_URL } from "@/lib/site";

const ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/desk", label: "Live desk" },
  { href: "/replay", label: "Backtest" },
] as const;

const BASE = "relative px-2 py-1.5 sm:px-3";

export function Nav() {
  const path = usePathname();
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm sm:ml-auto" aria-label="Views">
      {ITEMS.map((i) => {
        const active = i.href === "/" ? path === "/" : path.startsWith(i.href);
        return (
          <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}
            className={`${BASE} rounded ${active ? "text-text after:absolute after:inset-x-2 after:-bottom-[13px] after:h-0.5 after:bg-primary sm:after:inset-x-3" : "text-muted hover:text-text"}`}>
            {i.label}
          </Link>
        );
      })}
      <a href={PROOF_URL} target="_blank" rel="noreferrer" className={`${BASE} rounded text-muted hover:text-text`}>
        Proofs<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </nav>
  );
}
