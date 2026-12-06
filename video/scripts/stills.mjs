// Renders still frames of FixpointDemo for review: node scripts/stills.mjs <outDir> name:frame [name:frame ...]
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import path from "node:path";
const [out, ...pairs] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const composition = await selectComposition({ serveUrl, id: "FixpointDemo" });
for (const p of pairs) {
  const [name, frame] = p.split(":");
  await renderStill({ composition, serveUrl, frame: Number(frame), output: `${out}/${name}.png` });
  console.log("still", name, frame);
}
