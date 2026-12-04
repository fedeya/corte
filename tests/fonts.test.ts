import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { fileURLToPath } from "node:url"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets, Scene } from "corte"
import { fonts, mono, resvg } from "./support.ts"
import * as Metrics from "../packages/core/src/text/metrics.ts"

const line = (family?: string) =>
  Scene.frame(
    { width: 320, height: 80 },
    Scene.group([
      Scene.rect({ x: 0, y: 0, width: 320, height: 80, fill: "#000000" }),
      Scene.text(
        { x: 10, y: 55, fontSize: 40, fill: "#FFFFFF", ...(family === undefined ? {} : { family }) },
        "iiiiiiii",
      ),
    ]),
  )

it.effect("sets text in an extra font and rejects undeclared ones", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const proportional = yield* look(line())
    const monospaced = yield* look(line(mono.family))
    expect(monospaced.svg).toContain('font-family="JetBrains Mono" font-weight="500"')
    // Eight narrow glyphs take far more room in a monospaced face.
    expect(monospaced.inkColumns().at(-1) ?? 0).toBeGreaterThan((proportional.inkColumns().at(-1) ?? 0) + 60)

    const error = yield* Effect.flip(look(line("Comic Sans")))
    expect(error).toMatchObject({ _tag: "MissingAsset", kind: "font", key: "Comic Sans" })
    expect(error.message).toBe('Font "Comic Sans" is not declared in the composition assets')
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("names fonts by any key: the SVG names the face the file holds", () =>
  Effect.gen(function* () {
    // "Heading" isn't the file's family; renderers match JetBrains Mono, weight 500, all the same.
    const aliased = yield* resvg({ fonts: { Body: inter, Heading: mono.path }, defaultFont: "Body" })
    const heading = yield* aliased.look(line("Heading"))
    expect(heading.svg).toContain('font-family="JetBrains Mono" font-weight="500"')
    expect(heading.svg).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="320" height="80" viewBox="0 0 320 80" font-family="Inter" font-weight="600">',
    )
    const { look } = yield* resvg()
    const named = yield* look(line(mono.family))
    expect(heading.inkColumns()).toEqual(named.inkColumns())

    const { files } = yield* Assets.fonts(fonts)
    expect(files.map(({ key, face }) => [key, face])).toEqual([
      ["Inter", { family: "Inter", weight: 600, style: "normal" }],
      ["JetBrains Mono", { family: "JetBrains Mono", weight: 500, style: "normal" }],
    ])
    const twice = yield* Effect.flip(Assets.fonts({ fonts: { A: inter, B: inter }, defaultFont: "A" }))
    expect(twice.reason).toMatchObject({ _tag: "SameFaceError", first: "A", second: "B" })
    expect(twice.message).toBe('"A" and "B" are the same face (Inter 600 normal); declare it once')
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("needs a default among several fonts and checks image ids and formats", () =>
  Effect.gen(function* () {
    const load = (options: Assets.Options) => Effect.flip(Assets.load(options, { fps: 30, width: 320 }))
    const several = yield* load({ fonts: { Inter: inter, [mono.family]: mono.path } })
    expect(several.reason).toMatchObject({ _tag: "NoDefaultFontError", fonts: ["Inter", "JetBrains Mono"] })
    expect(several.message).toBe('Name the defaultFont among "Inter", "JetBrains Mono"')
    const unknown = yield* load({ fonts: { Inter: inter }, defaultFont: "Helvetica" })
    expect(unknown.reason).toMatchObject({ _tag: "UnknownDefaultFontError", font: "Helvetica", fonts: ["Inter"] })
    expect(unknown.message).toBe('The defaultFont "Helvetica" is not one of assets.fonts: "Inter"')
    const badId = yield* load({ fonts: { Inter: inter }, images: [Assets.image("wave art", inter)] })
    expect(badId.reason).toMatchObject({ _tag: "InvalidAssetNameError", kind: "image", key: "wave art" })
    const notAnImage = yield* load({ fonts: { Inter: inter }, images: [Assets.image("wave", inter)] })
    expect(notAnImage.reason).toMatchObject({ _tag: "NotAnImageError", asset: "wave" })
    expect(notAnImage.message).toContain("must be a PNG, JPEG, WebP, GIF or SVG")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("tells a font's missing characters from its character map, past those corte measures", () =>
  Effect.gen(function* () {
    const bytes = yield* (yield* FileSystem.FileSystem).readFile(fileURLToPath(inter))
    const metrics = yield* Metrics.parse(bytes, "Inter")
    // Cyrillic, which corte doesn't measure, is in Inter; Japanese and emoji aren't. Spaces and an
    // emoji's joiner draw nothing either way.
    expect(Metrics.missing(metrics, "Жук 映画 🎬‍✓")).toEqual(["映", "画", "🎬"])
    // A variation selector picks how the character before it is drawn: it needs no glyph of its own.
    expect(Metrics.missing(metrics, "✓\uFE0F ✓\uFE0E")).toEqual([])
  }).pipe(Effect.provide(BunServices.layer)),
)
