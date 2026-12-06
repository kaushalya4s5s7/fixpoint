import "server-only";
import { loadConfig, loadEnvFiles, type Config } from "@fixpoint/shared";

export const isMock = () => process.env.MOCK === "1";
let cached: Config<"dashboard"> | null = null;
export function cfg(): Config<"dashboard"> {
  if (!cached) { loadEnvFiles(); cached = loadConfig("dashboard"); }
  return cached;
}
