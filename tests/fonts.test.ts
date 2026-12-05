import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets, Rasterizer, Scene, Skia } from "corte"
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

it.effect("draws a film without text with no font, and names the text and the SVG that need one", () =>
  Effect.gen(function* () {
    // A default font needs fonts to choose it from.
    // @ts-expect-error: `defaultFont` without `fonts`
    const alone: Assets.Options = { defaultFont: "Inter" }
    expect(alone).toEqual({ defaultFont: "Inter" })
    const { look } = yield* resvg({})
    const blank = yield* look(
      Scene.frame(
        { width: 40, height: 20 },
        Scene.group([Scene.rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" })]),
      ),
    )
    expect(blank.at(20, 10)).toEqual([255, 0, 0])
    expect(blank.svg).not.toContain("font-family")

    const error = yield* Effect.flip(look(line()))
    expect(error).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1", text: "iiiiiiii" })
    expect(error.message).toBe(
      'Text "iiiiiiii" at r.1 names no font, and assets.fonts declares none: declare the font to set it in',
    )

    // Text in a layer is named where it is in the frame, not in the layer's own.
    const layered = yield* Effect.flip(
      look(
        Scene.frame(
          { width: 320, height: 80 },
          Scene.group([
            Scene.rect({ x: 0, y: 0, width: 320, height: 80, fill: "#000000" }),
            { kind: "group", layer: {}, children: [line().root.children[1] ?? Scene.group([])] },
          ]),
        ),
      ),
    )
    expect(layered).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1.0", text: "iiiiiiii" })

    // Faded out, as a label before it fades in, text shows nothing and needs no font, in lines or
    // along a curve: the frame draws as `corte check` reads it.
    const hidden = { x: 0, y: 10, fontSize: 12, fill: "#FFFFFF", opacity: 0 }
    const faded = yield* look(
      Scene.frame(
        { width: 40, height: 20 },
        Scene.group([
          Scene.rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" }),
          Scene.text(hidden, "hidden"),
          Scene.text({ ...hidden, path: { d: "M0 10 L40 10" } }, "hidden"),
          // Under a mask that lets nothing through, as one faded out, it shows nothing either.
          {
            kind: "group",
            mask: [Scene.rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FFFFFF", opacity: 0 })],
            children: [Scene.text({ ...hidden, opacity: 1 }, "masked")],
          },
          // A layer is drawn apart before the frame is, so it's passed by there too: faded out, under
          // a mask that lets nothing through, or clipped away by the groups around it.
          { kind: "group", layer: {}, opacity: 0, children: [Scene.text({ ...hidden, opacity: 1 }, "layer")] },
          {
            kind: "group",
            mask: [],
            children: [{ kind: "group", layer: {}, children: [Scene.text({ ...hidden, opacity: 1 }, "layer")] }],
          },
          {
            kind: "group",
            clip: { x: 0, y: 0, width: 20, height: 20 },
            children: [
              {
                kind: "group",
                layer: {},
                clip: { x: 30, y: 0, width: 10, height: 20 },
                children: [Scene.text({ ...hidden, opacity: 1 }, "layer")],
              },
            ],
          },
        ]),
      ),
    )
    expect(faded.at(20, 10)).toEqual([255, 0, 0])

    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const svg = (body: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20">${body}</svg>`
    yield* fs.writeFileString(`${directory}/dot.svg`, svg('<circle cx="10" cy="10" r="5" fill="#00FF00"/>'))
    yield* fs.writeFileString(`${directory}/sign.svg`, svg('<text x="0" y="15">Open</text>'))
    // Text commented out, or with nothing in it, sets nothing.
    yield* fs.writeFileString(
      `${directory}/quiet.svg`,
      svg('<!-- <text x="0" y="15">Open</text> --><text x="0" y="15"> </text><text/><circle cx="5" cy="5" r="2"/>'),
    )
    const format = { fps: 30, width: 320 }
    const loaded = yield* Assets.load(
      { images: [Assets.image("dot", `${directory}/dot.svg`), Assets.image("quiet", `${directory}/quiet.svg`)] },
      format,
    )
    expect(loaded.fonts).toEqual({ families: {} })
    const sign = yield* Effect.flip(Assets.load({ images: [Assets.image("sign", `${directory}/sign.svg`)] }, format))
    expect(sign.reason).toMatchObject({ _tag: "NoFontsError", asset: "sign", path: `${directory}/sign.svg` })
    expect(sign.message).toBe(
      `The SVG "sign" (${directory}/sign.svg) draws text, and assets.fonts declares no font to set it in: declare one, or export its text as paths`,
    )
    // Text in a CDATA section, what looks like a comment in one included, and text in an SVG embedded
    // in another beside a shape, need a font too.
    yield* fs.writeFileString(`${directory}/cdata.svg`, svg('<text x="0" y="15"><![CDATA[Open]]></text>'))
    yield* fs.writeFileString(
      `${directory}/remark.svg`,
      svg('<rect width="40" height="20"/><text x="0" y="15"><![CDATA[<!--Open-->]]></text>'),
    )
    const inner = Buffer.from(svg('<text x="0" y="15">Open</text>')).toString("base64")
    yield* fs.writeFileString(
      `${directory}/nested.svg`,
      svg(
        `<rect width="40" height="20" fill="#FF0000"/><image width="40" height="20" href="data:image/svg+xml;base64,${inner}"/>`,
      ),
    )
    // A `>` in a quoted attribute doesn't end the tag.
    yield* fs.writeFileString(
      `${directory}/quoted.svg`,
      svg('<rect width="40" height="20"/><text x="0" y="15" data-note="a>b">Open</text>'),
    )
    // Text defined once and drawn with a <use>, as an icon set draws its labels.
    yield* fs.writeFileString(
      `${directory}/used.svg`,
      svg('<defs><text id="label" x="0" y="15">Open</text></defs><rect width="40" height="20"/><use href="#label"/>'),
    )
    // A rule that hides every rect doesn't hide text.
    yield* fs.writeFileString(
      `${directory}/typed.svg`,
      svg('<style>rect { display: none }</style><text x="0" y="15">Open</text><circle cx="5" cy="5" r="2"/>'),
    )
    // A span painted where the text around it isn't.
    yield* fs.writeFileString(
      `${directory}/spanned.svg`,
      svg('<text x="0" y="15" fill="none"><tspan fill="#000000">Open</tspan></text><circle cx="5" cy="5" r="2"/>'),
    )
    // A rule for text that shows what a rule for its class hides.
    yield* fs.writeFileString(
      `${directory}/restored.svg`,
      svg(
        "<style>.label { display: none } text.label { display: inline }</style>" +
          '<text class="label" x="0" y="15">Open</text><circle cx="5" cy="5" r="2"/>',
      ),
    )
    for (const name of ["cdata", "remark", "nested", "quoted", "used", "typed", "spanned", "restored"]) {
      const error = yield* Effect.flip(
        Assets.load({ images: [Assets.image(name, `${directory}/${name}.svg`)] }, format),
      )
      expect(error.reason).toMatchObject({ _tag: "NoFontsError", asset: name })
    }
    // A CDATA section with nothing in it, or only markup-looking characters outside a <text>, sets nothing.
    yield* fs.writeFileString(
      `${directory}/blank.svg`,
      svg(
        '<style><![CDATA[ <text>rule</text> ]]></style><text x="0" y="15"><![CDATA[]]></text><text data-note="a>b"/><circle cx="5" cy="5" r="2"/>',
      ),
    )
    yield* Assets.load({ images: [Assets.image("blank", `${directory}/blank.svg`)] }, format)
    // Text the SVG never draws, defined and not used, or hidden by an attribute or by CSS, sets nothing.
    yield* fs.writeFileString(
      `${directory}/hidden.svg`,
      svg(
        '<style>.off { display: none }</style><defs><text id="unused">Unused</text></defs>' +
          '<text x="0" y="15" display="none">Hidden</text><g display="none"><text y="15">Hidden</text></g>' +
          '<text class="off" y="15">Hidden</text><text y="15" style="fill: red; display: none">Hidden</text>' +
          '<rect width="40" height="20"/>',
      ),
    )
    yield* Assets.load({ images: [Assets.image("hidden", `${directory}/hidden.svg`)] }, format)
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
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

const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("draws a film without text with no font on Skia too", () =>
  Effect.gen(function* () {
    const loaded = yield* Assets.load({}, { fps: 30, width: 40 })
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    const canvas = yield* skia.prepare(loaded)
    const frame = Scene.frame(
      { width: 40, height: 20 },
      Scene.group([Scene.rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" })]),
    )
    const rgba = yield* canvas.rgba(frame)
    expect([...rgba.subarray((10 * 40 + 20) * 4, (10 * 40 + 20) * 4 + 3)]).toEqual([255, 0, 0])
    const error = yield* Effect.flip(canvas.rgba(Scene.frame({ width: 40, height: 20 }, line().root)))
    expect(error).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1" })
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
