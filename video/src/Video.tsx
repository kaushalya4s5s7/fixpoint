import { type ReactNode } from "react";
import { AbsoluteFill, interpolate, Sequence, staticFile, useVideoConfig } from "remotion";
import { Audio } from "@remotion/media";
import { linearTiming, TransitionSeries, type TransitionPresentation, type TransitionPresentationComponentProps } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Backdrop, Captions, SceneProvider, TIMING } from "./lib";
import { FPS, LEAD, TAIL, XFADE } from "./theme";
import type { SceneId } from "./script";
import { Open, Problem, Title } from "./scenes/Opening";
import { Failed, October } from "./scenes/October";
import { Agents, Idea, Rule } from "./scenes/Product";
import { Attacks, Backtest, Close, Cosign, Verify } from "./scenes/Proof";

/** A 45° wipe, the same angle as the hatching on the site: the next scene is revealed along a diagonal edge. */
const DiagonalWipe = ({ children, presentationDirection, presentationProgress }: TransitionPresentationComponentProps<Record<string, never>>) => {
  if (presentationDirection === "exiting") return <AbsoluteFill>{children}</AbsoluteFill>;
  const p = presentationProgress;
  // A band sweeping from left to right; its edge slants 45°.
  const x = interpolate(p, [0, 1], [-1080, 1920]);
  const full = `polygon(-2000px 0, ${x + 1080 + 40}px 0, ${x + 40}px 1080px, -2000px 1080px)`;
  return <AbsoluteFill style={{ clipPath: p >= 1 ? undefined : full }}>{children}</AbsoluteFill>;
};
const wipe = { component: DiagonalWipe, props: {} } as TransitionPresentation<Record<string, unknown>>;

const SCENES: { id: SceneId; el: ReactNode; t: "fade" | "wipe" }[] = [
  { id: "open", el: <Open />, t: "fade" },
  { id: "title", el: <Title />, t: "fade" },
  { id: "problem", el: <Problem />, t: "wipe" },
  { id: "october", el: <October />, t: "wipe" },
  { id: "failed", el: <Failed />, t: "fade" },
  { id: "idea", el: <Idea />, t: "wipe" },
  { id: "agents", el: <Agents />, t: "wipe" },
  { id: "rule", el: <Rule />, t: "fade" },
  { id: "attacks", el: <Attacks />, t: "wipe" },
  { id: "cosign", el: <Cosign />, t: "fade" },
  { id: "backtest", el: <Backtest />, t: "wipe" },
  { id: "verify", el: <Verify />, t: "wipe" },
  { id: "close", el: <Close />, t: "fade" },
];

/** Frames for one scene: lead-in silence, the narration, a tail, plus the transition overlap into the next scene. */
export const sceneFrames = (id: SceneId) => Math.round((LEAD + (TIMING[id]?.dur ?? 5) + TAIL) * FPS) + XFADE;
export const totalFrames = () => SCENES.reduce((a, s) => a + sceneFrames(s.id), 0) - XFADE * (SCENES.length - 1);

export const FixpointDemo = () => {
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: "#fff" }}>
      <TransitionSeries>
        {SCENES.flatMap((s, i) => {
          const seq = (
            <TransitionSeries.Sequence key={s.id} name={s.id} durationInFrames={sceneFrames(s.id)}>
              <SceneProvider id={s.id}>
                <Backdrop />
                {s.el}
                {TIMING[s.id]?.audio && (
                  <Sequence from={Math.round(LEAD * fps)} name={`vo-${s.id}`}>
                    <Audio src={staticFile(`vo/${s.id}.mp3`)} />
                  </Sequence>
                )}
                <Captions id={s.id} />
              </SceneProvider>
            </TransitionSeries.Sequence>
          );
          if (i === SCENES.length - 1) return [seq];
          return [seq, (
            <TransitionSeries.Transition key={`${s.id}-x`}
              presentation={(SCENES[i + 1]!.t === "wipe" ? wipe : fade()) as TransitionPresentation<Record<string, unknown>>}
              timing={linearTiming({ durationInFrames: XFADE })} />
          )];
        })}
      </TransitionSeries>
      {/* A quiet ambient bed: fades in, sits low under the voice, fades out with the last frame. */}
      <Audio src={staticFile("music.mp3")}
        volume={(f) => interpolate(f, [0, 2 * fps, durationInFrames - 3 * fps, durationInFrames], [0, 0.32, 0.32, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} />
    </AbsoluteFill>
  );
};
