import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Scene, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const viewport = { width: 600, height: 200 }

/** A line with one word named, underlined in red through a reference to its span. */
const Underlined = Video.view({
  name: "Underlined",
  props: Schema.Struct({ before: Schema.String, lift: Schema.Finite }),
  view: (h) =>
    h.group.children(
      h.label
        .geometry({ at: { x: 20, y: 60 } })
        .style({ fontSize: 48, fill: "#FFFFFF" })
        .children(
          h.props.before,
          h.span
            .id("word")
            .style({ translate: { x: 0, y: -h.props.lift } })
            .children("agents"),
          " today",
        ),
      h.path
        .moveTo(Video.ref("word").point({ x: "start", y: "end" }))
        .lineTo(Video.ref("word").point({ x: "end", y: "end" }))
        .style({ stroke: { color: "#FF0000", width: 4 } }),
    ),
})

const redSpan = (pixels: Uint8Array) => {
  const columns: Array<number> = []
  const rows: Array<number> = []
  for (let index = 0; index < pixels.length; index += 4) {
    if ((pixels[index] ?? 0) > 200 && (pixels[index + 1] ?? 0) < 60 && (pixels[index + 2] ?? 0) < 60) {
      const pixel = index / 4
      columns.push(pixel % viewport.width)
      rows.push(Math.floor(pixel / viewport.width))
    }
  }
  return { left: Math.min(...columns), right: Math.max(...columns), top: Math.min(...rows) }
}

it.effect("refers to a span's box: a line under a word follows it when the text before it changes or it moves", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const drawn = (before: string, lift: number) =>
      Effect.gen(function* () {
        const { scene } = yield* VideoUI.prerender(Underlined, { before, lift }, viewport, {
          shared: [[Video.Fonts, loaded.fonts]],
        })
        const black = Scene.Rect({
          at: { x: 0, y: 0 },
          width: viewport.width,
          height: viewport.height,
          fill: "#000000",
        })
        return redSpan(
          (yield* look(Scene.Frame({ ...viewport, root: Scene.Group({ children: [black, scene.root] }) }))).pixels,
        )
      })
    const short = yield* drawn("for ", 0)
    const long = yield* drawn("made for ", 0)
    const lifted = yield* drawn("made for ", 30)
    // Under the word, as wide as it, moved right by what was added before it.
    expect(short.right - short.left).toBeGreaterThan(100)
    expect(long.left).toBeGreaterThan(short.left + 50)
    expect(long.right - long.left).toBeCloseTo(short.right - short.left, -1)
    // A word lifted 30 pixels takes its line along.
    expect(lifted.top).toBeCloseTo(long.top - 30, -1)
    expect(lifted.left).toBe(long.left)
  }).pipe(Effect.provide(services)),
)
