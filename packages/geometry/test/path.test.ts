import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import { Path, Video, VideoUI } from "corte-video"
import * as DirectPath from "corte-video/Path"
import { services, skia } from "../../../tests/support.ts"

const read = Schema.decodeSync(Path.Path)
const take = (path: Path.Path, from: number, to: number) => Option.getOrThrow(Path.trim(path, { from, to }))

it("draws measured paths without exposing their representation", () => {
  expectTypeOf<Path.Path>().toExtend<Path.Drawing>()
  expectTypeOf<{ "~corte/Path": string }>().not.toExtend<Path.Drawing>()
  expectTypeOf<typeof DirectPath>().not.toHaveProperty("Drawing")
  const drawing: Path.Drawing = read("M0 0 L1 1")
  expect(Path.toSvg(drawing)).toBe("M0 0 L1 1")
})

it("reads editable commands from relative SVG and keeps curve types and contour order", () => {
  const d = "m5 10 h10 v5 q5 10 10 0 t10 0 s5 12 10 0 a8 4 20 0 1 15 5 z m50 0 l10 0"
  const path = read(d)
  const steps = Path.commands(path)
  expect(steps).toEqual([
    ["M", { x: 5, y: 10 }],
    ["L", { x: 15, y: 10 }],
    ["L", { x: 15, y: 15 }],
    ["Q", { x: 20, y: 25 }, { x: 25, y: 15 }],
    ["Q", { x: 30, y: 5 }, { x: 35, y: 15 }],
    ["C", { x: 35, y: 15 }, { x: 40, y: 27 }, { x: 45, y: 15 }],
    ["A", 8, 4, 20, 0, 1, { x: 60, y: 20 }],
    ["Z"],
    ["M", { x: 55, y: 10 }],
    ["L", { x: 65, y: 10 }],
  ])
  const rebuilt = Result.getOrThrow(Path.fromCommands(steps))
  expect(Path.commands(read(Path.toSvg(rebuilt)))).toEqual(steps)
  expect(Path.length(rebuilt)).toBeCloseTo(Path.length(path), 10)
  expect(Path.sample(rebuilt, 0.65)).toEqual(Path.sample(path, 0.65))
  expect(Path.toSvg(path)).toBe(d)

  const afterClose = Result.getOrThrow(Path.fromCommands(Path.commands(read("M10 10 h20 z v10"))))
  expect(Path.sample(afterClose, 0.9).position).toEqual({ x: 10, y: 15 })
})

it("changes a single cubic control point and makes a reusable measured path", () => {
  const original = read("M0 0 C20 20 60 20 80 0 M100 10 H120")
  const before = Path.commands(original)
  const edited = before.map((command): Path.Command =>
    command[0] === "C" ? ["C", command[1], { ...command[2], y: 60 }, command[3]] : command,
  )
  const result = Result.getOrThrow(Path.fromCommands(edited))
  expect(Path.toSvg(result)).toBe("M 0 0 C 20 20 60 60 80 0 M 100 10 L 120 10")
  expect(Path.toSvg(original)).toBe("M0 0 C20 20 60 20 80 0 M100 10 H120")
  expect(Path.bounds(result).height).toBeGreaterThan(Path.bounds(original).height)
  const start = take(result, 0, 0.25)
  expect(Path.commands(start).map(([kind]) => kind)).toEqual(["M", "C"])
  expect(Path.toSvg(Result.getOrThrow(Path.fromCommands(Path.commands(start))))).toBe(Path.toSvg(start))
})

it("validates command input and keeps its owned commands immutable", () => {
  const point = { x: 12, y: 6 }
  const input: Array<Path.Command> = [
    ["M", { x: 0, y: 0 }],
    ["L", point],
  ]
  const built = Result.getOrThrow(Path.fromCommands(input))
  point.x = 40
  input.push(["Z"])
  const steps = Path.commands(built)
  expect(steps).toEqual([
    ["M", { x: 0, y: 0 }],
    ["L", { x: 12, y: 6 }],
  ])
  expect(Object.isFrozen(steps)).toBe(true)
  expect(Object.isFrozen(steps[0])).toBe(true)
  expect(Object.isFrozen(steps[0][1])).toBe(true)
  expect(Result.isFailure(Path.fromCommands([]))).toBe(true)
  expect(Result.isFailure(Path.fromCommands([["L", point]]))).toBe(true)
  expect(Result.isFailure(Path.fromCommands([["M", point], ["Z"]]))).toBe(true)
  expect(
    Result.isFailure(
      Path.fromCommands([
        ["M", point],
        ["L", { x: Number.NaN, y: 2 }],
      ]),
    ),
  ).toBe(true)
  expect(
    Result.isFailure(
      Path.fromCommands([
        ["M", point],
        ["A", -10, 4, 0, 0, 1, { x: 20, y: 10 }],
      ]),
    ),
  ).toBe(true)
})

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
                  .style({ stroke: { paint: "#FFFFFF", width: 8, cap: "round" } }),
              ),
              h.rect.geometry(size).style({ fill: "#FF0000" }),
            ),
        )
      },
    })
    const brush = Result.getOrThrow(
      Path.fromCommands([
        ["M", { x: 8, y: 18 }],
        ["L", { x: 56, y: 18 }],
      ]),
    )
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
