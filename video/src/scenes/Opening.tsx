import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, F } from "../theme";
import { FadeIn, Label, MaskUp, Mark, pct, prog, useCue, WordsIn } from "../lib";

/* Scene 1. 6 Dec 2026, 08:37 UTC: +5.6 %. By 11:56 UTC: −9.9 %. The number falls through the zero line. */
export const Open = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const tFall = cue("by noon", 7);
  const fall = prog(frame, tFall, 46, undefined);
  const v = interpolate(fall, [0, 1], [0.056, -0.099]);
  const ZERO = 560;
  const y = interpolate(fall, [0, 1], [ZERO - 300, ZERO + 40]);
  const neg = v < 0;
  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 120 }}>
        <FadeIn start={4}><Label>6 December 2026, HBAR perpetual funding rate (annualised)</Label></FadeIn>
        <FadeIn start={cue("eight", 1)} style={{ marginTop: 14 }}>
          <span style={{ fontFamily: F.mono, fontSize: 44, color: C.muted }}>
            {frame < tFall + 20 ? "08:37 UTC" : "11:56 UTC"}
          </span>
        </FadeIn>
      </div>

      {/* The zero line. */}
      <div style={{ position: "absolute", left: 160, right: 160, top: ZERO, height: 2, background: C.ink, scale: `${prog(frame, 8, 30)} 1`, transformOrigin: "0 0" }} />
      <div style={{ position: "absolute", left: 160, top: ZERO + 14, fontFamily: F.mono, fontSize: 26, color: C.faint, opacity: prog(frame, 20) }}>0%</div>

      <div style={{ position: "absolute", left: 150, top: y, opacity: prog(frame, cue("paying", 3), 20) }}>
        <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 250, letterSpacing: "-0.04em", color: neg ? C.critical : C.ink, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{pct(v)}</span>
      </div>

      <div style={{ position: "absolute", right: 200, top: 300, textAlign: "right" }}>
        <MaskUp start={cue("same day", 10)}><div style={{ fontFamily: F.display, fontSize: 84, fontWeight: 600 }}>Same day.</div></MaskUp>
        <MaskUp start={cue("same coin", 11)}><div style={{ fontFamily: F.display, fontSize: 84, fontWeight: 600, color: C.muted }}>Same coin.</div></MaskUp>
      </div>

      <div style={{ position: "absolute", right: 200, top: 650, width: 760 }}>
        <WordsIn text="Now imagine that number is your income." start={cue("now imagine", 13)} stagger={4}
          style={{ fontFamily: F.display, fontSize: 60, fontWeight: 500, justifyContent: "flex-end", textAlign: "right", lineHeight: 1.2 }}
          wordStyle={(i) => (i >= 5 ? { color: C.primary } : undefined)} />
      </div>
    </AbsoluteFill>
  );
};

/* Scene 2. The mark draws itself; the name and the promise. */
export const Title = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const lock = cue("lock", 2.5);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", fontFamily: F.display, color: C.ink }}>
      <div style={{ display: "flex", alignItems: "center", gap: 48 }}>
        <Mark size={190} p={prog(frame, 0, 50, undefined)} />
        <MaskUp start={22} dur={24}><div style={{ fontSize: 190, fontWeight: 600, letterSpacing: "-0.045em", lineHeight: 1 }}>Fixpoint</div></MaskUp>
      </div>
      <div style={{ marginTop: 56, position: "relative" }}>
        <WordsIn text="Lock in a fixed HBAR funding rate." start={lock - 6} stagger={3} style={{ fontSize: 64, fontWeight: 500, justifyContent: "center" }} />
        <div style={{ position: "absolute", left: 0, bottom: -16, height: 6, width: "100%", background: C.primary, scale: `${prog(frame, lock + 14, 26)} 1`, transformOrigin: "0 0" }} />
      </div>
    </AbsoluteFill>
  );
};

/* Scene 3. Venues disagree at the same moment; and nothing on Hedera fixes a rate. */
export const Problem = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const L = 260, R = 1660, lo = -0.25, hi = 0.15;
  const X = (v: number) => L + ((v - lo) / (hi - lo)) * (R - L);
  const LINE_Y = 470;
  const tB = cue("bybit", 9), tH = cue("hyperliquid", 11), tGap = tH + 40;
  const tHedera = cue("and on hedera", 15), tFloat = cue("everything floats", 19);
  const marker = (v: number, name: string, t: number, up: boolean) => {
    const p = prog(frame, t, 20);
    return (
      <div style={{ position: "absolute", left: X(v), top: LINE_Y, opacity: p }}>
        <div style={{ position: "absolute", left: -11, top: -11, width: 22, height: 22, background: v < 0 ? C.critical : C.slate, rotate: "45deg", scale: `${p}` }} />
        <div style={{ position: "absolute", left: -1, top: up ? -120 : 20, width: 2, height: 100, background: C.rule }} />
        <div style={{ position: "absolute", top: up ? -210 : 130, left: -200, width: 400, textAlign: "center", translate: `0 ${(1 - p) * (up ? -20 : 20)}px` }}>
          <div style={{ fontFamily: F.sans, fontSize: 30, color: C.muted }}>{name}</div>
          <div style={{ fontFamily: F.display, fontSize: 64, fontWeight: 600, color: v < 0 ? C.critical : C.ink }}>{pct(v)}</div>
        </div>
      </div>
    );
  };
  const gap = prog(frame, tGap, 24);
  const floatT = Math.max(0, frame - tFloat);
  const chips = ["Staking", "Lending", "LP fees"];
  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 100, width: 1500 }}>
        <WordsIn text="Funding is what perpetual traders pay each other to keep prices in line." start={6} stagger={2}
          style={{ fontFamily: F.display, fontSize: 52, fontWeight: 500 }} />
        <FadeIn start={cue("even at", 7)} style={{ marginTop: 14 }}><Label>Same moment, 6 Dec 2026. Same coin. Different venues.</Label></FadeIn>
      </div>

      <div style={{ opacity: 1 - prog(frame, tHedera - 10, 16) }}>
        <div style={{ position: "absolute", left: L, top: LINE_Y, width: R - L, height: 2, background: C.ink, scale: `${prog(frame, cue("even at", 7), 30)} 1`, transformOrigin: "0 0" }} />
        {[-0.2, -0.1, 0, 0.1].map((t) => (
          <div key={t} style={{ position: "absolute", left: X(t) - 40, top: LINE_Y + 14, width: 80, textAlign: "center", fontFamily: F.mono, fontSize: 22, color: C.faint, opacity: prog(frame, cue("even at", 7) + 10) }}>
            {t === 0 ? "0%" : pct(t, 0)}
          </div>
        ))}
        {marker(-0.196, "Bybit", tB, false)}
        {marker(0.11, "Hyperliquid", tH, false)}
        {/* The gap between them. */}
        <div style={{ position: "absolute", left: X(-0.196), top: LINE_Y - 70, width: (X(0.11) - X(-0.196)) * gap, height: 24, borderLeft: `2px solid ${C.ink}`, borderRight: gap > 0.98 ? `2px solid ${C.ink}` : undefined, borderTop: `2px solid ${C.ink}`, opacity: gap }} />
        <div style={{ position: "absolute", left: (X(-0.196) + X(0.11)) / 2 - 300, width: 600, top: LINE_Y - 130, textAlign: "center", fontFamily: F.display, fontSize: 40, fontWeight: 600, opacity: gap }}>
          30.6 points apart
        </div>
      </div>

      <div style={{ position: "absolute", left: 160, right: 160, top: 400, display: "flex", gap: 28, alignItems: "stretch" }}>
        {chips.map((c, i) => {
          const p = prog(frame, tHedera + 10 + i * 6, 18);
          const bob = Math.sin((floatT + i * 11) / 9) * 7 * prog(frame, tFloat, 20);
          return (
            <div key={c} style={{ flex: 1, padding: "26px 30px", border: `1px solid ${C.rule}`, background: C.paper, opacity: p, translate: `0 ${(1 - p) * 30 + bob}px` }}>
              <svg width="120" height="34" viewBox="0 0 120 34"><path d={`M0 17 Q15 ${4 + i * 3} 30 17 T60 17 T90 17 T120 17`} fill="none" stroke={C.slate} strokeWidth="3" /></svg>
              <div style={{ fontFamily: F.display, fontSize: 42, fontWeight: 600, marginTop: 10 }}>{c}</div>
              <div style={{ fontSize: 28, color: C.muted }}>floating</div>
            </div>
          );
        })}
        {(() => {
          const p = prog(frame, tHedera + 34, 18);
          return (
            <div style={{ flex: 1, padding: "26px 30px", border: `2px dashed ${C.primary}`, opacity: p, translate: `0 ${(1 - p) * 30}px` }}>
              <svg width="120" height="34" viewBox="0 0 120 34"><path d="M0 17 H120" stroke={C.primary} strokeWidth="4" strokeDasharray="8 8" /></svg>
              <div style={{ fontFamily: F.display, fontSize: 42, fontWeight: 600, marginTop: 10, color: C.primary }}>A fixed rate</div>
              <div style={{ fontSize: 28, color: C.muted }}>nothing on Hedera</div>
            </div>
          );
        })()}
      </div>
    </AbsoluteFill>
  );
};

