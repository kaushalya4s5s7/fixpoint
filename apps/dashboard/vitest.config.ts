import path from "node:path";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": path.join(import.meta.dirname, "src"), "server-only": path.join(import.meta.dirname, "test/stubs/server-only.ts") } },
  test: { include: ["test/**/*.test.ts"] },
});
