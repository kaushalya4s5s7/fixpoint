import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@fixpoint/shared"],          // workspace TS sources, no build step
  serverExternalPackages: ["@hashgraph/sdk"],
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."), // monorepo: trace workspace files on Vercel
  // Next 16 template defaults. cacheComponents is left off on purpose: the plan's routes use the
  // `dynamic` route segment config ("force-dynamic" / "force-static"), which Cache Components removes.
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};
export default config;
