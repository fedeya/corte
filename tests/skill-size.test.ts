import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { BunServices } from "@effect/platform-bun"

// The corte skill is what an agent reads before every film, whole. It says how a film is written;
// the API is in `corte docs`, read from the TSDoc. A feature documents itself there, so the skill
// only grows when the way a film is written changes: past this, something it holds belongs in a
// TSDoc or in one of the references an agent opens when it needs it.
const most = 20_000

it.effect("keeps the corte skill, which an agent reads whole, under its budget", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const skill = path.resolve(import.meta.dirname, "../skills/corte/SKILL.md")
    const bytes = new TextEncoder().encode(yield* fs.readFileString(skill)).length
    expect(bytes, `skills/corte/SKILL.md is ${bytes} bytes, over ${most}`).toBeLessThanOrEqual(most)
  }).pipe(Effect.provide(BunServices.layer)),
)
