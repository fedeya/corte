import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Scene } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

// A gradient and `Scene.colorInterpolator` mix two colors by one rule: what the renderer shows a
// share of the way along a gradient is the color the interpolator gives at that share.

const width = 200
const height = 4
const interpolations = Scene.ColorInterpolation.literals
const pairs: ReadonlyArray<readonly [string, string]> = [
  ["#FF0000", "#0000FF"],
  ["#1D2B53", "#FF77A8"],
  ["#000000", "#FFFFFF"],
  ["#FFFFFF", "#3FA8FF"],
  ["#FF3B3B", "#B53BFF"],
  ["#FF0000", "transparent"],
  ["#00FF0080", "#FF00FF"],
]

const channels = (hex: string) => {
  const byte = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16)
  return [byte(1), byte(3), byte(5), hex.length === 9 ? byte(7) : 255] as const
}

it.effect("draws a gradient's colors where the color interpolator puts them, in every interpolation", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    for (const interpolation of interpolations) {
      const mix = Scene.colorInterpolator(interpolation)
      const frame = Scene.Frame({
        width,
        height: height * pairs.length,
        root: Scene.Group({
          children: pairs.map(([from, to], row) =>
            Scene.Rect({
              at: { x: 0, y: row * height },
              width,
              height,
              fill: Scene.Paint.Linear({
                from: { x: 0, y: 0 },
                to: { x: width, y: 0 },
                interpolation,
                stops: [
                  { offset: 0, color: from },
                  { offset: 1, color: to },
                ],
              }),
            }),
          ),
        }),
      })
      const pixels = yield* canvas.rgba(yield* Schema.decodeEffect(Scene.Frame)(frame))
      pairs.forEach(([from, to], row) => {
        for (let x = 5; x < width; x += 19) {
          const at = ((row * height + 1) * width + x) * 4
          const drawn = [...pixels.subarray(at, at + 4)]
          const expected = channels(mix(from, to, (x + 0.5) / width))
          const label = `${interpolation} ${from}→${to} at ${x}: drawn ${drawn}, mixed ${expected}`
          expect(Math.abs(drawn[3]! - expected[3]), label).toBeLessThanOrEqual(2)
          // A nearly clear pixel keeps too few bits of its color to compare.
          if (expected[3] < 32) continue
          for (const channel of [0, 1, 2]) {
            expect(Math.abs(drawn[channel]! - expected[channel]!), label).toBeLessThanOrEqual(3)
          }
        }
      })
    }
  }).pipe(Effect.provide(services)),
)

it("mixes red to blue through OKLab unless asked otherwise, and fades to transparent without darkening", () => {
  expect(Scene.colorInterpolator("oklab")("red", "blue", 0.5)).toBe("#8C53A2")
  expect(Scene.colorInterpolator("srgb")("red", "blue", 0.5)).toBe("#800080")
  expect(Scene.colorInterpolator("oklab")("#FF0000", "transparent", 0.5)).toBe("#FF000080")
  // The shorter way round from red to violet passes magenta; the longer one passes green.
  const [, shortGreen] = channels(Scene.colorInterpolator("oklch")("#FF3B3B", "#B53BFF", 0.5))
  const [, longGreen] = channels(Scene.colorInterpolator("oklch longer hue")("#FF3B3B", "#B53BFF", 0.5))
  expect(longGreen).toBeGreaterThan(shortGreen + 64)
  // White has no hue, so it takes the other end's.
  const [red, , blue] = channels(Scene.colorInterpolator("oklch")("#FFFFFF", "#3FA8FF", 0.5))
  expect(blue).toBeGreaterThan(red)
})
