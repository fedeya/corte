import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Assets, Path, Scene, Text, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const lyric = "AVATAR Toward office"

/** A lyric drawn from its layout, a span per line, the line `sung` lit. */
const Lyric = Video.view({
  name: "Lyric",
  props: Schema.Struct({ sung: Schema.Finite, children: Schema.optional(Schema.String) }),
  reads: { fonts: Video.Fonts },
  view: (h) => {
    const laid = Text.layout(lyric, { fonts: h.reads.fonts, fontSize: 48, width: 300 })
    if (Result.isFailure(laid)) return h.group()
    const layout = laid.success
    const label = h.label
      .geometry({ at: { x: 20, y: 20 } })
      .style({ fill: "#FFFFFF" })
      .layout(layout)
    if (h.props.children !== undefined) return label.children(h.props.children)
    // The spaces a line breaks at belong to the line before, so the spans split the whole text.
    return label.children(
      ...layout.lines.map((line, index) =>
        h.span
          .style({ fill: index === h.props.sung ? "#FF0000" : "#FFFFFF" })
          .children(lyric.slice(line.start, layout.lines[index + 1]?.start ?? lyric.length)),
      ),
    )
  },
})

const frame = (...children: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({
    width: 600,
    height: 300,
    root: Scene.Group({
      children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 600, height: 300, fill: "#000000" }), ...children],
    }),
  })

it.effect("lays text out where a label of its style and width draws it", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const text = "AVATAR Toward office"
    const laid = Text.layout(text, { fonts: loaded.fonts, fontSize: 48, width: 300 })
    expect(Result.isSuccess(laid)).toBe(true)
    if (Result.isFailure(laid)) return
    const layout = laid.success
    // It wraps at its width, its lines' text the text's own, and every cluster on a line.
    expect(layout.lines.length).toBeGreaterThan(1)
    expect(layout.lines.map((line) => line.text).join(" ")).toBe(text)
    expect(layout.clusters.map((cluster) => cluster.text).join("")).toBe(text.replaceAll(" ", ""))
    // Its clusters' outlines cover the label's ink, column for column.
    const label = yield* look(
      frame(Scene.Text({ at: { x: 20, y: 20 }, width: 300, fontSize: 48, fill: "#FFFFFF", text })),
    )
    const outlines = yield* look(
      frame(
        Scene.Group({
          at: { x: 20, y: 20 },
          children: layout.clusters.map((cluster) =>
            Scene.Path({ at: { x: 0, y: 0 }, d: Path.toSvg(cluster.outline), fill: "#FFFFFF" }),
          ),
        }),
      ),
    )
    expect(outlines.inkColumns()).toEqual(label.inkColumns())
    expect(outlines.inkRows()).toEqual(label.inkRows())
  }).pipe(Effect.provide(services)),
)

it.effect("finds a word by its text, and fails on a face the composition didn't declare", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const laid = Text.layout("corte hace videos", { fonts: loaded.fonts, fontSize: 40 })
    if (Result.isFailure(laid)) return expect.unreachable()
    const word = Text.find(laid.success, "videos")
    expect(word.map((cluster) => cluster.text).join("")).toBe("videos")
    expect(word[0]?.x).toBeGreaterThan(0)
    expect(Text.find(laid.success, "nada")).toEqual([])
    const missing = Text.layout("hola", {
      fonts: loaded.fonts,
      fontSize: 40,
      font: Assets.font("Nope", new URL("missing.ttf", import.meta.url)),
    })
    expect(Result.isFailure(missing) && missing.failure.reason).toBe("UndeclaredFont")
  }).pipe(Effect.provide(services)),
)

it.effect("draws a label from its layout, its lines split into spans that paint without moving a letter", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const shared = { shared: [[Video.Fonts, loaded.fonts]] as const }
    const viewport = { width: 600, height: 300 }
    const plain = yield* look(
      frame(Scene.Text({ at: { x: 20, y: 20 }, width: 300, fontSize: 48, fill: "#FFFFFF", text: lyric })),
    )
    const { scene } = yield* VideoUI.prerender(Lyric, { sung: 1 }, viewport, shared)
    const sung = yield* look(
      Scene.Frame({
        ...viewport,
        root: Scene.Group({
          children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 600, height: 300, fill: "#000000" }), scene.root],
        }),
      }),
    )
    // The same letters in the same places, the second line red.
    expect(sung.inkColumns()).toEqual(plain.inkColumns())
    expect(sung.inkRows()).toEqual(plain.inkRows())
    const red = sung.pixels.filter(
      (value, index) => index % 4 === 0 && value > 200 && (sung.pixels[index + 1] ?? 0) < 60,
    )
    expect(red.length).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it.effect("refuses a label whose children aren't its layout's text", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const error = yield* Effect.flip(
      VideoUI.prerender(
        Lyric,
        { sung: 0, children: "something else" },
        { width: 600, height: 300 },
        { shared: [[Video.Fonts, loaded.fonts]] },
      ),
    )
    expect(error.message).toContain("holds its layout's text")
  }).pipe(Effect.provide(services)),
)
