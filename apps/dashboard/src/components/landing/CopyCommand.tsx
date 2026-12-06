"use client";
import { useEffect, useRef, useState } from "react";

/** A shell command in a code block, with a Copy button that reports what happened. */
export function CopyCommand({ command, note }: { command: string; note: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(command); setState("copied"); }
    catch { setState("failed"); }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2500);
  }
  return (
    <div className="min-w-0">
      <div className="flex items-stretch overflow-hidden rounded-md border border-rule bg-panel">
        <pre className="num min-w-0 flex-1 overflow-x-auto px-4 py-3 text-sm text-text"><code><span aria-hidden="true" className="select-none text-faint">$ </span>{command}</code></pre>
        <button type="button" onClick={copy}
          className="shrink-0 border-l border-rule px-4 text-sm text-muted hover:bg-raised hover:text-text">
          {state === "copied" ? "Copied" : state === "failed" ? "Select it" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">{note}</p>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? `Copied ${command}` : state === "failed" ? "Copy failed. Select the command and copy it by hand." : ""}
      </span>
    </div>
  );
}
