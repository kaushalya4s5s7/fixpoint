import { loadFont as loadSora } from "@remotion/google-fonts/Sora";
import { loadFont as loadGeist } from "@remotion/google-fonts/Geist";
import { loadFont as loadGeistMono } from "@remotion/google-fonts/GeistMono";

/** Same tokens as the landing page: paper white, navy ink, one cobalt accent for the fixed rate. */
export const C = {
  paper: "#ffffff",
  panel: "#f7f8fa",
  raised: "#eef1f5",
  rule: "#e1e5ec",
  ink: "#0e1726",
  muted: "#566275",
  faint: "#8b95a5",
  primary: "#1d3fd8",
  primaryDeep: "#142ea8",
  slate: "#64748b",
  good: "#0a7f35",
  critical: "#c42b30",
  warn: "#a86400",
};

export const F = {
  display: loadSora("normal", { weights: ["500", "600", "700"], subsets: ["latin"] }).fontFamily,
  sans: loadGeist("normal", { weights: ["400", "500", "600"], subsets: ["latin"] }).fontFamily,
  mono: loadGeistMono("normal", { weights: ["400", "500"], subsets: ["latin"] }).fontFamily,
};

export const FPS = 30;
export const W = 1920;
export const H = 1080;
/** Silence before the narration starts in each scene, and after it ends. */
export const LEAD = 0.5;
export const TAIL = 0.9;
/** Cross-scene transition length, in frames. */
export const XFADE = 14;
