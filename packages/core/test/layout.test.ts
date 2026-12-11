import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte-video"
import * as Layout from "../src/render/layout.ts"
import { layoutText } from "../src/render/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"
import { mono, skia, services } from "../../../tests/support.ts"

const viewport = { width: 400, height: 240 }
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({
    width: viewport.width,
    height: viewport.height,
    root: Scene.Group({
      children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 400, height: 240, fill: "#000000" }), ...nodes],
    }),
  })

it.effect("breaks text at newlines and wraps it at a width, a line height apart", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const linesOf = (scene: Scene.Frame) => {
      const laid = Layout.lay(scene, loaded.fonts, new Map())
      const text = laid.frame.root.children.find((node) => node._tag === "Text")
      if (text === undefined) throw new Error("Expected a Text node")
      return layoutText(text, loaded.fonts).lines.map((line) => ({
        baseline: line.baseline,
        text: line.pieces.map((piece) => piece.text).join(""),
      }))
    }
    const linesScene = frame(
      Scene.Text({
        at: { x: 20, y: 40 },
        anchor: { y: "baseline" },
        fontSize: 20,
        fill: "#FFFFFF",
        lineHeight: 1.5,
        text: "one\ntwo\nthree",
      }),
    )
    expect(linesOf(linesScene)).toEqual([
      { baseline: 40, text: "one" },
      { baseline: 70, text: "two" },
      { baseline: 100, text: "three" },
    ])
    expect((yield* look(linesScene)).inkRows().at(-1) ?? 0).toBeGreaterThan(95)

    // JetBrains Mono: 0.6 em a character, so "aaaa " fits five to a 70 px line at 20 px.
    const wrappedScene = frame(
      Scene.Text({
        at: { x: 20, y: 40 },
        anchor: { y: "baseline" },
        fontSize: 20,
        fill: "#FFFFFF",
        family: mono.family,
        maxWidth: 70,
        text: "aaaa bbbb cccc",
      }),
    )
    expect(linesOf(wrappedScene)).toEqual([
      { baseline: 40, text: "aaaa" },
      { baseline: 64, text: "bbbb" },
      { baseline: 88, text: "cccc" },
    ])
    const wrapped = yield* look(wrappedScene)
    const columns = wrapped.inkColumns()
    expect(columns.at(-1) ?? 0).toBeLessThanOrEqual(20 + 70)

    // Growing upward: the last line sits on y.
    const upScene = frame(
      Scene.Text({
        at: { x: 20, y: 200 },
        anchor: { y: "lastBaseline" },
        fontSize: 20,
        fill: "#FFFFFF",
        family: mono.family,
        maxWidth: 70,
        text: "aaaa bbbb cccc",
      }),
    )
    expect(linesOf(upScene)).toEqual([
      { baseline: 152, text: "aaaa" },
      { baseline: 176, text: "bbbb" },
      { baseline: 200, text: "cccc" },
    ])
    const up = yield* look(upScene)
    expect(up.inkRows()[0] ?? 0).toBeGreaterThan(130)
    expect(up.inkRows().at(-1) ?? 0).toBeLessThanOrEqual(205)
  }).pipe(Effect.provide(services)),
)

it.effect("fits and draws a title using its kerned advance", () =>
  Effect.gen(function* () {
    const {
      loaded: { fonts },
      look,
    } = yield* skia()
    const fontSize = 100
    const text = "AV AV"
    const width = Metrics.width(fonts, text, fontSize)
    const unkerned =
      2 * (Metrics.width(fonts, "A", fontSize) + Metrics.width(fonts, "V", fontSize)) +
      Metrics.width(fonts, " ", fontSize)
    expect(width).toBeLessThan(unkerned - 10)
    expect(Metrics.width(fonts, "Cafe\u0301", fontSize)).toBe(Metrics.width(fonts, "Café", fontSize))
    expect(() => Metrics.width(fonts, text, 1e39)).toThrow("font size is outside Skia's coordinate range")

    const title = Scene.Text({ at: { x: 20, y: 110 }, anchor: { y: "baseline" }, fontSize, fill: "#FFFFFF", text })
    const unwrapped = yield* look(frame(title))
    const fitted = yield* look(frame({ ...title, maxWidth: (width + unkerned) / 2 }))
    expect(fitted.pixels).toEqual(unwrapped.pixels)
    expect(fitted.inkColumns().at(-1)).toBeCloseTo(20 + width, -1)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a badge whole when wrapping, and boxes every line", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const badge = { fill: "#FF0000", padding: { x: 6, y: 2 } } as const
    const scene = frame(
      Scene.Group({
        at: { x: 10, y: 40 },
        anchor: { y: "baseline" },
        layout: { direction: "overlap", padding: 10 },
        fill: "#202020",
        children: [
          {
            _tag: "Text",
            fontSize: 20,
            fill: "#FFFFFF",
            family: mono.family,
            maxWidth: 120,
            text: "NEW some words here",
            runs: [{ text: "NEW", box: badge }, { text: " some words here" }],
          },
        ],
      }),
    )
    const laid = Layout.lay(scene, loaded.fonts, new Map())
    const group = laid.frame.root.children[1]
    if (group?._tag !== "Group") throw new Error("Expected laid Group")
    const text = group.children[0]
    if (text?._tag !== "Text") throw new Error("Expected laid Text")
    // The group sits at 10, its first baseline on 40; what it holds is drawn in its own coordinates.
    expect(group.translate?.x).toBe(10)
    expect(group.backdrop).toMatchObject({ _tag: "Rect", x: 0, y: 0, fill: "#202020" })
    const lines = layoutText(text, loaded.fonts).lines
    // The badged line places its pieces, 6 px into the badge; the others flow from the padding's edge.
    expect(lines[0]?.badges).toBe(true)
    expect(lines[0]?.pieces[0]?.x).toBe(16)
    expect(lines[1]?.pieces.map((p) => p.text).join("")).toBe("words here")
    expect(text.x).toBe(10)
    const drawn = yield* look(scene)
    expect(drawn.at(12, 30)).toEqual([32, 32, 32])
  }).pipe(Effect.provide(services)),
)

it.effect("tracks letters out and measures them that wide", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const tight = (yield* look(
      frame(
        Scene.Text({ at: { x: 20, y: 60 }, anchor: { y: "baseline" }, fontSize: 30, fill: "#FFFFFF", text: "TRACK" }),
      ),
    )).inkColumns()
    const tracked = yield* look(
      frame(
        Scene.Text({
          at: { x: 20, y: 60 },
          anchor: { y: "baseline" },
          fontSize: 30,
          fill: "#FFFFFF",
          letterSpacing: 10,
          text: "TRACK",
        }),
      ),
    )
    // Four gaps between five letters, ten pixels each.
    expect((tracked.inkColumns().at(-1) ?? 0) - (tight.at(-1) ?? 0)).toBeGreaterThan(36)
  }).pipe(Effect.provide(services)),
)

it.effect("lays a column out centered across, and a row with gaps, by what each child measures", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const bar = (width: number, fill: string) => Scene.Rect({ width, height: 20, fill })
    const column = yield* look(
      frame({
        _tag: "Group",
        at: { x: 200, y: 20 },
        anchor: { x: "center", y: "start" },
        layout: { direction: "column", gap: 10, align: "center" },
        children: [bar(100, "#FF0000"), bar(40, "#00FF00")],
      }),
    )
    // Pinned at its top middle, the column centers each child across its widest.
    expect(column.at(151, 30)).toEqual([255, 0, 0])
    expect(column.at(249, 30)).toEqual([255, 0, 0])
    expect(column.at(200, 45)).toEqual([0, 0, 0])
    expect(column.at(181, 60)).toEqual([0, 255, 0])
    expect(column.at(219, 60)).toEqual([0, 255, 0])
    expect(column.at(160, 60)).toEqual([0, 0, 0])

    const row = yield* look(
      frame({
        _tag: "Group",
        at: { x: 20, y: 100 },
        layout: { direction: "row", gap: 8, justify: "start" },
        children: [
          bar(30, "#FF0000"),
          Scene.Text({ fontSize: 20, fill: "#00FF00", family: mono.family, text: "ab" }),
          bar(30, "#0000FF"),
        ],
      }),
    )
    // "ab" is 24 px wide in JetBrains Mono at 20 px: the blue bar starts at 20 + 30 + 8 + 24 + 8.
    expect(row.at(89, 110)).toEqual([0, 0, 0])
    expect(row.at(91, 110)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("clamps animation overshoot instead of failing the frame, and defaults what's optional", () =>
  Effect.gen(function* () {
    const decoded = yield* Scene.decode(
      Scene.Frame({
        width: 10,
        height: 10,
        root: {
          _tag: "Group",
          opacity: 1.04,
          transform: { origin: { x: 0, y: 0 }, scale: 0 },
          children: [
            Scene.Rect({ at: { x: 0, y: 0 }, width: -0.0001, height: 4, fill: "#FFFFFF", opacity: -0.2 }),
            Scene.Text({ at: { x: 0, y: 8 }, anchor: { y: "baseline" }, fontSize: 8, fill: "#FFFFFF", text: "ok" }),
            { _tag: "Group", transform: { scale: -1, origin: { x: 5, y: 5 } }, children: [] },
          ],
        },
      }),
    )
    expect(decoded.root).toMatchObject({ opacity: 1, transform: { scale: 0 } })
    expect(decoded.root.children[0]).toMatchObject({ width: 0, opacity: 0 })
    expect(decoded.root.children[2]).toMatchObject({ transform: { scale: -1 } })
    // Clamping covers animation's edges, not nonsense.
    const nan = yield* Effect.flip(
      Scene.decode(
        Scene.Frame({
          width: 10,
          height: 10,
          root: Scene.Group({
            children: [Scene.Rect({ at: { x: Number.NaN, y: 0 }, width: 4, height: 4, fill: "#FFFFFF" })],
          }),
        }),
      ),
    )
    expect(nan._tag).toBe("SchemaError")

    // A rect with no radius is square and text with no opacity is opaque; zero-size nodes draw nothing.
    const { look } = yield* skia()
    const { at } = yield* look(
      frame(
        Scene.Rect({ at: { x: 10, y: 10 }, width: 20, height: 20, fill: "#FFFFFF" }),
        Scene.Rect({ at: { x: 50, y: 10 }, width: 0, height: 20, fill: "#FFFFFF" }),
        Scene.Text({ at: { x: 100, y: 40 }, anchor: { y: "baseline" }, fontSize: 0, fill: "#FFFFFF", text: "hidden" }),
      ),
    )
    expect(at(10, 10)).toEqual([255, 255, 255])
    expect(at(50, 15)).toEqual([0, 0, 0])
    expect(at(105, 35)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)
