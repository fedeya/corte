import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte-video"
import type * as Drawn from "../src/render/drawn.ts"
import { layoutText, textBounds } from "../src/render/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"
import { services, skia } from "../../../tests/support.ts"

const white = "#FFFFFF"
const frame = (runs: Scene.Text["runs"]) =>
  Scene.Frame({
    width: 400,
    height: 160,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 400, height: 160, fill: "#000000" }),
        Scene.Text({
          at: { x: 20, y: 110 },
          anchor: { y: "baseline" },
          fontSize: 48,
          fill: white,
          text: (runs ?? []).map(({ text }) => text).join(""),
          ...(runs === undefined ? {} : { runs }),
        }),
      ],
    }),
  })

it.effect("a span moves from where layout put it, and the rest of its line stays", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const still = yield* look(frame([{ text: "AB" }, { text: "CD" }, { text: "EF" }]))
    const moved = yield* look(
      frame([{ text: "AB" }, { text: "CD", translate: { x: 0, y: -50 }, transform: { rotation: 20 } }, { text: "EF" }]),
    )
    // Its ink rises above the line, while the line's first and last letters stay where they were.
    expect(moved.inkRows()[0]).toBeLessThan((still.inkRows()[0] ?? 0) - 30)
    expect(moved.inkColumns()[0]).toBe(still.inkColumns()[0])
    expect(moved.inkColumns().at(-1)).toBe(still.inkColumns().at(-1))
  }).pipe(Effect.provide(services)),
)

it.effect("a word split into a span per letter is drawn where the whole word is, kerning kept", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const whole = yield* look(frame([{ text: "AVATAR" }]))
    const letters = yield* look(
      frame([{ text: "A" }, { text: "V" }, { text: "A" }, { text: "T" }, { text: "A" }, { text: "R" }]),
    )
    expect(letters.inkColumns()).toEqual(whole.inkColumns())
  }).pipe(Effect.provide(services)),
)

it.effect("a span blurs on its own", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const sharp = yield* look(frame([{ text: "AB" }, { text: "CD" }]))
    const soft = yield* look(frame([{ text: "AB" }, { text: "CD", blur: 6 }]))
    // The blur spreads past the glyphs' edges, so more rows have some ink; the first span is untouched.
    const lit = (pixels: Uint8Array) => pixels.filter((value, index) => index % 4 === 0 && value > 8).length
    expect(lit(soft.pixels)).toBeGreaterThan(lit(sharp.pixels))
    expect(soft.inkColumns()[0]).toBe(sharp.inkColumns()[0])
  }).pipe(Effect.provide(services)),
)

it.effect("a span that moves never wraps, and the label's box covers where it went", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const fits = Metrics.width(loaded.fonts, "aaa bbb", 30) + 4
    const text = (moving: boolean): Drawn.Text => ({
      _tag: "Text",
      x: 0,
      y: 0,
      fontSize: 30,
      fill: white,
      maxWidth: fits,
      text: "aaa bbb ccc",
      runs: [{ text: "aaa " }, { text: "bbb ccc", ...(moving ? { translate: { x: 0, y: -200 } } : {}) }],
    })
    const lines = (moving: boolean) =>
      layoutText(text(moving), loaded.fonts).lines.map(({ pieces }) => pieces.map(({ text }) => text).join(""))
    // Still, it wraps between its words; moving, it goes to the next line whole.
    expect(lines(false)).toEqual(["aaa bbb", "ccc"])
    expect(lines(true)).toEqual(["aaa", "bbb ccc"])
    const moved = text(true)
    const laid = layoutText(moved, loaded.fonts)
    expect(textBounds(moved, laid).top).toBeLessThan(laid.bounds.top - 150)
  }).pipe(Effect.provide(services)),
)
