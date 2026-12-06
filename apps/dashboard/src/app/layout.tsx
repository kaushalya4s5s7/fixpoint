import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Nav } from "@/components/Nav";
import "./globals.css";

const sans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["400", "500", "600"] });
const mono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Fixpoint",
  description: "A funding-rate swap desk on Hedera testnet, run by three agents that refuse what they should refuse.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} antialiased`}>
      <body className="min-h-screen">
        <header className="flex items-center gap-6 border-b border-rule px-4 py-3 sm:px-6">
          <span className="text-lg font-semibold tracking-tight">Fixpoint</span>
          <span className="hidden text-sm text-muted sm:inline">HBAR funding-rate swaps on Hedera testnet</span>
          <Nav />
        </header>
        {children}
      </body>
    </html>
  );
}
