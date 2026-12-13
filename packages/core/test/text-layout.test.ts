import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Assets, Path, Scene, Text, Video, VideoUI } from "corte-video"
import type * as Drawn from "../src/layout/drawn.ts"
import * as Laying from "../src/layout/layout.ts"
import { layoutText } from "../src/layout/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"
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

it.effect("finds a word by its text, and fails on a face the film didn't declare", () =>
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

/** The lines a label in a frame is drawn in, as layout breaks them. */
const drawnLines = (scene: Scene.Frame, fonts: Parameters<typeof Laying.lay>[1]) => {
  const laid = Laying.lay(scene, fonts, new Map())
  const texts = (node: Drawn.Node): ReadonlyArray<Drawn.Text> =>
    node._tag === "Text" ? [node] : node._tag === "Group" ? node.children.flatMap(texts) : []
  return texts(laid.frame.root).flatMap((text) =>
    layoutText(text, fonts).lines.map(({ pieces }) => pieces.map(({ text }) => text).join("")),
  )
}

it.effect("keeps its layout's lines in a narrower parent and under spans that move", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "AVATAR Toward office"
    const Laid = Video.view({
      name: "Laid",
      props: Schema.Struct({ width: Schema.optional(Schema.Finite), moving: Schema.Boolean }),
      reads: { fonts: Video.Fonts },
      view: (h) => {
        const laid = Text.layout(text, {
          fonts: h.reads.fonts,
          fontSize: 48,
          ...(h.props.width === undefined ? {} : { width: h.props.width }),
        })
        if (Result.isFailure(laid)) return h.group()
        const label = h.label.layout(laid.success)
        // A parent narrower than the text.
        return h.group
          .geometry({ width: 120 })
          .children(
            h.props.moving
              ? label.children(h.span.style({ translate: { x: 0, y: 0 }, blur: 2 }).children(text))
              : label,
          )
      },
    })
    const lines = (props: { readonly width?: number; readonly moving: boolean }) =>
      VideoUI.prerender(Laid, props, { width: 600, height: 300 }, { shared: [[Video.Fonts, loaded.fonts]] }).pipe(
        Effect.map(({ scene }) => drawnLines(scene, loaded.fonts)),
      )
    // Laid out without a width it's one line, and stays one.
    expect(yield* lines({ moving: false })).toEqual([text])
    // Laid out at 300 it breaks where its layout does, moving or not.
    const at300 = Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 48, width: 300 }))
    const broken = at300.lines.map((line) => line.text)
    expect(yield* lines({ width: 300, moving: false })).toEqual(broken)
    expect(yield* lines({ width: 300, moving: true })).toEqual(broken)
  }).pipe(Effect.provide(services)),
)

it.effect("gives a laid label its share of a row without changing its lines or the ellipsis", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "uno dos tres cuatro cinco seis siete ocho"
    const layout = Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 36, width: 300, maxLines: 2 }))
    expect(layout.lines.map(({ text }) => text)).toEqual(["uno dos tres", "cuatro cinco"])
    for (const width of [120, 480]) {
      const Row = Video.view({
        name: "Row",
        view: (h) =>
          h.group
            .row()
            .geometry({ width: width + 10 })
            .children(h.label.layout(layout).geometry({ grow: 1 }), h.rect.geometry({ width: 10, height: 10 })),
      })
      const { scene } = yield* VideoUI.prerender(Row, {}, { width: 600, height: 300 })
      expect(drawnLines(scene, loaded.fonts)).toEqual(["uno dos tres", "cuatro cinco…"])
      const laid = Laying.lay(scene, loaded.fonts, new Map())
      expect(laid.findings.filter(({ kind }) => kind === "ignored")).toEqual([])
      const sibling = scene.root.children[1]
      if (sibling === undefined) return expect.fail("expected a sibling")
      expect(laid.boxes.get(sibling)?.x).toBe(width)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("grows a laid label vertically without shifting its letters in a narrow column", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const layout = Result.getOrThrow(
      Text.layout("uno dos tres cuatro cinco seis", { fonts: loaded.fonts, fontSize: 36, width: 300 }),
    )
    const Column = Video.view({
      name: "Column",
      props: Schema.Struct({ align: Scene.Point, grow: Schema.optional(Schema.Finite) }),
      view: (h) =>
        h.group
          .column({ align: h.props.align })
          .geometry({ at: { x: 200, y: 0 }, width: 120, height: 240 })
          .children(h.label.layout(layout).geometry({ grow: h.props.grow }).style({ fill: "#FFFFFF" })),
    })
    const draw = Effect.fnUntraced(function* (align: Scene.Point, grow?: number) {
      const { scene } = yield* VideoUI.prerender(Column, { align, grow }, { width: 600, height: 300 })
      const [label] = scene.root.children
      if (label === undefined) return expect.fail("expected a label")
      const box = Laying.lay(scene, loaded.fonts, new Map()).boxes.get(label)
      const image = yield* look(scene)
      return { box, columns: image.inkColumns() }
    })
    for (const [align, x] of [
      ["center", -90],
      ["end", -180],
      ["start", 0],
    ] as const) {
      const natural = yield* draw(align)
      const grown = yield* draw(align, 1)
      expect(natural.columns.length).toBeGreaterThan(0)
      expect(grown.columns).toEqual(natural.columns)
      expect(grown.box).toMatchObject({ x, width: 300, height: 240 })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps centered letters in the same pixels when their label grows", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const layout = Result.getOrThrow(
      Text.layout("uno dos tres cuatro", { fonts: loaded.fonts, fontSize: 36, textAlign: "center", width: 300 }),
    )
    const Row = Video.view({
      name: "Row",
      props: Schema.Struct({ grow: Schema.optional(Schema.Finite) }),
      view: (h) =>
        h.group
          .row()
          .geometry({ width: 480 })
          .children(h.label.geometry({ grow: h.props.grow }).layout(layout).style({ fill: "#FFFFFF" })),
    })
    const draw = Effect.fnUntraced(function* (grow?: number) {
      const { scene } = yield* VideoUI.prerender(Row, { grow }, { width: 600, height: 300 })
      return yield* look(frame(scene.root))
    })
    const natural = yield* draw()
    expect(natural.inkColumns().length).toBeGreaterThan(0)
    for (const grow of [0, 1]) {
      const grown = yield* draw(grow)
      expect(grown.pixels.every((value, index) => value === natural.pixels[index])).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("maps a line cut short to the text it keeps, its ellipsis where the text was cut", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const layout = Result.getOrThrow(
      Text.layout("first second third fourth", { fonts: loaded.fonts, fontSize: 48, width: 200, maxLines: 1 }),
    )
    const [line] = layout.lines
    expect(layout.lines).toHaveLength(1)
    expect(line?.text.length).toBeGreaterThan(0)
    expect("first second third fourth".startsWith(line?.text ?? "x")).toBe(true)
    expect(
      Text.find(layout, "first")
        .map((cluster) => cluster.text)
        .join(""),
    ).toBe("first")
    const ellipsis = layout.clusters.at(-1)
    expect(ellipsis?.text).toBe("…")
    expect(ellipsis?.start).toBe(ellipsis?.end)
    expect(ellipsis?.start).toBe(line?.end)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the longest Chinese prefix that fits with the ellipsis and draws it at the same cut", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "我们的电影从一行代码开始然后变得越来越长"
    const options = { fonts: loaded.fonts, fontSize: 48, width: 240 }
    for (const [maxLines, lines] of [
      [1, ["我们的电影从"]],
      [2, ["我们的电影从一", "行代码开始然"]],
    ] as const) {
      const layout = Result.getOrThrow(Text.layout(text, { ...options, maxLines }))
      expect(layout.lines.map((line) => line.text)).toEqual(lines)
      const end = lines.join("").length
      expect(layout.clusters.at(-1)).toMatchObject({ text: "…", start: end, end })
      const Cut = Video.view({ name: "Cut", view: (h) => h.label.layout(layout) })
      const { scene } = yield* VideoUI.prerender(Cut, {}, { width: 600, height: 300 })
      expect(drawnLines(scene, loaded.fonts)).toEqual(lines.map((line, i) => (i === maxLines - 1 ? line + "…" : line)))
    }
  }).pipe(Effect.provide(services)),
)

it.effect("cuts at a hyphen across spans and draws the same ink as the retained text", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const layout = Result.getOrThrow(
      Text.layout(["au", "to-mo", "to-cine-foto-radio"], {
        fonts: loaded.fonts,
        fontSize: 48,
        width: 240,
        maxLines: 1,
      }),
    )
    expect(layout.lines.map((line) => line.text)).toEqual(["auto-"])
    const Cut = Video.view({ name: "Cut", view: (h) => h.label.layout(layout).style({ fill: "#FFFFFF" }) })
    const { scene } = yield* VideoUI.prerender(Cut, {}, { width: 600, height: 300 })
    const drawn = yield* look(frame(scene.root))
    const expected = yield* look(frame(Scene.Text({ text: "auto-…", width: 240, fontSize: 48, fill: "#FFFFFF" })))
    expect(drawn.inkColumns()).toEqual(expected.inkColumns())
    expect(drawn.inkRows()).toEqual(expected.inkRows())
  }).pipe(Effect.provide(services)),
)

it.effect("counts the ellipsis in the width and respects nonbreaking spaces and words split across spans", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const options = { fonts: loaded.fonts, fontSize: 48, width: 180, maxLines: 1 }
    for (const content of ["a one\u00a0two three", ["a one", "two three"], "a one-verylongword"]) {
      const layout = Result.getOrThrow(Text.layout(content, options))
      expect(layout.lines.map((line) => line.text)).toEqual(["a"])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("maps cuts after supplementary characters and before a literal ellipsis to the source", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const options = { fonts: loaded.fonts, fontSize: 48, maxLines: 1 }
    const whales = Result.getOrThrow(Text.layout("🐳🐳🐳🐳🐳🐳🐳🐳", { ...options, width: 180 }))
    expect(whales.lines[0]).toMatchObject({ text: "🐳🐳🐳🐳", end: 8 })
    expect(whales.clusters.at(-1)).toMatchObject({ text: "…", start: 8, end: 8 })
    const literal = Result.getOrThrow(Text.layout("…hi there", { ...options, width: 60 }))
    expect(literal.clusters).toMatchObject([{ text: "…", start: 0, end: 0 }])
  }).pipe(Effect.provide(services)),
)

it.effect("refuses a span that cuts a glyph the layout drew from two letters", () =>
  Effect.gen(function* () {
    const Fell = Assets.font(
      "Fell",
      new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url),
    )
    const { loaded } = yield* skia({ fonts: [Fell] })
    const layout = Result.getOrThrow(Text.layout("office", { fonts: loaded.fonts, fontSize: 48 }))
    const joined = layout.clusters.find((cluster) => cluster.end - cluster.start > 1)
    expect(joined).toBeDefined()
    const inside = (joined?.start ?? 0) + 1
    const Cut = Video.view({
      name: "Cut",
      view: (h) =>
        h.label
          .layout(layout)
          .children(h.span.style({ fill: "#FF0000" }).children("office".slice(0, inside)), "office".slice(inside)),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Cut, {}, { width: 600, height: 300 }))
    expect(error.message).toContain("which the layout draws as one glyph")
  }).pipe(Effect.provide(services)),
)

it.effect("keeps its layout's alignment and size wherever it's placed", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "AVATAR Toward office and more"
    const Placed = Video.view({
      name: "Placed",
      reads: { fonts: Video.Fonts },
      view: (h) => {
        const laid = Text.layout(text, { fonts: h.reads.fonts, fontSize: 48, minFontSize: 12, width: 300 })
        if (Result.isFailure(laid)) return h.group()
        // A centering group too short for it.
        return h.group
          .column({ align: "center" })
          .geometry({ width: 600, height: 40 })
          .children(h.label.layout(laid.success))
      },
    })
    const { scene } = yield* VideoUI.prerender(
      Placed,
      {},
      { width: 600, height: 300 },
      { shared: [[Video.Fonts, loaded.fonts]] },
    )
    const laid = Laying.lay(scene, loaded.fonts, new Map())
    const texts = (node: Drawn.Node): ReadonlyArray<Drawn.Text> =>
      node._tag === "Text" ? [node] : node._tag === "Group" ? node.children.flatMap(texts) : []
    const [drawn] = texts(laid.frame.root)
    const layout = Result.getOrThrow(
      Text.layout(text, { fonts: loaded.fonts, fontSize: 48, minFontSize: 12, width: 300 }),
    )
    // Its size, not shrunk again for the short box, and its lines at its start, as its clusters are.
    expect(drawn?.fontSize).toBe(layout.fontSize)
    const lefts = drawn === undefined ? [] : layoutText(drawn, loaded.fonts).lines.map(({ left }) => left)
    expect(lefts.length).toBe(layout.lines.length)
    expect(new Set(lefts).size).toBe(1)
  }).pipe(Effect.provide(services)),
)

it.effect("maps a cut line to the start of its text even when the text repeats it later", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "hello world hello…"
    const width = Metrics.width(loaded.fonts, "hello world", 48) - 4
    const layout = Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 48, width, maxLines: 1 }))
    const found = Text.find(layout, "hello")
    expect(found.map((cluster) => cluster.text).join("")).toBe("hello")
    expect(found[0]?.start).toBe(0)
    const ellipsis = layout.clusters.at(-1)
    expect(ellipsis?.start).toBe(ellipsis?.end)
  }).pipe(Effect.provide(services)),
)

it.effect("draws a laid label's lines and cut whatever widths and spans it's given", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "alpha betabetabeta tail"
    const width = Metrics.width(loaded.fonts, "alpha beta", 48)
    const layout = Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 48, width, maxLines: 1 }))
    const shown = layout.lines.map((line) => line.text)
    const Cut = Video.view({
      name: "Cut",
      view: (h) =>
        h.label
          .geometry({ maxWidth: 60 })
          .layout(layout)
          .children(text.slice(0, 10), h.span.style({ fill: "#FF0000" }).children(text.slice(10))),
    })
    const { scene } = yield* VideoUI.prerender(Cut, {}, { width: 600, height: 300 })
    const drawn = drawnLines(scene, loaded.fonts)
    expect(drawn.map((line) => line.replace("…", ""))).toEqual(shown)
    expect(drawn.at(-1)?.endsWith("…")).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("draws a right-to-left layout's cut as the layout cut it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const text = "אבג דהו זחט יכל מנס"
    const width = Metrics.width(loaded.fonts, "אבג דהו", 48)
    const layout = Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 48, width, maxLines: 1 }))
    expect(layout.lines).toHaveLength(1)
    const Cut = Video.view({ name: "RtlCut", view: (h) => h.label.layout(layout) })
    const { scene } = yield* VideoUI.prerender(Cut, {}, { width: 600, height: 300 })
    const drawn = drawnLines(scene, loaded.fonts)
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toContain("…")
  }).pipe(Effect.provide(services)),
)
