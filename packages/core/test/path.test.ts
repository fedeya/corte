import { expect, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Path, Video, VideoUI } from "corte-video"
import * as DirectPath from "corte-video/Path"
import { services, skia } from "../../../tests/support.ts"

const read = Schema.decodeSync(Path.Path)
const take = (path: Path.Path, from: number, to: number) => Option.getOrThrow(Path.trim(path, { from, to }))

it("decodes an SVG outline as a path with positive finite length", () => {
  const svg = "m 0 0 3 4 h 5"
  const path = read(svg)
  expect(DirectPath.Path).toBe(Path.Path)
  expect(Path.length(path)).toBe(10)
  expect(Schema.encodeSync(Path.Path)(path)).toBe(Path.toSvg(path))
  expect(Path.sample(path, -1)).toEqual({ position: { x: 0, y: 0 }, tangent: { x: 0.6, y: 0.8 } })
  expect(Path.sample(path, 2)).toEqual({ position: { x: 8, y: 4 }, tangent: { x: 1, y: 0 } })
  expect(() => read("M 0 0 L 5")).toThrow("complete SVG path data")
  expect(() => read("M 0 0 L 1e999 0")).toThrow("finite coordinates")
  expect(() => read("M 20 20 L 20 20")).toThrow("positive finite length")
  expect(() => Path.sample(path, Number.NaN)).toThrow("fraction")
  expect(() => Path.trim(path, { from: -Infinity, to: 1 })).toThrow("from")
  expect(() => Path.trim(path, { from: 0, to: Infinity })).toThrow("to")
})

it("samples by distance on nonuniform Béziers and keeps a reusable section of the curve", () => {
  const line = read("M 0 0 C 0 0 0 0 100 0")
  expect(Path.sample(line, 0.5).position.x).toBeCloseTo(50, 8)
  expect(Path.length(take(line, 0.3, 0.8))).toBeCloseTo(50, 8)
  expect(Path.sample(line, 0).tangent).toEqual({ x: 1, y: 0 })

  const wave = read("M 0 0 Q 50 100 100 0 t 100 0")
  const middle = take(wave, 0.25, 0.75)
  expect(Path.toSvg(middle)).toContain("C ")
  expect(Path.length(middle)).toBeCloseTo(Path.length(wave) / 2, 6)
  const tip = Path.sample(wave, 0.75)
  expect(Path.sample(middle, 1)).toEqual({
    position: tip.position,
    tangent: { x: expect.closeTo(tip.tangent.x, 10), y: expect.closeTo(tip.tangent.y, 10) },
  })
  expect(Path.length(take(middle, 0, 0.5))).toBeCloseTo(Path.length(wave) / 4, 6)

  const cusp = read("M 0 0 C 2 0 2 0 0 0")
  expect(Path.sample(cusp, 0.5)).toEqual({ position: { x: expect.closeTo(1.5, 10), y: 0 }, tangent: { x: 1, y: 0 } })
})

it("preserves elliptical arcs when recutting and corrects undersized SVG radii", () => {
  const semicircle = read("M 0 0 A 10 10 0 0 1 100 0")
  expect(Path.length(semicircle)).toBeCloseTo(Math.PI * 50, 8)
  expect(Path.sample(semicircle, 0.5).position).toEqual({ x: expect.closeTo(50, 8), y: expect.closeTo(-50, 8) })
  const quarter = take(semicircle, 0, 0.5)
  expect(Path.toSvg(quarter)).toContain("A 50 50")
  expect(Path.length(read(Path.toSvg(quarter)))).toBeCloseTo(Math.PI * 25, 8)

  const ellipse = read("M 3 5 A 80 20 38 1 1 94 42")
  const clipped = take(ellipse, 0.19, 0.87)
  expect(Path.length(clipped)).toBeCloseTo(Path.length(ellipse) * 0.68, 7)
  expect(Path.length(read(Path.toSvg(clipped)))).toBeCloseTo(Path.length(clipped), 7)
  expect(Path.sample(clipped, 0.5).position).toEqual({
    x: expect.closeTo(Path.sample(ellipse, 0.53).position.x, 7),
    y: expect.closeTo(Path.sample(ellipse, 0.53).position.y, 7),
  })
})

it("measures short reversals at the start of a cubic", () => {
  const path = read("M 0 0 C -50 0 1000 0 1000 0")
  const turnaround = 1 / 43
  const remaining = 1 - turnaround
  const minimum = -150 * remaining ** 2 * turnaround + 3000 * remaining * turnaround ** 2 + 1000 * turnaround ** 3
  const total = 1000 - 2 * minimum
  expect(Path.length(path)).toBeCloseTo(total, 8)
  expect(Path.sample(path, 1 / total)).toEqual({
    position: { x: expect.closeTo(-1, 8), y: 0 },
    tangent: { x: -1, y: 0 },
  })
  const firstThree = take(path, 0, 3 / total)
  expect(Path.length(firstThree)).toBeCloseTo(3, 8)
  expect(Path.sample(firstThree, 1)).toEqual({
    position: { x: expect.closeTo(3 + 2 * minimum, 8), y: 0 },
    tangent: { x: 1, y: 0 },
  })
})

it("keeps contours separate and includes zero-length dots as the reveal reaches them", () => {
  const path = read("M 0 0 L 10 0 M 60 100 L 60 100 M 100 0 L 110 0")
  expect(Path.sample(path, 0.5)).toEqual({ position: { x: 10, y: 0 }, tangent: { x: 1, y: 0 } })
  expect(Path.toSvg(take(path, 0, 0.5))).toBe("M 0 0 L 10 0 M 60 100 L 60 100")
  expect(Path.toSvg(take(path, 0.25, 0.75))).toBe("M 5 0 L 10 0 M 60 100 L 60 100 M 100 0 L 105 0")
  expect(Path.sample(take(path, 0.5, 1), 0).position).toEqual({ x: 100, y: 0 })
  expect(take(path, -0.2, 1.2)).toBe(path)
  expect(Option.isNone(Path.trim(path, { from: 0, to: 0 }))).toBe(true)
  expect(Option.isNone(Path.trim(path, { from: 0.75, to: 0.25 }))).toBe(true)
})

it("keeps complete contours closed and opens cut contours", () => {
  const path = read("M 0 0 H 10 V 10 H 0 Z M 100 0 h 40")
  expect(Path.length(path)).toBe(80)
  expect(Path.toSvg(take(path, 0, 0.5))).toBe("M 0 0 L 10 0 L 10 10 L 0 10 Z")
  expect(Path.toSvg(take(path, 0.25, 0.5))).toBe("M 10 10 L 0 10 L 0 0")
  expect(Path.sample(take(path, 0, 0.5), 1)).toEqual({ position: { x: 0, y: 0 }, tangent: { x: 0, y: -1 } })
})

it.effect("draws a prepared path as a brush mask and keeps the picture hidden before the stroke", () =>
  Effect.gen(function* () {
    const size = { width: 64, height: 36 }
    const Reveal = Video.view({
      name: "PathReveal",
      props: Schema.Struct({ brush: Path.Path, progress: Schema.Finite }),
      view: (h) => {
        const { brush, progress } = h.props
        const visible = Path.trim(brush, { from: 0, to: progress })
        return h.group.geometry(size).children(
          Option.isSome(visible) &&
            h.group.geometry(size).children(
              h.mask(
                h.path
                  .geometry({ at: { x: 0, y: 0 }, ...size })
                  .source(visible.value)
                  .style({ stroke: { color: "#FFFFFF", width: 8, cap: "round" } }),
              ),
              h.rect.geometry(size).style({ fill: "#FF0000" }),
            ),
        )
      },
    })
    const brush = read("M 8 18 H 56")
    const { canvas } = yield* skia({})
    const render = (progress: number) =>
      VideoUI.prerender(Reveal, { brush, progress }, size).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
    const pixel = (pixels: Uint8Array, x: number, y: number) => {
      const offset = (y * size.width + x) * 4
      return [...pixels.subarray(offset, offset + 4)]
    }

    expect((yield* render(0)).every((channel) => channel === 0)).toBe(true)
    const half = yield* render(0.5)
    expect(pixel(half, 20, 18)).toEqual([255, 0, 0, 255])
    expect(pixel(half, 20, 26)).toEqual([0, 0, 0, 0])
    expect(pixel(half, 46, 18)).toEqual([0, 0, 0, 0])
    expect(yield* render(0.5)).toEqual(half)
    expect(pixel(yield* render(1), 46, 18)).toEqual([255, 0, 0, 255])
  }).pipe(Effect.provide(services)),
)
