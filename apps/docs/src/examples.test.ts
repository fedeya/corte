import { expect, it } from "@effect/vitest"
import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path, Schema } from "effect"
import { ManifestJson } from "../../../scripts/examples.ts"
import { examplesData } from "../examples.ts"
import type { ExamplesData } from "./examples.ts"

// A repository with one example film, and out/examples as `bun run examples` leaves it when asked.
const repository = (rendered: boolean) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "corte-examples-" })
    yield* fs.makeDirectory(path.join(root, "examples/features"), { recursive: true })
    yield* fs.writeFileString(
      path.join(root, "examples/features/Harbor.ts"),
      'import { Film } from "corte-video"\n\n// Two lighthouses at dusk.\nexport default Film.entry(film)\n',
    )
    yield* fs.writeFileString(
      path.join(root, "examples/features/Pier.ts"),
      'import { Film } from "corte-video"\n\n// A pier at night.\nexport default Film.entry(film)\n',
    )
    if (rendered) {
      yield* fs.makeDirectory(path.join(root, "out/examples"), { recursive: true })
      const manifest = yield* Schema.encodeEffect(ManifestJson)({
        films: [
          {
            path: "examples/features/Harbor.ts",
            group: "features",
            name: "Harbor",
            summary: "Two lighthouses at dusk.",
            outcome: {
              _tag: "Rendered",
              video: "features/Harbor.mp4",
              poster: "features/Harbor.jpg",
              width: 960,
              height: 540,
              fps: 30,
              seconds: 4,
              sound: false,
            },
          },
          {
            path: "examples/features/Pier.ts",
            group: "features",
            name: "Pier",
            summary: "A pier at night.",
            outcome: { _tag: "Failed", message: "voice:kokoro not installed", log: "logs/features/Pier.log" },
          },
        ],
      })
      yield* fs.writeFileString(path.join(root, "out/examples/examples.json"), manifest)
    }
    return root
  })

const states = (data: ExamplesData) => data.films.map((film) => [film.name, film.state._tag])

it.effect("plays what out/examples holds while the dev server serves the site", () =>
  Effect.gen(function* () {
    const data = yield* examplesData(yield* repository(true), true)
    expect(data.local).toBe(true)
    expect(states(data)).toEqual([
      ["Harbor", "Playable"],
      ["Pier", "Failed"],
    ])
    expect(data.films[0]).toMatchObject({
      summary: "Two lighthouses at dusk.",
      command: "bun run examples --only features/Harbor.ts",
      state: { video: "/examples-media/features/Harbor.mp4", poster: "/examples-media/features/Harbor.jpg" },
    })
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("lists every film with its command, and plays none, in a build", () =>
  Effect.gen(function* () {
    const data = yield* examplesData(yield* repository(true), false)
    expect(data.local).toBe(false)
    expect(states(data)).toEqual([
      ["Harbor", "Unrendered"],
      ["Pier", "Unrendered"],
    ])
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("lists every film with its command before anything is rendered", () =>
  Effect.gen(function* () {
    const data = yield* examplesData(yield* repository(false), true)
    expect(data.local).toBe(false)
    expect(states(data)).toEqual([
      ["Harbor", "Unrendered"],
      ["Pier", "Unrendered"],
    ])
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
