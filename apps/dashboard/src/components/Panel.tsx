import type { ReactNode } from "react";

export function Panel({ title, aside, children, className = "", id }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`flex min-w-0 scroll-mt-4 flex-col gap-3 rounded-md border border-rule bg-panel p-4 ${className}`} aria-label={title}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside && <div className="text-xs text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** A small arrow-out link to the public mirror-node record behind a number. Every number on the desk gets one. */
export function RecordLink({ href, label = "mirror record" }: { href: string; label?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" title={label} aria-label={label}
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-faint hover:text-series-1">
      <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true"><path d="M4.5 2.5H9.5V7.5M9.5 2.5 3 9" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
    </a>
  );
}

type Tone = "neutral" | "good" | "critical" | "warn" | "serious" | "calm";
const TONES: Record<Tone, string> = {
  neutral: "border-rule text-muted",
  good: "border-good/60 bg-good/15 text-good",
  critical: "border-critical/70 bg-critical/20 text-critical",
  warn: "border-warn/60 bg-warn/10 text-warn",
  serious: "border-serious/60 bg-serious/10 text-serious",
  calm: "border-calm/50 bg-calm/10 text-calm",
};
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export function Stat({ label, children, href }: { label: string; children: ReactNode; href?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted">{label}</div>
      <div className="num flex items-center gap-1 text-sm">{children}{href && <RecordLink href={href} />}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}
