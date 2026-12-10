import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      { test: { name: "core", include: ["packages/core/test/**/*.test.ts"] } },
      { test: { name: "cli", include: ["packages/cli/test/**/*.test.ts"] } },
      { test: { name: "skia", include: ["packages/skia/test/**/*.test.ts"] } },
      { test: { name: "corte", include: ["packages/corte/test/**/*.test.ts"] } },
      { test: { name: "docs", include: ["apps/docs/src/**/*.test.ts"] } },
      { test: { name: "workspace", include: ["tests/**/*.test.ts"] } },
    ],
  },
})
