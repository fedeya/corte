import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema } from "effect"
import { packageName } from "../packages/core/src/internal/package-name.ts"
import { services } from "./support.ts"

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String }))

// What the CLI and the docs site print is the name npm has corte by, and the name examples import.
it.effect("names corte's package as its manifest does", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const manifest = yield* Schema.decodeEffect(Manifest)(
      yield* fs.readFileString(new URL("../packages/corte/package.json", import.meta.url).pathname),
    )
    expect(packageName).toBe(manifest.name)
  }).pipe(Effect.provide(services)),
)
