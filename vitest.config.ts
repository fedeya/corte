import { defineConfig } from "vitest/config"

import { TimedShards } from "./scripts/test-shards.ts"

// The site's tests sit beside its components, as Effect UI's guides put a Story next to its component.
export default defineConfig({
  test: { include: ["tests/**/*.test.ts", "apps/docs/src/**/*.test.ts"], sequence: { sequencer: TimedShards } },
})
