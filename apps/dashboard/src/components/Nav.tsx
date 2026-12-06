"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [{ href: "/", label: "Live" }, { href: "/replay", label: "Replay" }] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav className="ml-auto flex gap-1 text-sm" aria-label="Views">
      {ITEMS.map((i) => {
        const active = i.href === "/" ? path === "/" : path.startsWith(i.href);
        return (
          <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}
            className={`rounded px-3 py-1 ${active ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{i.label}</Link>
        );
      })}
    </nav>
  );
}
