import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Scene, Text, Video } from "corte-video"
import {
  fontLine,
  fonts,
  google,
  Inter,
  Mono,
  mono,
  services,
  skia,
  skiaOver,
  withCache,
} from "../../../tests/support.ts"
import { layoutText } from "../src/layout/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"

it.effect("sets text in an extra font and rejects undeclared ones", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const proportional = yield* look(fontLine())
    const monospaced = yield* look(fontLine(mono.family))
    // Eight narrow glyphs take far more room in a monospaced face.
    expect(monospaced.inkColumns().at(-1) ?? 0).toBeGreaterThan((proportional.inkColumns().at(-1) ?? 0) + 60)

    const error = yield* Effect.flip(look(fontLine("Comic Sans")))
    expect(error).toMatchObject({ _tag: "MissingAsset", kind: "font", key: "Comic Sans" })
    expect(error.message).toBe(`Font "Comic Sans" is not declared in the film's assets`)
  }).pipe(Effect.provide(services)),
)

it.effect("names fonts by any key: each draws with the face its file holds", () =>
  Effect.gen(function* () {
    // "Heading" isn't the file's family; renderers match JetBrains Mono, weight 500, all the same.
    const aliased = yield* skia({ fonts: [Assets.font("Body", inter), Assets.font("Heading", mono.path)] })
    const heading = yield* aliased.look(fontLine("Heading"))
    const { look } = yield* skia()
    const named = yield* look(fontLine(mono.family))
    expect(heading.inkColumns()).toEqual(named.inkColumns())

    const { files } = yield* Assets.fonts(fonts)
    expect(files.map(({ name, face }) => [name, face])).toEqual([
      ["Inter", { family: "Inter", weight: 600, style: "normal" }],
      ["JetBrains Mono", { family: "JetBrains Mono", weight: 500, style: "normal" }],
    ])
    const twice = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("A", inter), Assets.font("B", inter)] }))
    expect(twice.reason).toMatchObject({ _tag: "SameFaceError", first: "A", second: "B" })
    expect(twice.message).toBe(
      '"A" and "B" are the same face to corte (Inter 600 normal), which tells faces apart by family, weight and style alone, not by width or optical size: declare one of them',
    )
  }).pipe(Effect.provide(services)),
)

it.effect("draws a film without text with no font offline, and names the text that needs one", () =>
  withCache(
    Effect.gen(function* () {
      // Offline, with nothing cached, the default Inter isn't there: the film loads without a font.
      const { look } = yield* skia({})
      const blank = yield* look(
        Scene.Frame({
          width: 40,
          height: 20,
          root: Scene.Group({ children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" })] }),
        }),
      )
      expect(blank.at(20, 10)).toEqual([255, 0, 0])

      const error = yield* Effect.flip(look(fontLine()))
      expect(error).toMatchObject({ _tag: "TextWithoutFontError", node: "r.1", text: "iiiiiiii" })
      expect(error.message).toMatch(
        /^Text "iiiiiiii" at r\.1 has no font\. Could not download Inter \(.*tests run offline.*\)\. Try again online or pass a font to \.style\(\{ font \}\)$/,
      )

      // Text in a layer is named where it is in the frame, not in the layer's own.
      const layered = yield* Effect.flip(
        look(
          Scene.Frame({
            width: 320,
            height: 80,
            root: Scene.Group({
              children: [
                Scene.Rect({ at: { x: 0, y: 0 }, width: 320, height: 80, fill: "#000000" }),
                { _tag: "Group", layer: {}, children: [fontLine().root.children[1] ?? Scene.Group({ children: [] })] },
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
              Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" }),
              Scene.Text({ ...hidden, text: "hidden" }),
              Scene.TextPath({ ...hidden, path: { d: "M0 10 L40 10" }, text: "hidden" }),
              // Under a mask that lets nothing through, as one faded out, it shows nothing either.
              Scene.Group({
                mask: [Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FFFFFF", opacity: 0 })],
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
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("draws the implicit face like the same face from a local file", () =>
  withCache(
    Effect.gen(function* () {
      const { look } = yield* skia({}).pipe(Effect.provide(google({ "Inter 400": inter })))
      const declared = yield* skia({ fonts: [Assets.font("Inter", inter)] })
      expect((yield* look(fontLine())).inkColumns()).toEqual((yield* declared.look(fontLine())).inkColumns())
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("sets text in a face by value, a label's or a stretch's own", () =>
  Effect.gen(function* () {
    const Body = Assets.font("Body", inter)
    // @ts-expect-error fonts are a list of faces, not keys
    const record: Assets.Options = { fonts: { Body: inter } }
    expect(record).toBeDefined()
    const { fonts } = yield* Assets.fonts({ fonts: [Body] })
    // @ts-expect-error a face is a value, not a name
    expect(Text.layout("a", { fonts, fontSize: 10, font: "Body" })).toBeDefined()
    expect(Body.name).toBe("Body")
  }).pipe(Effect.provide(services)),
)

it.effect("takes the first font as the default, one face per name", () =>
  Effect.gen(function* () {
    const format = { fps: 30, width: 320 }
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
  }).pipe(Effect.provide(services)),
)

it.effect("reports characters the shaper cannot find in the loaded fonts", () =>
  Effect.gen(function* () {
    const { fonts } = yield* Assets.fonts({ fonts: [Inter] })
    const missing = (text: string) => Metrics.inspect(fonts, [{ text, size: 20, key: Inter.name }], 0).missing
    // Cyrillic is in Inter; Japanese and emoji aren't.
    expect(missing("Жук 映画 🎬‍✓")).toBe("映画🎬")
    // A variation selector picks how the character before it is drawn: it needs no glyph of its own.
    expect(missing("✓\uFE0F ✓\uFE0E")).toBe("")
  }).pipe(Effect.provide(services)),
)

it.effect("lays a paragraph out for its lines without its clusters, each piece with its stretch of the text", () =>
  Effect.gen(function* () {
    const { fonts } = yield* Assets.fonts({ fonts: [Inter] })
    const runs = [
      { text: "Año ", size: 40, key: Inter.name },
      { text: "nuevo, película", size: 60, key: Inter.name },
    ]
    const laid = Metrics.lay(fonts, runs, 0, { width: 320 })
    expect(laid.lines.length).toBeGreaterThan(1)
    // A piece's stretch is in bytes of the text, which "ñ" and "í" take two of.
    const bytes = new TextEncoder().encode(laid.text)
    const decoder = new TextDecoder()
    const said = (run: number) =>
      laid.lines
        .flatMap((line) => line.pieces.filter((piece) => piece.run === run))
        .map((piece) => decoder.decode(bytes.subarray(piece.start, piece.end)).trimEnd())
        .join(" ")
    expect([said(0), said(1)]).toEqual(["Año", "nuevo, película"])
    expect(laid.lines.flatMap((line) => line.clusters)).toEqual([])
    // Asked for its ink, it gives its clusters, and a piece is what its clusters cover.
    const inspected = Metrics.lay(fonts, runs, 0, { width: 320, inspect: true })
    for (const line of inspected.lines) {
      for (const piece of line.pieces) {
        const clusters = line.clusters.filter((cluster) => cluster.run === piece.run)
        expect(clusters.length).toBeGreaterThan(0)
        expect([piece.start, piece.end]).toEqual([
          Math.min(...clusters.map((cluster) => cluster.start)),
          Math.max(...clusters.map((cluster) => cluster.end)),
        ])
      }
    }
    expect(inspected.lines.map((line) => line.pieces)).toMatchObject(laid.lines.map((line) => line.pieces))
    const [left, right] = inspected.lines[0]?.pieces ?? []
    expect(left?.ink?.right).toBeLessThan(right?.ink?.left ?? 0)
    expect(right?.ink?.right).toBe(inspected.lines[0]?.ink?.right)
    expect(laid.lines[0]?.pieces[0]?.ink).toBeUndefined()
    // The lines a text is drawn in are cut at those stretches, a character's bytes kept together.
    const lines = layoutText(
      { _tag: "Text", x: 0, y: 0, text: "Año nuevo, película", fontSize: 60, fill: "#000000", maxWidth: 320 },
      fonts,
    ).lines.map((line) => line.pieces.map((piece) => piece.text.trimEnd()).join(""))
    expect(lines.join(" ")).toBe("Año nuevo, película")
    expect(lines.length).toBeGreaterThan(1)
  }).pipe(Effect.provide(services)),
)

it.effect("measures real glyph advances for extended Latin and Cyrillic mapped by the font", () =>
  Effect.gen(function* () {
    const { fonts } = yield* Assets.fonts({ fonts: [Inter] })
    const width = (text: string) => Metrics.width(fonts, text, 100)
    for (const ch of ["ą", "ć", "ę", "ł", "ń", "ś", "ź", "ż", "Ł", "Ż", "Ж"]) {
      expect(width(ch)).toBeGreaterThan(0)
    }
    expect(width("ł")).toBeLessThan(width("Ż") - 20)
    expect(width("ł")).toBeLessThan(width("Ж") - 40)
  }).pipe(Effect.provide(services)),
)

it.effect("sets a family CSS reads only quoted, such as Press Start 2P", () =>
  Effect.gen(function* () {
    // `2P` isn't a CSS identifier, so the family is quoted: read bare, it would fall back to Inter.
    const pixel = new URL("../../../examples/cuadro/assets/fonts/PressStart2P-Regular.ttf", import.meta.url)
    const { look } = yield* skia({ fonts: [Inter, Assets.font("Pixel", pixel)] })
    const drawn = yield* look(fontLine("Pixel"))
    // Eight glyphs of a wide pixel face run far past where Inter's would end.
    expect(drawn.inkColumns().at(-1) ?? 0).toBeGreaterThan(250)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

const video = { width: 320, height: 80, fps: 10 }
const lettering = { fontSize: 40, fill: "#FFFFFF" }

it.effect("loads a label or a span from shot props offline, even on a canvas made before the first seek", () =>
  withCache(
    Effect.gen(function* () {
      const Title = Video.view({
        name: "Title",
        props: Schema.Struct({ face: Assets.FontFile }),
        reads: { time: Video.Time, fonts: Video.Fonts },
        view: (h) => {
          const label = h.label.style(lettering)
          const face = h.props.face
          if (Object.hasOwn(h.reads.fonts.families, face.name)) return label.children("unexpected")
          return Video.frame(h.reads.time) === 0
            ? label.style({ font: face }).children("iiiiiiii")
            : label.children(h.span.style({ font: face }).children("iiiiiiii"))
        },
      })
      const film = yield* Film.prepare(
        Film.make({ video, timeline: () => Film.shot(Title, Effect.succeed({ face: Mono }), { length: "1 second" }) }),
      )
      const { look } = yield* skiaOver(film.assets)
      expect(film.assets.files).toHaveLength(0)
      const columns = Effect.fnUntraced(function* (index: number) {
        return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))).inkColumns()
      })
      const span = yield* columns(7)
      expect(span.at(-1)).toBeGreaterThan(150)
      expect(yield* columns(0)).toEqual(span)
      expect(film.assets.files.map((file) => file.name)).toEqual([Mono.name])
      expect(film.assets.fonts.defaultFamily).toBeUndefined()
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("never opens a speculative fallback while a measurement is waiting for its face", () =>
  Effect.gen(function* () {
    const missing = Assets.font("Missing", new URL("./fixtures/missing.ttf", import.meta.url))
    const Title = Video.view({
      name: "Measured",
      reads: { fonts: Video.Fonts },
      view: (h) => {
        const fonts = h.reads.fonts
        const measured = Text.layout("Title", { fonts, font: Mono, fontSize: 40 })
        if (Result.isSuccess(measured)) return h.label.layout(measured.success)
        const fallback = Text.layout("Backup", { fonts, font: missing, fontSize: 40 })
        return Result.isSuccess(fallback)
          ? h.label.layout(fallback.success)
          : h.label.style({ font: missing }).children("Backup")
      },
    })
    const film = yield* Film.prepare(
      Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Title, { length: "1 second" }) }),
    )
    const cold = yield* film.sceneAt(Film.FrameIndex.make(0))
    expect(yield* film.sceneAt(Film.FrameIndex.make(0))).toEqual(cold)
    expect(film.assets.files.map(({ name }) => name)).toEqual([Inter.name, Mono.name])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("loads the faces Text.layout needs before returning a measured label, without a default", () =>
  withCache(
    Effect.gen(function* () {
      const Title = Video.view({
        name: "Measured",
        reads: { fonts: Video.Fonts, time: Video.Time },
        view: (h) => {
          const fonts = h.reads.fonts
          const layout =
            Video.frame(h.reads.time) === 0
              ? Text.layout("iiiiiiii", { fonts, font: Mono, fontSize: 40 })
              : Text.layout(
                  [
                    { text: "iiii", font: Mono },
                    { text: "iiii", font: Inter },
                  ],
                  { fonts, fontSize: 40 },
                )
          return h.label.layout(Result.getOrThrow(layout)).style({ fill: "#FFFFFF" })
        },
      })
      const film = yield* Film.prepare(Film.make({ video, timeline: () => Film.shot(Title, { length: "1 second" }) }))
      const { look } = yield* skiaOver(film.assets)
      const columns = Effect.fnUntraced(function* (index: number) {
        return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))).inkColumns()
      })
      const mixed = yield* columns(5)
      const mono = yield* columns(0)
      expect(mixed.at(-1)).toBeGreaterThan(90)
      expect(mono.at(-1)).toBeGreaterThan(150)
      expect(mixed.at(-1)).toBeLessThan(150)
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "keeps the implicit default independent of an explicit font named Inter and rejects conflicting choices",
  () =>
    withCache(
      Effect.gen(function* () {
        const Title = Video.view({
          name: "Title",
          reads: { time: Video.Time },
          view: (h) => {
            const index = Video.frame(h.reads.time)
            const label = h.label.style(lettering)
            return (
              index === 0 ? label : label.style({ font: index === 1 ? Assets.font("Inter", mono.path) : Inter })
            ).children("iiiiiiii")
          },
        })
        const film = yield* Film.prepare(
          Film.make({ video, timeline: () => Film.shot(Title, { length: "1 second" }) }),
        ).pipe(Effect.provide(google({ "Inter 400": inter })))
        const { look } = yield* skiaOver(film.assets)
        const columns = Effect.fnUntraced(function* (index: number) {
          return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))).inkColumns()
        })
        const first = yield* columns(0)
        expect((yield* columns(1)).at(-1)).toBeGreaterThan((first.at(-1) ?? 0) + 60)
        expect(yield* columns(0)).toEqual(first)
        const failure = yield* Effect.flip(film.sceneAt(Film.FrameIndex.make(2)))
        expect(failure.message).toContain("Inter")
      }),
    ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("rejects a measured layout that would carry another file under the same name", () =>
  Effect.gen(function* () {
    const { fonts } = yield* Assets.fonts({ fonts: [Assets.font("Title", inter)] })
    for (const source of [mono.path, inter.href]) {
      const measured = Text.layout("Title", { fonts, font: Assets.font("Title", source), fontSize: 40 })
      expect(Result.isFailure(measured) && measured.failure.reason).toBe("UndeclaredFont")
    }
  }).pipe(Effect.provide(services)),
)

it.effect("gives an explicit face priority over any internal default name", () =>
  withCache(
    Effect.gen(function* () {
      const name = "Inter (default)"
      const Title = Video.view({
        name: "Title",
        reads: { time: Video.Time, fonts: Video.Fonts },
        view: (h) => {
          const font = Video.frame(h.reads.time) === 1 ? Assets.font(name, mono.path) : undefined
          const measured = Text.layout("iiiiiiii", { fonts: h.reads.fonts, font, fontSize: 40 })
          return h.label.layout(Result.getOrThrow(measured)).style({ fill: "#FFFFFF" })
        },
      })
      const film = yield* Film.prepare(
        Film.make({ video, timeline: () => Film.shot(Title, { length: "1 second" }) }),
      ).pipe(Effect.provide(google({ "Inter 400": inter })))
      const { look } = yield* skiaOver(film.assets)
      const columns = Effect.fnUntraced(function* (index: number) {
        return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))).inkColumns()
      })
      const normal = yield* columns(0)
      expect((yield* columns(1)).at(-1)).toBeGreaterThan((normal.at(-1) ?? 0) + 60)
      expect(yield* columns(0)).toEqual(normal)
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("carries the explicit faces of a measured title across the shot's JSON boundary", () =>
  Effect.gen(function* () {
    const { fonts } = yield* Assets.fonts({ fonts: [Inter, Mono] })
    const measured = Result.getOrThrow(Text.layout("iiiiiiii", { fonts, font: Mono, fontSize: 40 }))
    const Title = Video.view({
      name: "Title",
      props: Schema.Struct({ title: Text.Layout }),
      view: (h) => h.label.layout(h.props.title).style({ fill: "#FFFFFF" }),
    })
    const film = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Inter,
        timeline: () => Film.shot(Title, Effect.succeed({ title: measured }), { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const frame = yield* film.sceneAt(Film.FrameIndex.make(0))
    expect((yield* look(frame)).inkColumns().at(-1)).toBeGreaterThan(150)
    expect(film.assets.fontStack.map(({ name }) => name)).toEqual([Inter.name])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("tries fallbackFonts after the default and keeps them available when implicit Inter is offline", () =>
  withCache(
    Effect.gen(function* () {
      const Fell = Assets.font(
        "Fell",
        new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url),
      )
      const Title = Video.view({ name: "Title", view: (h) => h.label.children("→") })
      const timeline = () => Film.shot(Title, { length: "1 second" })
      const plain = yield* Film.prepare(Film.make({ video, timeline, defaultFont: Fell }))
      const missing = (film: typeof plain) =>
        Metrics.inspect(film.assets.fonts, [{ text: "→", size: 30, key: undefined }], 0).missing
      expect(missing(plain)).toContain("→")
      const mixed = yield* Film.prepare(Film.make({ video, timeline, defaultFont: Fell, fallbackFonts: [Inter, Mono] }))
      expect(mixed.assets.fonts.defaultFamily).toBe(Fell.name)
      expect(mixed.assets.fontStack.map(({ name }) => name)).toEqual([Fell.name, Inter.name, Mono.name])
      expect(missing(mixed)).toHaveLength(0)
      const offline = yield* Film.prepare(Film.make({ video, timeline, fallbackFonts: [Mono] }))
      expect(offline.assets.fonts.defaultFamily).toBe(Mono.name)
      const online = yield* Film.prepare(Film.make({ video, timeline, fallbackFonts: [Mono] })).pipe(
        Effect.provide(google({ "Inter 400": inter })),
      )
      expect(online.assets.fontStack.map(({ face }) => face.family)).toEqual(["Inter", mono.family])
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)
