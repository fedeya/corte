import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path } from "effect"
import { readReference } from "./reference-files.ts"
import { versionedLink } from "./routes.ts"

const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

/** A `docs.json` as a release ships it, `inside` and `types` included, written to a temporary file. */
const shipped = (text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "docs.json")
    yield* fs.writeFileString(file, text)
    return file
  })

describe("a version's reference", () => {
  it.effect("reads the modules a release's docs.json has, its TSDoc as Markdown", () =>
    Effect.gen(function* () {
      const file = yield* shipped(
        JSON.stringify({
          corte: "0.2.1",
          modules: [
            {
              name: "Space",
              group: "authoring",
              summary: "3D worlds. See [the guide](/docs/3d).",
              categories: [
                {
                  name: "constructors",
                  entries: [
                    { name: "box", kind: "function", signature: "box(): Mesh", doc: "A box.", inside: "box#0" },
                  ],
                },
              ],
            },
          ],
          types: { "box#0": [] },
        }),
      )
      const { version, modules } = yield* readReference(file)
      expect(version).toBe("0.2.1")
      expect(modules.map(({ slug, name, group }) => [slug, name, group])).toEqual([["space", "Space", "authoring"]])
      expect(modules[0]?.summary.blocks[0]?._tag).toBe("Paragraph")
      expect(modules[0]?.categories[0]?.entries[0]?.doc.blocks[0]?._tag).toBe("Paragraph")
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  it.effect("names the file it can't read", () =>
    Effect.gen(function* () {
      const file = yield* shipped(JSON.stringify({ modules: [] }))
      const error = yield* Effect.flip(readReference(file))
      expect(error.message).toContain(`${file} isn't the docs.json the site reads`)
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  it("keeps a next page's links in the next version", () => {
    expect(versionedLink("/docs/3d/gpu#state", "next")).toBe("/next/docs/3d/gpu#state")
    expect(versionedLink("/api/space", "next")).toBe("/next/api/space")
    expect(versionedLink("/features", "next")).toBe("/features")
    expect(versionedLink("/docs/3d", "released")).toBe("/docs/3d")
  })
})
