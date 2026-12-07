import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { packageName } from "../packages/core/src/internal/package-name.ts"
import { services } from "./support.ts"

const Named = Schema.fromJsonString(Schema.Struct({ name: Schema.String }))
const Workspaces = Schema.fromJsonString(Schema.Struct({ workspaces: Schema.Array(Schema.String) }))

const root = new URL("..", import.meta.url).pathname

// What the CLI and the docs site print is the name npm has corte by, and the name examples import.
it.effect("names corte's package as its manifest does", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const manifest = yield* Schema.decodeEffect(Named)(
      yield* fs.readFileString(new URL("../packages/corte/package.json", import.meta.url).pathname),
    )
    expect(packageName).toBe(manifest.name)
  }).pipe(Effect.provide(services)),
)

// Changesets refuses a changeset for a package the workspace doesn't have, and the Release
// workflow's `bun run version` with it: a rename has to reach the changesets too.
it.effect("bumps only packages the workspace has, in every changeset", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { workspaces } = yield* Schema.decodeEffect(Workspaces)(
      yield* fs.readFileString(path.join(root, "package.json")),
    )
    const names = new Set<string>()
    for (const pattern of workspaces) {
      const parent = path.join(root, pattern.replace(/\/\*$/, ""))
      for (const entry of yield* fs.readDirectory(parent)) {
        const manifest = path.join(parent, entry, "package.json")
        if (yield* fs.exists(manifest)) {
          names.add((yield* Schema.decodeEffect(Named)(yield* fs.readFileString(manifest))).name)
        }
      }
    }
    const changesets = path.join(root, ".changeset")
    const unknown: Array<string> = []
    for (const file of yield* fs.readDirectory(changesets)) {
      if (!file.endsWith(".md") || file === "README.md") continue
      // The front matter: a line `"name": bump` for each package the changeset bumps.
      const [, front = ""] = (yield* fs.readFileString(path.join(changesets, file))).split(/^---$/m)
      for (const [, name = ""] of front.matchAll(/^\s*["']?([^"':\s]+)["']?\s*:/gm)) {
        if (!names.has(name)) unknown.push(`${file} bumps ${name}`)
      }
    }
    expect(unknown).toEqual([])
  }).pipe(Effect.provide(services)),
)
