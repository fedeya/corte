import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import { Scene, Space } from "corte-video"
import * as Filters from "../src/internal/filters.ts"
import { skia, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// Colors as CSS writes them, read into sRGB with optional alpha; gradients and palettes
// worked out in loops.

const viewport = { width: 40, height: 20 }
const filled = (fill: Scene.Paint) =>
  Scene.Frame({
    width: viewport.width,
    height: viewport.height,
    root: Scene.Group({ children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill })] }),
  })
const fillOf = (frame: Scene.Frame) => {
  const [first] = frame.root.children
  return first !== undefined && first._tag === "Rect" ? first.fill : undefined
}

it.effect("reads hex, short hex, rgb() and hsl(), with commas or without, into #rrggbb", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["#FFFAED", "#FFFAED"],
      ["#f0d", "#FF00DD"],
      ["rgb(255, 0, 220)", "#FF00DC"],
      ["rgb(255 0 220)", "#FF00DC"],
      ["rgb(100% 0% 50%)", "#FF0080"],
      ["hsl(0 100% 50%)", "#FF0000"],
      ["hsl(120, 100%, 25%)", "#008000"],
      ["hsl(-120deg 100% 50%)", "#0000FF"],
      ["hsl(0.5turn 100% 50%)", "#00FFFF"],
      ["hsl(720 0% 100%)", "#FFFFFF"],
      ["  HSL(60 100% 50%)  ", "#FFFF00"],
    ]
    for (const [written, read] of cases) {
      const frame = yield* Scene.decode(filled(written))
      expect(fillOf(frame), written).toBe(read)
    }
  }),
)

it.effect("reads names and CSS Color 4's other forms, and maps what's past sRGB into it", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["tomato", "#FF6347"],
      ["RebeccaPurple", "#663399"],
      ["rgb(0 0 0 / 1)", "#000000"],
      ["#ff0000ff", "#FF0000"],
      ["hsl(1rad 50% 50%)", "#BFBA40"],
      ["hwb(200 10% 20%)", "#1A91CC"],
      ["lab(50% 40 59)", "#BF5702"],
      ["oklch(70% 0.15 200)", "#00B7C0"],
      // Past sRGB: chroma comes down until it fits, so it stays the same hue, not a clipped one.
      ["oklch(70% 0.4 30)", "#FF5843"],
      ["color(display-p3 1 0 0)", "#FF0B0C"],
    ]
    for (const [written, read] of cases) {
      const frame = yield* Scene.decode(filled(written))
      expect(fillOf(frame), written).toBe(read)
    }
  }),
)

it.effect("turns a hue with the frame, and draws what it reads", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const red = yield* look(yield* Scene.decode(filled("hsl(0 100% 50%)")))
    const blue = yield* look(yield* Scene.decode(filled(`hsl(${2 * 120} 100% 50%)`)))
    expect(red.at(20, 10)).toEqual([255, 0, 0])
    expect(blue.at(20, 10)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("preserves CSS alpha through scene decoding, including gamut mapping", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["transparent", "#00000000"],
      ["#f0d8", "#FF00DD88"],
      ["#ff00dc80", "#FF00DC80"],
      ["rgba(255, 0, 0, 0.5)", "#FF000080"],
      ["rgb(0 0 0 / 50%)", "#00000080"],
      ["hsl(120 100% 50% / 25%)", "#00FF0040"],
      ["oklch(70% 0.4 30 / 50%)", "#FF584380"],
    ]
    for (const [written, read] of cases) {
      const frame = yield* Scene.decode(filled(written))
      expect(fillOf(frame), written).toBe(read)
      expect(fillOf(yield* Scene.decode(frame)), written).toBe(read)
    }
  }),
)

it.effect("composes color alpha with the paint, layer and background independently", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const sample = Effect.fnUntraced(function* (fill: Scene.Paint, background?: string) {
      const frame = yield* Scene.decode(filled(fill))
      const pixels = yield* canvas.rgba(frame, { background })
      return [...pixels.subarray(20 * 4, 21 * 4)]
    })
    expect(yield* sample("rgba(255, 0, 0, 0.5)")).toEqual([255, 0, 0, 128])
    expect(yield* sample("transparent")).toEqual([0, 0, 0, 0])
    expect(yield* sample("transparent", "#0000FF80")).toEqual([0, 0, 255, 128])
    expect(yield* sample("#FF000080", "blue")).toEqual([128, 0, 127, 255])
    const fade = Scene.Paint.Linear({
      from: { x: 0, y: 0 },
      to: { x: 41, y: 0 },
      stops: [
        { offset: 0, color: "#FF000080", opacity: 0.5 },
        { offset: 1, color: "transparent" },
      ],
    })
    expect(yield* sample(fade)).toEqual([255, 0, 0, 32])
  }).pipe(Effect.provide(services)),
)

it.effect("refuses invalid CSS colors, saying what to write", () =>
  Effect.gen(function* () {
    for (const wrong of ["reddish", "hsl(0 100%)", "rgb(a b c)", "rgba(0, 0, 0, bad)", "#12345", "#1234567"]) {
      const exit = yield* Effect.exit(Scene.decode(filled(wrong)))
      expect(Exit.isFailure(exit), wrong).toBe(true)
      expect(String(exit), wrong).toContain("Expected a CSS color")
    }
  }),
)

it.effect("takes gradient stops and dither palettes made in a loop, and needs a stop and two colors", () =>
  Effect.gen(function* () {
    const stops = Array.from({ length: 7 }, (_, index) => ({ offset: index / 6, color: `hsl(${index * 60} 100% 50%)` }))
    const rainbow = yield* Scene.decode(filled({ _tag: "Linear", from: { x: 0, y: 0 }, to: { x: 40, y: 0 }, stops }))
    const fill = fillOf(rainbow)
    expect(typeof fill === "object" && "stops" in fill ? fill.stops.map(({ color }) => color) : []).toEqual([
      "#FF0000",
      "#FFFF00",
      "#00FF00",
      "#00FFFF",
      "#0000FF",
      "#FF00FF",
      "#FF0000",
    ])
    const none = yield* Effect.exit(
      Scene.decode(filled({ _tag: "Linear", from: { x: 0, y: 0 }, to: { x: 40, y: 0 }, stops: [] })),
    )
    expect(Exit.isFailure(none)).toBe(true)

    const palette = Array.from({ length: 4 }, (_, index) => `hsl(120 60% ${10 + index * 25}%)`)
    expect(Schema.decodeExit(Filters.DitherParams)({ palette })._tag).toBe("Success")
    expect(Schema.decodeExit(Filters.DitherParams)({ palette: ["#000000"] })._tag).toBe("Failure")
  }),
)

it("keeps RGB inputs from silently dropping alpha", () => {
  expect(Schema.decodeExit(Filters.DitherParams)({ palette: ["red", "#0000FF80"] })._tag).toBe("Failure")
  expect(Schema.decodeExit(Filters.GradientMapParams)({ colors: ["red", "transparent"] })._tag).toBe("Failure")
  expect(Schema.decodeExit(Space.Thing)({ mesh: "card", color: "rgb(255 0 0 / 50%)" })._tag).toBe("Failure")
  expect(Schema.decodeExit(Space.Thing)({ mesh: "card", color: "red" })._tag).toBe("Success")
})

const Card = spaceSource("Card", { meshes: { card: Space.plane({ width: 4, height: 4 }) } })

it.effect.skipIf(!spaceReady)("colors things in 3D the same way", () =>
  Effect.gen(function* () {
    const canvas = { width: 20, height: 20, rgba: new Uint8Array(20 * 20 * 4) }
    yield* (yield* Card[PrepareId]).fill(
      canvas,
      {
        ...Card.with({
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 2 } },
          light: { direction: [0, 0, 1], ambient: 1 },
          things: [{ mesh: "card", color: "hsl(240 100% 50%)", material: { unlit: true } }],
        }),
        x: 0,
        y: 0,
        width: 20,
        height: 20,
      }.params,
    )
    expect([...canvas.rgba.subarray((10 * 20 + 10) * 4, (10 * 20 + 10) * 4 + 3)]).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)
