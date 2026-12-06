import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import timingJson from "./vo-timing.json";
import { C, F, LEAD } from "./theme";
import type { SceneId } from "./script";

type Word = { w: string; s: number; e: number };
export const TIMING = timingJson as Record<SceneId, { dur: number; words: Word[]; audio: boolean }>;

/* ───────────── timing ───────────── */

const SceneCtx = createContext<SceneId>("open");
export const SceneProvider = ({ id, children }: { id: SceneId; children: ReactNode }) => (
  <SceneCtx.Provider value={id}>{children}</SceneCtx.Provider>
);

const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9%.-]/g, "").replace(/[.-]+$/, "");

/**
 * Frame (scene-relative) at which a phrase starts being spoken. `phrase` is matched word by word against the
 * narration; `nth` picks a later occurrence. Falls back to `fallback` seconds if the phrase isn't found.
 */
export function useCue() {
  const id = useContext(SceneCtx);
  const { fps } = useVideoConfig();
  const words = TIMING[id]?.words ?? [];
  const toks = words.map((w) => norm(w.w));
  return (phrase: string, fallback = 0, nth = 1, edge: "s" | "e" = "s") => {
    const p = phrase.split(/\s+/).map(norm);
    let seen = 0;
    for (let i = 0; i + p.length <= toks.length; i++) {
      if (p.every((q, k) => toks[i + k] === q || toks[i + k]!.startsWith(q))) {
        if (++seen === nth) {
          const t = edge === "s" ? words[i]!.s : words[i + p.length - 1]!.e;
          return Math.round((LEAD + t) * fps);
        }
      }
    }
    return Math.round((LEAD + fallback) * fps);
  };
}

export const EASE = Easing.bezier(0.16, 1, 0.3, 1);
export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
/** 0 → 1 from `start` over `dur` frames, eased. */
export const prog = (frame: number, start: number, dur = 18, easing = EASE) =>
  interpolate(frame, [start, start + dur], [0, 1], { ...clamp, easing });

/* ───────────── backdrop ───────────── */

/** White paper, a slowly drifting construction grid, and 45° hatched rails down both sides. */
export const Backdrop = ({ grid = true }: { grid?: boolean }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      {grid && (
        <AbsoluteFill
          style={{
            backgroundImage: `linear-gradient(${C.rule} 1px, transparent 1px), linear-gradient(90deg, ${C.rule} 1px, transparent 1px)`,
            backgroundSize: "64px 64px",
            backgroundPosition: `${-frame * 0.25}px ${-frame * 0.12}px`,
            opacity: 0.55,
            maskImage: "radial-gradient(ellipse 75% 70% at 60% 45%, #000 20%, transparent 78%)",
          }}
        />
      )}
      {[0, 1].map((side) => (
        <div
          key={side}
          style={{
            position: "absolute", top: 0, bottom: 0, width: 36, [side ? "right" : "left"]: 0,
            [side ? "borderLeft" : "borderRight"]: `1px solid ${C.rule}`,
            backgroundImage: `repeating-linear-gradient(135deg, ${C.rule} 0 1.5px, transparent 1.5px 12px)`,
            backgroundPosition: `0 ${frame * 0.6}px`,
          }}
        />
      ))}
    </AbsoluteFill>
  );
};

/* ───────────── text ───────────── */

/** Words rise and sharpen into place, one after another. */
export const WordsIn = ({
  text, start, stagger = 3, dur = 16, style, wordStyle, color,
}: { text: string; start: number; stagger?: number; dur?: number; style?: CSSProperties; wordStyle?: (i: number, w: string) => CSSProperties | undefined; color?: string }) => {
  const frame = useCurrentFrame();
  const words = text.split(" ");
  return (
    <div style={{ display: "flex", flexWrap: "wrap", columnGap: "0.26em", color, ...style }}>
      {words.map((w, i) => {
        const p = prog(frame, start + i * stagger, dur);
        return (
          <span key={i} style={{ display: "inline-block", opacity: p, translate: `0 ${(1 - p) * 0.45}em`, filter: `blur(${(1 - p) * 8}px)`, ...wordStyle?.(i, w) }}>
            {w}
          </span>
        );
      })}
    </div>
  );
};

/** A line that slides up from behind a mask. */
export const MaskUp = ({ children, start, dur = 20, style }: { children: ReactNode; start: number; dur?: number; style?: CSSProperties }) => {
  const frame = useCurrentFrame();
  const p = prog(frame, start, dur);
  return (
    <div style={{ overflow: "hidden", paddingBottom: "0.08em", ...style }}>
      <div style={{ translate: `0 ${(1 - p) * 110}%`, opacity: p > 0 ? 1 : 0 }}>{children}</div>
    </div>
  );
};

export const FadeIn = ({ children, start, dur = 16, y = 24, style }: { children: ReactNode; start: number; dur?: number; y?: number; style?: CSSProperties }) => {
  const frame = useCurrentFrame();
  const p = prog(frame, start, dur);
  return <div style={{ opacity: p, translate: `0 ${(1 - p) * y}px`, ...style }}>{children}</div>;
};

/** A number that counts from `from` to `to`. */
export const Count = ({ from, to, start, dur = 30, fmt, style }: { from: number; to: number; start: number; dur?: number; fmt: (v: number) => string; style?: CSSProperties }) => {
  const frame = useCurrentFrame();
  const v = interpolate(frame, [start, start + dur], [from, to], { ...clamp, easing: Easing.bezier(0.33, 0, 0.2, 1) });
  return <span style={{ fontVariantNumeric: "tabular-nums", ...style }}>{fmt(v)}</span>;
};

export const pct = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`;

/** Small label above a block of content. Sentence case, quiet. */
export const Label = ({ children, color = C.muted, style }: { children: ReactNode; color?: string; style?: CSSProperties }) => (
  <div style={{ fontFamily: F.sans, fontSize: 30, color, fontWeight: 500, ...style }}>{children}</div>
);

/* ───────────── captions ───────────── */

/** The narration as captions: one sentence at a time, the spoken word in ink, the rest faint. */
export const Captions = ({ id }: { id: SceneId }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = TIMING[id]?.words ?? [];
  if (!words.length) return null;
  const t = frame / fps - LEAD;
  // Split into sentences.
  const sentences: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) { cur.push(w); if (/[.?!]$/.test(w.w)) { sentences.push(cur); cur = []; } }
  if (cur.length) sentences.push(cur);
  // Long sentences are split into chunks of at most 12 words so captions stay on one or two lines.
  const chunks = sentences.flatMap((s) => {
    const out: Word[][] = [];
    for (let i = 0; i < s.length; i += 12) out.push(s.slice(i, i + 12));
    return out;
  });
  const active = chunks.find((c) => t >= c[0]!.s - 0.15 && t <= c[c.length - 1]!.e + 0.35);
  if (!active) return null;
  const a = interpolate(t, [active[0]!.s - 0.15, active[0]!.s + 0.05], [0, 1], clamp);
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 26, display: "flex", justifyContent: "center", opacity: a }}>
      <div style={{ maxWidth: 1380, padding: "8px 22px", background: "rgba(255,255,255,0.9)", border: `1px solid ${C.rule}`, fontFamily: F.sans, fontSize: 30, lineHeight: 1.35, textAlign: "center" }}>
        {active.map((w, i) => (
          <span key={i} style={{ color: t >= w.s ? C.ink : C.faint }}>{w.w}{i < active.length - 1 ? " " : ""}</span>
        ))}
      </div>
    </div>
  );
};

/* ───────────── screenshots ───────────── */

/**
 * A real screenshot in a browser frame. It eases from the full page into `focus` (a rect in source pixels of a
 * 1920x1080 capture) and can draw a highlight box over `mark`.
 */
export const Shot = ({
  src, url, start, focusAt, focus, mark, markAt, width = 1200, style, tilt = 0,
}: {
  src: string; url: string; start: number; focusAt?: number; focus?: [number, number, number];
  mark?: [number, number, number, number]; markAt?: number; width?: number; style?: CSSProperties; tilt?: number;
}) => {
  const frame = useCurrentFrame();
  const appear = prog(frame, start, 22);
  const z = focus && focusAt !== undefined ? prog(frame, focusAt, 40, Easing.bezier(0.45, 0, 0.2, 1)) : 0;
  // The visible source rectangle moves from the whole page (0, 0, 1920 wide) to the focus rect.
  const [fx, fy, fw] = focus ?? [0, 0, 1920];
  const vx = fx * z, vy = fy * z, vw = 1920 + (fw - 1920) * z;
  const s = width / vw;
  const zoom = 1920 / vw;
  const viewH = (1080 * width) / 1920;
  const m = markAt !== undefined ? prog(frame, markAt, 18) : 0;
  return (
    <div style={{ width, opacity: appear, translate: `0 ${(1 - appear) * 40}px`, rotate: `${tilt * (1 - appear)}deg`, boxShadow: "0 30px 80px rgba(14,23,38,0.16), 0 0 0 1px rgba(14,23,38,0.08)", background: C.paper, ...style }}>
      <div style={{ height: 44, display: "flex", alignItems: "center", gap: 10, padding: "0 16px", borderBottom: `1px solid ${C.rule}`, background: C.panel }}>
        {[0, 1, 2].map((i) => <div key={i} style={{ width: 12, height: 12, borderRadius: 6, background: C.rule }} />)}
        <div style={{ marginLeft: 14, flex: 1, height: 26, background: C.paper, border: `1px solid ${C.rule}`, borderRadius: 4, fontFamily: F.mono, fontSize: 15, color: C.muted, display: "flex", alignItems: "center", padding: "0 10px", overflow: "hidden", whiteSpace: "nowrap" }}>{url}</div>
      </div>
      <div style={{ position: "relative", width, height: viewH, overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "0 0", translate: `${-vx * s}px ${-vy * s}px`, scale: `${s}` }}>
          <Img src={staticFile(src)} style={{ width: 1920, height: 1080, display: "block" }} />
          {mark && (
            <div style={{
              position: "absolute", left: mark[0] - 8, top: mark[1] - 6, width: (mark[2] + 16) * m, height: mark[3] + 12,
              border: `${3 / zoom}px solid ${C.primary}`, background: "rgba(29,63,216,0.08)", opacity: m > 0 ? 1 : 0,
            }} />
          )}
        </div>
      </div>
    </div>
  );
};

/* ───────────── marks ───────────── */

/** "Refused" stamp: drops in, overshoots slightly, settles. */
export const Stamp = ({ start, label = "Refused", color = C.good, style }: { start: number; label?: string; color?: string; style?: CSSProperties }) => {
  const frame = useCurrentFrame();
  const p = prog(frame, start, 14, Easing.bezier(0.2, 1.6, 0.4, 1));
  return (
    <div style={{
      display: "inline-flex", alignItems: "center", gap: 14, padding: "10px 22px", border: `3px solid ${color}`, color,
      fontFamily: F.display, fontWeight: 600, fontSize: 40, background: "rgba(255,255,255,0.92)",
      opacity: interpolate(frame, [start, start + 4], [0, 1], clamp), scale: `${1.6 - 0.6 * p}`, rotate: "-4deg", ...style,
    }}>
      <svg width="34" height="34" viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke={color} strokeWidth="3" /></svg>
      {label}
    </div>
  );
};

/** The Fixpoint mark: a square, a jagged floating line, a cobalt fixed line. `p` 0 → 1 draws it. */
export const Mark = ({ size = 120, p = 1 }: { size?: number; p?: number }) => {
  const sq = interpolate(p, [0, 0.4], [0, 1], clamp);
  const fl = interpolate(p, [0.25, 0.7], [0, 1], clamp);
  const fx = interpolate(p, [0.6, 1], [0, 1], clamp);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="1" y="1" width="22" height="22" fill="none" stroke={C.ink} strokeWidth="1.2" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - sq} />
      <path d="M4 18 L9 10 L13 15 L20 5" fill="none" stroke={C.slate} strokeWidth="1.2" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - fl} />
      <path d="M4 12 H20" stroke={C.primary} strokeWidth="2.2" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - fx} />
    </svg>
  );
};

/** Corner registration ticks around a box, like a technical drawing. */
export const Ticks = ({ color = C.ink, size = 22 }: { color?: string; size?: number }) => (
  <>
    <div style={{ position: "absolute", left: -1, top: -1, width: size, height: size, borderLeft: `2px solid ${color}`, borderTop: `2px solid ${color}` }} />
    <div style={{ position: "absolute", right: -1, bottom: -1, width: size, height: size, borderRight: `2px solid ${color}`, borderBottom: `2px solid ${color}` }} />
  </>
);
