import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Scene, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const viewport = { width: 400, height: 200 }
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 400, height: 200, fill: "#000000" })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })
// An arch over the frame, its top 75 pixels up from its ends.
const arch = "M 0 0 Q 200 -150 400 0"
const along = (path: Scene.TextCurve, more: Partial<Scene.TextPath> = {}) =>
  Scene.TextPath({ at: { x: 0, y: 150 }, fontSize: 40, fill: "#FFFFFF", ...more, path, text: "ARCO" })

it.effect("runs text along a curve, its anchor at an offset along it", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const centered = yield* look(frame(along({ d: arch, offset: 0.5 }, { textAlign: "center" })))
    expect(centered.svg).toContain("<textPath")
    expect(centered.svg).toContain('startOffset="50%"')
    const columns = centered.inkColumns()
    const middle = ((columns[0] ?? 0) + (columns.at(-1) ?? 0)) / 2
    expect(Math.abs(middle - 200)).toBeLessThan(8)
    // Set on the arch's top, the word stands higher than it would on its ends' line.
    expect(centered.inkRows()[0]).toBeLessThan(60)

    const first = (yield* look(frame(along({ d: arch })))).inkColumns()
    expect(first[0]).toBeLessThan(6)
    const last = (yield* look(frame(along({ d: arch, offset: 1 }, { textAlign: "end" })))).inkColumns()
    expect(last.at(-1)).toBeGreaterThan(392)

    // `at` moves the curve, and the text with it. The word's end is measured: its first
    // letter leans out past the frame's edge before it moves.
    const moved = (yield* look(frame(along({ d: arch }, { at: { x: 50, y: 150 } })))).inkColumns()
    expect((moved.at(-1) ?? 0) - (first.at(-1) ?? 0)).toBe(50)

    // Drawn the other way, the curve carries the word on its other side: under the arch.
    const under = yield* look(frame(along({ d: "M 400 0 Q 200 -150 0 0", offset: 0.5 }, { textAlign: "center" })))
    expect(under.inkRows()[0]).toBeGreaterThan(65)
  }).pipe(Effect.provide(services)),
)

it.effect("paints a gradient in the curve's own coordinates, wherever `at` puts it", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    // Red at the letters' tops, 28 above the curve, to blue on it: moved down 150, still so.
    const fill = Scene.Gradient.Linear({
      from: { x: 0, y: -28 },
      to: { x: 0, y: 0 },
      stops: [
        { offset: 0, color: "#FF0000" },
        { offset: 1, color: "#0000FF" },
      ],
    })
    const { pixels } = yield* look(frame(along({ d: "M 0 0 L 400 0" }, { at: { x: 20, y: 150 }, fill })))
    const lit = (y: number) => {
      const row = { red: 0, blue: 0 }
      for (let x = 0; x < viewport.width; x++) {
        row.red += pixels[(y * viewport.width + x) * 4] ?? 0
        row.blue += pixels[(y * viewport.width + x) * 4 + 2] ?? 0
      }
      return row
    }
    const top = lit(126)
    const bottom = lit(147)
    expect(top.red).toBeGreaterThan(top.blue)
    expect(bottom.blue).toBeGreaterThan(bottom.red)
  }).pipe(Effect.provide(services)),
)

it.effect("gives a row the curve's box, as a path's, its letters running past it as a stroke does", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    // A straight curve 100 long takes 100 of the row: the square after it starts at 100.
    const { at } = yield* look(
      frame({
        _tag: "Group",
        layout: { direction: "row" },
        children: [
          Scene.TextPath({ fontSize: 20, fill: "#000000", path: { d: "M 0 0 L 100 0" }, text: "line" }),
          Scene.Rect({ width: 10, height: 10, fill: "#FFFFFF" }),
        ],
      }),
    )
    expect(at(105, 5)).toEqual([255, 255, 255])
    expect(at(95, 5)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("compiles a label with a path, and refuses spans on one, or the fields of text in lines", () =>
  Effect.gen(function* () {
    const Arched = Video.view({
      name: "Arched",
      props: Schema.Struct({}),
      view: (h) =>
        h.label
          .geometry({ at: { x: 0, y: 150 }, path: { d: arch, offset: 0.5 } })
          .style({ fontSize: 40, fill: "#FFFFFF", textAlign: "center" })
          .children("ARCO"),
    })
    const { scene } = yield* VideoUI.prerender(Arched, {}, viewport)
    expect(scene.root.children[0]).toMatchObject({ _tag: "TextPath", path: { d: arch, offset: 0.5 }, text: "ARCO" })

    const Styled = Video.view({
      name: "Styled",
      props: Schema.Struct({}),
      view: (h) =>
        h.label
          .geometry({ at: { x: 0, y: 150 }, path: { d: arch } })
          .style({ fontSize: 40, fill: "#FFFFFF" })
          .children("AR", h.span.style({ fill: "#FF0000" }).children("CO")),
    })
    const styled = yield* Effect.flip(VideoUI.prerender(Styled, {}, viewport))
    expect(styled.message).toBe("A video label along a path is drawn in one style; its spans can't be")

    const curved = { at: { x: 0, y: 0 }, fontSize: 20, fill: "#FFFFFF", path: { d: arch } }
    const decode = (node: unknown) =>
      Scene.decode({ version: 3, width: 8, height: 8, root: { _tag: "Group", children: [node] } })
    expect((yield* decode({ _tag: "TextPath", ...curved, text: "a" })).root.children[0]).toMatchObject({
      _tag: "TextPath",
      path: { d: arch },
    })
    yield* Effect.flip(decode({ _tag: "TextPath", ...curved, lineHeight: 1.5, text: "a" }))
    yield* Effect.flip(decode({ _tag: "TextPath", ...curved, text: "a", runs: [{ text: "a" }] }))
    // Text in lines has no curve.
    yield* Effect.flip(decode({ _tag: "Text", ...curved, text: "a" }))
  }).pipe(Effect.provide(services)),
)

it.effect("spaces the letters along a curve, and strokes them", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const span = (columns: ReadonlyArray<number>) => (columns.at(-1) ?? 0) - (columns[0] ?? 0)
    const plain = (yield* look(frame(along({ d: arch, offset: 0.5 }, { textAlign: "center" })))).inkColumns()
    const spaced = (yield* look(
      frame(along({ d: arch, offset: 0.5 }, { textAlign: "center", letterSpacing: 6 })),
    )).inkColumns()
    // Three gaps between four letters, each 6 wider: about 18 more across, a little less on the arch.
    expect(span(spaced) - span(plain)).toBeGreaterThan(12)
    expect(span(spaced) - span(plain)).toBeLessThan(24)

    // Under the arch, a white word with a red outline 3 wide: red around it, white inside.
    const under = { d: "M 400 0 Q 200 -150 0 0", offset: 0.5 }
    const bare = yield* look(frame(along(under, { textAlign: "center" })))
    const stroked = yield* look(frame(along(under, { textAlign: "center", stroke: { color: "#FF0000", width: 3 } })))
    const count = (pixels: Uint8Array, [red, green, blue]: readonly [number, number, number]) => {
      let found = 0
      for (let index = 0; index < pixels.length; index += 4) {
        const near = (channel: number, value: number) => Math.abs((pixels[index + channel] ?? 0) - value) < 40
        if (near(0, red) && near(1, green) && near(2, blue)) found++
      }
      return found
    }
    expect(count(bare.pixels, [255, 0, 0])).toBe(0)
    expect(count(stroked.pixels, [255, 0, 0])).toBeGreaterThan(200)
    expect(count(stroked.pixels, [255, 255, 255])).toBeGreaterThan(100)
    // The outline reaches past the letters' edges, half its width on each side.
    expect(span(stroked.inkColumns()) - span(bare.inkColumns())).toBeGreaterThanOrEqual(2)
  }).pipe(Effect.provide(services)),
)
