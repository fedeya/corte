import { defineConfig } from "vitest/config"

// A test's time limit is there to stop one that hangs, not to measure it. CI's runners take three
// to five times as long as a laptop does, so Vitest's 5 s fails there a test that takes one second
// here (#412): the limit is sized for the runners. A test that needs longer says so itself.
const testTimeout = 30_000

const project = (name: string, include: string) => ({ test: { name, include: [include], testTimeout } })

export default defineConfig({
  test: {
    projects: [
      project("shapes", "packages/shapes/test/**/*.test.ts"),
      project("audio", "packages/audio/test/**/*.test.ts"),
      project("assets", "packages/assets/test/**/*.test.ts"),
      project("core", "packages/core/test/**/*.test.ts"),
      project("effects", "packages/effects/test/**/*.test.ts"),
      project("space", "packages/space/test/**/*.test.ts"),
      project("geometry", "packages/geometry/test/**/*.test.ts"),
      project("rigging", "packages/rigging/test/**/*.test.ts"),
      project("motion", "packages/motion/test/**/*.test.ts"),
      project("physics", "packages/physics/test/**/*.test.ts"),
      project("runtime", "packages/runtime/test/**/*.test.ts"),
      project("speech", "packages/speech/test/**/*.test.ts"),
      project("kit", "packages/kit/test/**/*.test.ts"),
      project("cli", "packages/cli/test/**/*.test.ts"),
      project("skia", "packages/skia/test/**/*.test.ts"),
      project("corte", "packages/corte/test/**/*.test.ts"),
      project("docs", "apps/docs/src/**/*.test.ts"),
      project("workspace", "tests/**/*.test.ts"),
    ],
  },
})
