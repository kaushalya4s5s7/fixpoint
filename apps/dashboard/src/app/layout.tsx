import type { Metadata } from "next";
import { Geist, Geist_Mono, Sora } from "next/font/google";
import Link from "next/link";
import { Nav } from "@/components/Nav";
import "./globals.css";

const sans = Geist({ variable: "--font-geist", subsets: ["latin"], weight: ["400", "500", "600"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], weight: ["400", "500"] });
/** Display headlines only: a geometric face for a desk built on lines and levels. */
const display = Sora({ variable: "--font-sora", subsets: ["latin"], weight: ["500", "600"] });

export const metadata: Metadata = {
  title: "Fixpoint",
  description: "A funding-rate swap desk on Hedera testnet, run by three agents that refuse what they should refuse.",
};

/** The mark: a flat line (fixed) crossing a diagonal (floating) inside a square. */
function Mark() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4 18 L9 10 L13 15 L20 5" fill="none" stroke="var(--color-series-1)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M4 12 H20" stroke="var(--color-primary)" strokeWidth="2.5" />
    </svg>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${display.variable} antialiased`}>
      <body className="min-h-screen">
        <header className="sticky top-0 z-20 border-b border-rule bg-ink/85 backdrop-blur">
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5 rounded">
              <Mark />
              <span className="font-display text-lg font-semibold tracking-tight">Fixpoint</span>
            </Link>
            <span className="hidden border-l border-rule pl-4 text-sm text-muted lg:inline">HBAR funding-rate swaps on Hedera testnet</span>
            <Nav />
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
