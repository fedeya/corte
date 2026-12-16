import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path } from "effect"
import { brokenLinks, readGuideFiles } from "./guide-files.ts"
import { headingId } from "./markdown.ts"

const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

const page = (title: string, order: number, body = "") =>
  `---\ntitle: ${title}\nsummary: ${title}, in a sentence.\norder: ${order}\n---\n\n${body}\n`

/** A folder of guides, written to a temporary directory for the test. */
const folder = (files: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped()
    for (const [name, text] of Object.entries(files)) {
      yield* fs.makeDirectory(path.dirname(path.join(root, name)), { recursive: true })
      yield* fs.writeFileString(path.join(root, name), text)
    }
    return root
  })

describe("guide files", () => {
  it.effect("reads sections in order, each section's guides after its page", () =>
    Effect.gen(function* () {
      const root = yield* folder({
        "start.md": page("Start", 1),
        "3d/index.md": page("3D", 2),
        "3d/lights.md": page("Lights", 2),
        "3d/world.md": page("The world", 1),
        "upgrading.md": page("Upgrading", 3),
      })
      const guides = yield* readGuideFiles(root)
      expect(guides.map(({ slug, kind, section }) => [slug, kind, section])).toEqual([
        ["start", "guide", null],
        ["3d", "section", null],
        ["3d/world", "guide", "3d"],
        ["3d/lights", "guide", "3d"],
        ["upgrading", "guide", null],
      ])
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  it.effect("refuses a section without its page, and a guide two folders deep", () =>
    Effect.gen(function* () {
      const orphan = yield* folder({ "3d/world.md": page("The world", 1) })
      const missing = yield* Effect.flip(readGuideFiles(orphan))
      expect(missing.message).toContain("has no index.md")
      const deep = yield* folder({ "3d/index.md": page("3D", 1), "3d/more/world.md": page("The world", 1) })
      const nested = yield* Effect.flip(readGuideFiles(deep))
      expect(nested.message).toContain("one folder of it")
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  it.effect("finds links to guides, headings and modules that aren't there", () =>
    Effect.gen(function* () {
      const root = yield* folder({
        "3d/index.md": page("3D", 1, "See [the world](/docs/3d/world#what-s-in-it)."),
        "3d/world.md": page(
          "The world",
          1,
          [
            "## What's in it",
            "",
            "[Lights](/docs/3d/lights), [fog](/docs/3d/world#fog), [Space](/api/space), [Spaces](/api/spaces),",
            "[up](#what-s-in-it) and [elsewhere](https://example.com/docs/x).",
          ].join("\n"),
        ),
      })
      const broken = brokenLinks(yield* readGuideFiles(root), ["space"])
      expect(broken).toHaveLength(3)
      expect(broken[0]).toContain("there's no guide /docs/3d/lights")
      expect(broken[1]).toContain("no heading with that anchor; it has #what-s-in-it")
      expect(broken[2]).toContain("the API has no module spaces")
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  it("anchors a heading by its words", () => {
    expect(headingId("What's new")).toBe("what-s-new")
    expect(headingId("corte check")).toBe("corte-check")
    expect(headingId("Bodies that fall, hit and stack")).toBe("bodies-that-fall-hit-and-stack")
  })
})
