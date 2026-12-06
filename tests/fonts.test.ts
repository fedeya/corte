import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer } from "effect"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { inter } from "../examples/hello-video/settings.ts"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Assets, GoogleFonts, Rasterizer, Scene, Skia, Video } from "corte"
import { fonts, google, mono, resvg, services, withCache } from "./support.ts"
import * as Metrics from "../packages/core/src/text/metrics.ts"

const line = (family?: string) =>
  Scene.Frame({
    width: 320,
    height: 80,
    root: Scene.Group({
      children: [
        Scene.Rect({ x: 0, y: 0, width: 320, height: 80, fill: "#000000" }),
        Scene.Text({
          x: 10,
          y: 55,
          fontSize: 40,
          fill: "#FFFFFF",
          ...(family === undefined ? {} : { family }),
          text: "iiiiiiii",
        }),
      ],
    }),
  })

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
  }).pipe(Effect.provide(services)),
)

it.effect("names fonts by any key: the SVG names the face the file holds", () =>
  Effect.gen(function* () {
    // "Heading" isn't the file's family; renderers match JetBrains Mono, weight 500, all the same.
    const aliased = yield* resvg({ fonts: [Assets.font("Body", inter), Assets.font("Heading", mono.path)] })
    const heading = yield* aliased.look(line("Heading"))
    expect(heading.svg).toContain('font-family="JetBrains Mono" font-weight="500"')
    expect(heading.svg).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="320" height="80" viewBox="0 0 320 80" font-family="Inter" font-weight="600">',
    )
    const { look } = yield* resvg()
    const named = yield* look(line(mono.family))
    expect(heading.inkColumns()).toEqual(named.inkColumns())

    const { files } = yield* Assets.fonts(fonts)
    expect(files.map(({ name, face }) => [name, face])).toEqual([
      ["Inter", { family: "Inter", weight: 600, style: "normal" }],
      ["JetBrains Mono", { family: "JetBrains Mono", weight: 500, style: "normal" }],
    ])
    const twice = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("A", inter), Assets.font("B", inter)] }))
    expect(twice.reason).toMatchObject({ _tag: "SameFaceError", first: "A", second: "B" })
    expect(twice.message).toBe('"A" and "B" are the same face (Inter 600 normal); declare it once')
  }).pipe(Effect.provide(services)),
)

it.effect("draws a film without text with no font offline, and names the text and the SVG that need one", () =>
  withCache(
    Effect.gen(function* () {
      // Offline, with nothing cached, the default Inter isn't there: the film loads without a font.
      const { look } = yield* resvg({})
      const blank = yield* look(
        Scene.Frame({
          width: 40,
          height: 20,
          root: Scene.Group({ children: [Scene.Rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" })] }),
        }),
      )
      expect(blank.at(20, 10)).toEqual([255, 0, 0])
      expect(blank.svg).not.toContain("font-family")

      const error = yield* Effect.flip(look(line()))
      expect(error).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1", text: "iiiiiiii" })
      expect(error.message).toMatch(
        /^Text "iiiiiiii" at r\.1 has no font: assets\.fonts declares none, and Google's Inter, which it would be set in, didn't download \(.*tests run offline.*\)\. Connect once to download Inter, or declare a font$/,
      )

      // Text in a layer is named where it is in the frame, not in the layer's own.
      const layered = yield* Effect.flip(
        look(
          Scene.Frame({
            width: 320,
            height: 80,
            root: Scene.Group({
              children: [
                Scene.Rect({ x: 0, y: 0, width: 320, height: 80, fill: "#000000" }),
                { _tag: "Group", layer: {}, children: [line().root.children[1] ?? Scene.Group({ children: [] })] },
              ],
            }),
          }),
        ),
      )
      expect(layered).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1.0", text: "iiiiiiii" })

      // Faded out, as a label before it fades in, text shows nothing and needs no font, in lines or
      // along a curve: the frame draws as `corte check` reads it.
      const hidden = { x: 0, y: 10, fontSize: 12, fill: "#FFFFFF", opacity: 0 }
      const faded = yield* look(
        Scene.Frame({
          width: 40,
          height: 20,
          root: Scene.Group({
            children: [
              Scene.Rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" }),
              Scene.Text({ ...hidden, text: "hidden" }),
              Scene.TextPath({ ...hidden, path: { d: "M0 10 L40 10" }, text: "hidden" }),
              // Under a mask that lets nothing through, as one faded out, it shows nothing either.
              Scene.Group({
                mask: [Scene.Rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FFFFFF", opacity: 0 })],
                children: [Scene.Text({ ...hidden, opacity: 1, text: "masked" })],
              }),
              // A layer is drawn apart before the frame is, so it's passed by there too: faded out, under
              // a mask that lets nothing through, or clipped away by the groups around it.
              Scene.Group({ layer: {}, opacity: 0, children: [Scene.Text({ ...hidden, opacity: 1, text: "layer" })] }),
              Scene.Group({
                mask: [],
                children: [
                  Scene.Group({ layer: {}, children: [Scene.Text({ ...hidden, opacity: 1, text: "layer" })] }),
                ],
              }),
              Scene.Group({
                clip: { x: 0, y: 0, width: 20, height: 20 },
                children: [
                  Scene.Group({
                    layer: {},
                    clip: { x: 30, y: 0, width: 10, height: 20 },
                    children: [Scene.Text({ ...hidden, opacity: 1, text: "layer" })],
                  }),
                ],
              }),
            ],
          }),
        }),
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
      expect(loaded.fonts).toMatchObject({ families: {} })
      expect(loaded.fonts.unavailable).toContain("tests run offline")
      const sign = yield* Effect.flip(Assets.load({ images: [Assets.image("sign", `${directory}/sign.svg`)] }, format))
      expect(sign.reason).toMatchObject({ _tag: "NoFontsError", asset: "sign", path: `${directory}/sign.svg` })
      expect(sign.message).toBe(
        `The SVG "sign" (${directory}/sign.svg) draws text, and there is no font to set it in: connect once to download Google's Inter, declare a font, or export its text as paths`,
      )
      // Text in a CDATA section, what looks like a comment in one included, and text in an SVG
      // embedded in another beside a shape, need a font too.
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
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "unwraps a WOFF2 into corte's cache once, and sets it as the font it holds; refuses a WOFF, saying what to use",
  () =>
    withCache(
      Effect.gen(function* () {
        const woff2 = new URL("./fixtures/JetBrainsMono-Medium.woff2", import.meta.url)
        const options = { fonts: [Assets.font("Inter", inter), Assets.font("Web", woff2)] }
        const first = yield* Assets.fonts(options)
        expect(first.files[1]?.face).toEqual({ family: "JetBrains Mono", weight: 500, style: "normal" })
        expect(first.files[1]?.path).toMatch(/fonts\/woff2\/[0-9a-f]{64}\.ttf$/)
        // Read from the cache the second time: the same file.
        const again = yield* Assets.fonts(options)
        expect(again.files[1]?.path).toBe(first.files[1]?.path)
        // Set as the TrueType it was made from is.
        const web = yield* resvg(options)
        const ttf = yield* resvg({ fonts: [Assets.font("Inter", inter), Assets.font("Web", mono.path)] })
        expect((yield* web.look(line("Web"))).inkColumns()).toEqual((yield* ttf.look(line("Web"))).inkColumns())

        const fs = yield* FileSystem.FileSystem
        const folder = yield* fs.makeTempDirectoryScoped()
        yield* fs.writeFile(`${folder}/Old.woff`, new TextEncoder().encode("wOFF\u0000\u0001\u0000\u0000"))
        const old = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Old", `${folder}/Old.woff`)] }))
        expect(old.reason).toMatchObject({ _tag: "NotAFontError", problem: "Woff" })
        expect(old.message).toContain("it's WOFF, which corte doesn't unwrap: use the TTF or OTF it was made from")
        yield* fs.writeFile(`${folder}/Broken.woff2`, new TextEncoder().encode("wOF2 and nothing a font holds"))
        const broken = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Broken", `${folder}/Broken.woff2`)] }))
        expect(broken.reason).toMatchObject({ _tag: "NotAFontError", problem: "Malformed" })
      }),
    ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("sets text in Google's Inter when a film declares no font, downloaded once into corte's cache", () =>
  withCache(
    Effect.gen(function* () {
      // The first load downloads it; the second reads it from the cache, offline.
      const first = yield* Assets.fonts({}).pipe(Effect.provide(google({ "Inter 400": inter })))
      expect(first.fonts.defaultFamily).toBe("Inter")
      expect(first.files.map(({ name, face }) => [name, face])).toEqual([
        ["Inter", { family: "Inter", weight: 600, style: "normal" }],
      ])
      expect(first.files[0]?.path).toMatch(/fonts\/google\/Inter\/400\.ttf$/)
      const again = yield* Assets.fonts({})
      expect(again.files.map(({ path }) => path)).toEqual(first.files.map(({ path }) => path))
      const { look } = yield* resvg({})
      const declared = yield* resvg({ fonts: [Assets.font("Inter", inter)] })
      expect((yield* look(line())).inkColumns()).toEqual((yield* declared.look(line())).inkColumns())
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("gives up on a Google that never answers, and loads a film that declares no font without one", () =>
  withCache(
    Effect.gen(function* () {
      const silent = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.never),
      )
      // The load reads the cache on the real file system before it asks Google, so the test clock
      // moves on, a second at a time, until it ends.
      const ticking = Effect.forever(
        TestClock.adjust("1 second").pipe(Effect.andThen(TestClock.withLive(Effect.sleep("1 millis")))),
      )
      const { fonts } = yield* Effect.raceFirst(Assets.fonts({}).pipe(Effect.provide(silent)), ticking)
      expect(fonts.families).toEqual({})
      expect(fonts.unavailable).toContain("no answer in 15 seconds")
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("makes Google faces by family, names them by weight and slant, and says when one won't download", () =>
  withCache(
    Effect.gen(function* () {
      const bold = new URL("../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url)
      const Google = google({ "Inter 600": inter, "Inter 700": bold, "JetBrains Mono 500 italic": mono.path })
      expect([
        GoogleFonts.Inter().name,
        GoogleFonts.Inter({ weight: 700 }).name,
        GoogleFonts.Inter({ weight: 700, style: "italic" }).name,
        GoogleFonts.Arimo({ weight: 700, name: "Arial" }).name,
      ]).toEqual(["Inter", "Inter 700", "Inter 700 italic", "Arial"])
      const Body = GoogleFonts.Inter({ weight: 600 })
      const Bold = GoogleFonts.Inter({ weight: 700 })
      const Slanted = GoogleFonts.JetBrains_Mono({ weight: 500, style: "italic" })
      // The same face declared twice is one; the order says which is the default.
      const { fonts, files } = yield* Assets.fonts({
        fonts: [Body, Bold, Slanted, GoogleFonts.Inter({ weight: 600 })],
      }).pipe(Effect.provide(Google))
      expect(fonts.defaultFamily).toBe("Inter 600")
      expect(files.map(({ name, face }) => [name, face.weight])).toEqual([
        ["Inter 600", 600],
        ["Inter 700", 700],
        ["JetBrains Mono 500 italic", 500],
      ])
      // Another file under a name a face holds is a mistake.
      const taken = yield* Effect.flip(Assets.fonts({ fonts: [Body, Assets.font("Inter 600", mono.path)] }))
      expect(taken.reason).toMatchObject({
        _tag: "AssetNameTakenError",
        key: "Inter 600",
        first: "font",
        second: "font",
      })
      // A face neither cached nor downloadable fails the load, naming it.
      const offline = yield* Effect.flip(Assets.fonts({ fonts: [GoogleFonts.Lora({ weight: 500, style: "italic" })] }))
      expect(offline.reason).toMatchObject({
        _tag: "FontDownloadError",
        asset: "Lora 500 italic",
        family: "Lora",
        weight: 500,
        style: "italic",
        url: "https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,500",
      })
      expect(offline.message).toBe(
        `Cannot download the Google font "Lora 500 italic" (Lora 500 italic) from https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,500: connect once to keep it in corte's cache, or declare a file with Assets.font`,
      )
      // A weight Google doesn't serve fails as plainly.
      const unserved = yield* Effect.flip(
        Assets.fonts({ fonts: [GoogleFonts.Inter({ weight: 300 })] }).pipe(Effect.provide(Google)),
      )
      expect(unserved.reason).toMatchObject({ _tag: "FontDownloadError", asset: "Inter 300", status: 400 })
      expect(unserved.message).toBe(
        `Google doesn't serve the font "Inter 300" (Inter 300): https://fonts.googleapis.com/css2?family=Inter:wght@300 answered 400. Pick a weight and style its family has, or declare a file with Assets.font`,
      )
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("sets text in a face by value, a label's or a stretch's own", () =>
  Effect.gen(function* () {
    // @ts-expect-error a weight Inter doesn't have
    GoogleFonts.Inter({ weight: 950 })
    // @ts-expect-error Press Start 2P has no italic
    GoogleFonts.Press_Start_2P({ style: "italic" })
    // @ts-expect-error Buda has no 400, so it needs its weight
    GoogleFonts.Buda()
    const Body = Assets.font("Body", inter)
    // @ts-expect-error fonts are a list of faces, not keys
    const record: Assets.Options = { fonts: { Body: inter } }
    expect(record).toBeDefined()
    // @ts-expect-error a face is a value, not a name
    expect(Video.textWidth({ families: {} }, "a", 10, "Body")).toBe(0)
    expect(Body.name).toBe("Body")
  }),
)

it.effect("takes the first font as the default, one face per name, and checks image ids and formats", () =>
  Effect.gen(function* () {
    const format = { fps: 30, width: 320 }
    const load = (options: Assets.Options) => Effect.flip(Assets.load(options, format))
    const several = yield* Assets.load(
      { fonts: [Assets.font(mono.family, mono.path), Assets.font("Inter", inter)] },
      format,
    )
    expect(several.fonts.defaultFamily).toBe("JetBrains Mono")
    const twice = yield* Assets.fonts({ fonts: [Assets.font("Inter", inter), Assets.font("Inter", inter)] })
    expect(twice.files.map(({ name }) => name)).toEqual(["Inter"])
    const taken = yield* Effect.flip(
      Assets.fonts({ fonts: [Assets.font("Inter", inter), Assets.font("Inter", mono.path)] }),
    )
    expect(taken.reason).toMatchObject({ _tag: "AssetNameTakenError", key: "Inter", first: "font", second: "font" })
    const badId = yield* load({ fonts: [Assets.font("Inter", inter)], images: [Assets.image("wave art", inter)] })
    expect(badId.reason).toMatchObject({ _tag: "InvalidAssetNameError", kind: "image", key: "wave art" })
    const notAnImage = yield* load({ fonts: [Assets.font("Inter", inter)], images: [Assets.image("wave", inter)] })
    expect(notAnImage.reason).toMatchObject({ _tag: "NotAnImageError", asset: "wave" })
    expect(notAnImage.message).toContain("must be a PNG, JPEG, WebP, GIF or SVG")
  }).pipe(Effect.provide(services)),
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
  }).pipe(Effect.provide(services)),
)

const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("draws a film without text with no font on Skia too", () =>
  withCache(
    Effect.gen(function* () {
      const loaded = yield* Assets.load({}, { fps: 30, width: 40 })
      const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
      const canvas = yield* skia.prepare(loaded)
      const frame = Scene.Frame({
        width: 40,
        height: 20,
        root: Scene.Group({ children: [Scene.Rect({ x: 0, y: 0, width: 40, height: 20, fill: "#FF0000" })] }),
      })
      const rgba = yield* canvas.rgba(frame)
      expect([...rgba.subarray((10 * 40 + 20) * 4, (10 * 40 + 20) * 4 + 3)]).toEqual([255, 0, 0])
      const error = yield* Effect.flip(canvas.rgba(Scene.Frame({ width: 40, height: 20, root: line().root })))
      expect(error).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1" })
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)
