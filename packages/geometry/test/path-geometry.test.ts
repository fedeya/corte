import { expect, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import { Path, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const path = Schema.decodeSync(Path.Path)
const region = Schema.decodeSync(Path.Region)
const value = Result.getOrThrow
const edge = (area: Path.Region) => Option.getOrThrow(Path.boundary(area))

it("bounds actual curve extrema, independent of moves, control points, and paint", () => {
  expect(Path.bounds(path("M1000 900 M0 0 Q8 20 16 0 M-1000 -900"))).toEqual({ x: 0, y: 0, width: 16, height: 10 })
  expect(Path.bounds(path("M0 0 H20"))).toEqual({ x: 0, y: 0, width: 20, height: 0 })
  expect(Path.bounds(path("M0 0 A20 10 0 0 1 40 0"))).toEqual({ x: 0, y: -10, width: 40, height: 10 })
  const radius = Math.sqrt(250)
  expect(
    Path.bounds(
      path(
        "M14.14213562373095 14.14213562373095 A20 10 45 1 1 -14.14213562373095 -14.14213562373095 A20 10 45 1 1 14.14213562373095 14.14213562373095Z",
      ),
    ),
  ).toEqual({
    x: expect.closeTo(-radius, 9),
    y: expect.closeTo(-radius, 9),
    width: expect.closeTo(2 * radius, 9),
    height: expect.closeTo(2 * radius, 9),
  })
})

it("subdivides the distance on each contour separately and omits the duplicate closed seam", () => {
  const input = path("M0 0 H10 M20 0 H24 V4 H20 Z M50 2")
  expect(Path.resample(input, { maxSpacing: 4 })).toEqual([
    {
      closed: false,
      points: [
        { x: 0, y: 0 },
        { x: expect.closeTo(10 / 3, 12), y: 0 },
        { x: expect.closeTo(20 / 3, 12), y: 0 },
        { x: 10, y: 0 },
      ],
    },
    {
      closed: true,
      points: [
        { x: 20, y: 0 },
        { x: 24, y: 0 },
        { x: 24, y: 4 },
        { x: 20, y: 4 },
      ],
    },
    { closed: false, points: [{ x: 50, y: 2 }] },
  ])
  const separated = path("M0 0 H1e17 M0 20 H1")
  expect(Path.resample(separated, { maxSpacing: 1e16 })[1]?.points).toEqual([
    { x: 0, y: 20 },
    { x: 1, y: 20 },
  ])
  expect(() => Path.resample(input, { maxSpacing: 0 })).toThrow("maxSpacing")
  expect(() => Path.resample(input, { maxSpacing: 1e-10 })).toThrow("increase maxSpacing")
  expect(Path.resample(path("M0 0 H1e-100"), { maxSpacing: 1e308 })[0]?.points).toEqual([
    { x: 0, y: 0 },
    { x: 1e-100, y: 0 },
  ])
})

it("warps subdivided curves, keeping corners, closed seams and distinct contours", () => {
  const source = path("M0 0 H12 V4 Z M20 0 H24")
  const warped = value(Path.warp(source, ({ x, y }) => ({ x, y: y + (x * x) / 4 }), { maxSegmentLength: 5 }))
  const d = Path.toSvg(warped)
  expect(d).toContain("M 0 0 L 4 4 L 8 16 L 12 36 L 12 40")
  expect(d).toContain("Z M 20 100 L 24 144")
  expect(Path.length(warped)).toBeGreaterThan(Path.length(source))
  expect(Result.isFailure(Path.warp(source, () => ({ x: 0, y: 0 })))).toBe(true)
  expect(Result.isFailure(Path.warp(source, () => ({ x: Infinity, y: 0 })))).toBe(true)
  expect(Result.isFailure(Path.warp(source, (point) => point, { maxSegmentLength: Number.NaN }))).toBe(true)
})

it("combines filled areas, closes open contours, and represents edge-only contact as empty", () => {
  const left = value(Path.region(path("M0 0 H20 V20 H0")))
  const right = region("M10 5 H30 V25 H10 Z")
  const touching = region("M20 0 H30 V20 H20 Z")
  expect(Path.bounds(edge(value(Path.union(left, right))))).toEqual({ x: 0, y: 0, width: 30, height: 25 })
  expect(Path.bounds(edge(value(Path.intersect(left, right))))).toEqual({ x: 10, y: 5, width: 10, height: 15 })
  expect(Option.isNone(Path.boundary(value(Path.intersect(left, touching))))).toBe(true)
  expect(Option.isNone(Path.boundary(value(Path.region(path("M0 0 H10")))))).toBe(true)
  expect(Option.isNone(Path.boundary(region("M0 0 C0 0 0 0 0 0 Z")))).toBe(true)
  expect(Path.toSvg(region("M10 10"))).toBe(Path.toSvg(region("M0 0")))
  expect(Schema.encodeSync(Path.Region)(left)).toEqual(Path.toSvg(left))
  const big = path("M1e39 0 V10 H2e39 V0 Z")
  expect(Result.isFailure(Path.region(big))).toBe(true)
})

it("offsets both edges of a ring, grows away holes, and can erase an area", () => {
  const shape = path("M0 0 H50 V50 H0 Z M10 10 H40 V40 H10 Z")
  const ring = value(Path.region(shape, { fillRule: "evenodd" }))
  const center = region("M24 24 H26 V26 H24 Z")
  const hasCenter = (area: Path.Region) => Option.isSome(Path.boundary(value(Path.intersect(center, area))))
  expect(hasCenter(ring)).toBe(false)
  expect(hasCenter(value(Path.region(shape)))).toBe(true)
  expect(hasCenter(value(Path.offset(ring, { distance: 3 })))).toBe(false)
  expect(hasCenter(value(Path.offset(ring, { distance: 16 })))).toBe(true)
  expect(Option.isNone(Path.boundary(value(Path.offset(ring, { distance: -16 }))))).toBe(true)
  expect(value(Path.offset(ring, { distance: 0 }))).toBe(ring)
  expect(Result.isFailure(Path.offset(ring, { distance: Infinity }))).toBe(true)
  const square = region("M0 0 H20 V20 H0 Z")
  const corner = region("M-2.1 -2.1 h0.2 v0.2 h-0.2 Z")
  const coversCorner = (area: Path.Region) => Option.isSome(Path.boundary(value(Path.intersect(corner, area))))
  expect(coversCorner(value(Path.offset(square, { distance: 3, join: "bevel" })))).toBe(false)
  expect(coversCorner(value(Path.offset(square, { distance: 3 })))).toBe(true)
  expect(Path.bounds(edge(value(Path.offset(square, { distance: -3 }))))).toEqual({ x: 3, y: 3, width: 14, height: 14 })
  expect(Path.bounds(edge(value(Path.offset(square, { distance: 3, join: "miter" }))))).toEqual({
    x: -3,
    y: -3,
    width: 26,
    height: 26,
  })
})

it("moves the whole curved boundary from the first small offset in either direction", () => {
  const spark = region(
    "M390 108 C411 240 457 281 603 314 C470 344 416 388 390 520 C359 391 312 344 176 314 C316 285 365 236 390 108 Z",
  )
  for (const sign of [-1, 1]) {
    expect(Path.toSvg(value(Path.offset(spark, { distance: sign * 1e-30 })))).toBe(Path.toSvg(spark))
    for (const distance of [0.00001, 0.00025, 0.0003, 0.0005, 0.01]) {
      const moved = edge(value(Path.offset(spark, { distance: sign * distance })))
      expect(Path.toSvg(moved)).toContain("C")
      expect(Path.resample(moved, { maxSpacing: 2 })).toHaveLength(1)
      const bounds = Path.bounds(moved)
      for (const change of [bounds.width - 427, bounds.height - 412]) {
        expect(sign * change).toBeGreaterThan(distance)
        expect(sign * change).toBeLessThan(12 * distance)
      }
    }
  }
  for (const distance of [0.4, 24]) {
    const expanded = value(Path.offset(spark, { distance }))
    const restored = edge(value(Path.offset(expanded, { distance: -distance })))
    expect(Path.resample(restored, { maxSpacing: 2 })).toHaveLength(1)
    expect(Path.bounds(restored).width).toBeCloseTo(427, 2)
    expect(Path.bounds(restored).height).toBeCloseTo(412, 2)
  }
  const small = region("M0 0H1V1H0Z")
  expect(Path.bounds(edge(value(Path.offset(small, { distance: 0.0003, join: "miter" })))).width).toBeCloseTo(1.0006, 6)
})

it("offsets thin and widely separated contours independently of the overall width", () => {
  const strip = region("M0 0 H200000 V2 H0 Z")
  expect(Option.isNone(Path.boundary(value(Path.offset(strip, { distance: -1 }))))).toBe(true)
  expect(Path.bounds(edge(value(Path.offset(strip, { distance: 1 })))).height).toBe(4)
  const islands = region("M0 0 H10 V10 H0 Z M200000 0 h10 v10 h-10 Z")
  const inset = edge(value(Path.offset(islands, { distance: -1 })))
  expect(Path.bounds(inset)).toEqual({ x: 1, y: 1, width: 200_008, height: 8 })
  expect(Path.resample(inset, { maxSpacing: 1 }).map(({ points }) => points.length)).toEqual([32, 32])
})

it.effect("keeps circular cuts across a gap, at contact, overlapping and repeated", () =>
  Effect.gen(function* () {
    const size = { width: 1800, height: 900 }
    const Plate = Video.view({
      name: "Bites",
      props: Schema.Struct({ area: Path.Region }),
      view: (h) => h.path.geometry(size).source(h.props.area).style({ fill: "#FFFFFF" }),
    })
    const { canvas } = yield* skia({})
    const render = (area: Path.Region) =>
      VideoUI.prerender(Plate, { area }, size).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
    const bite = (x: number) => region(`M${x} 405a122 122 0 1 0 244 0a122 122 0 1 0 -244 0Z`)
    const plate = region("M100 100H1700V820H100Z")
    const covered = (bytes: Uint8Array, index: number) => (bytes[index] ?? 0) >= 128
    for (const x of [102.1, 1288, 1288.1]) {
      const circle = bite(x)
      const once = value(Path.subtract(plate, circle))
      expect(Option.isNone(Path.boundary(value(Path.subtract(circle, bite(x)))))).toBe(true)
      expect(Option.isNone(Path.boundary(value(Path.intersect(once, circle))))).toBe(true)
      const restored = value(Path.union(once, circle))
      expect(Option.isNone(Path.boundary(value(Path.subtract(plate, restored))))).toBe(true)
      const twice = value(Path.subtract(once, bite(x)))
      const original = yield* render(once)
      const repeated = yield* render(twice)
      let changed = 0
      for (let i = 3; i < original.length; i += 4) {
        if (covered(repeated, i) !== covered(original, i)) changed++
      }
      expect(changed).toBe(0)
    }
    const once = value(Path.subtract(plate, bite(1288)))
    for (const x of [1043, 1044, 1045]) {
      const cut = value(Path.subtract(once, bite(x)))
      const pixels = yield* render(cut)
      const filled = (x: number, y: number) => covered(pixels, (y * size.width + x) * 4 + 3)
      expect(filled(1410, 405)).toBe(false)
      expect(filled(1166, 405)).toBe(false)
      expect(filled(1286, 405)).toBe(false)
      expect(filled(1287, 405)).toBe(x === 1043)
      expect(filled(1289, 405)).toBe(false)
      expect(filled(1288, 380)).toBe(true)
      expect(filled(1288, 430)).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it("keeps nearby vertices and curve handles distinct between operations", () => {
  const circle = region("M0.1 405a122 122 0 1 0 244 0a122 122 0 1 0 -244 0")
  expect(Option.isNone(Path.boundary(value(Path.subtract(circle, circle))))).toBe(true)
  const flat = path("M0 0 Q100.000001 100 100 100 L0 100Z")
  expect(Path.toSvg(value(Path.region(flat)))).toContain("100.000001")
  const left = region("M0 0 H100 V100 H0 Z")
  const right = region("M100.000001 0 H200 V100 H100.000001 Z")
  expect(Path.resample(edge(value(Path.union(left, right))), { maxSpacing: 5 })).toHaveLength(2)
})

it("preserves thin shapes authored far from the origin", () => {
  const strip = region("M100000000 0 H100000001 V10 H100000000 Z")
  const moving = region("M100000000 5 H100000002 V15 H100000000 Z")
  expect(Path.bounds(edge(strip))).toEqual({ x: 100_000_000, y: 0, width: 1, height: 10 })
  expect(Path.bounds(edge(value(Path.intersect(strip, moving))))).toEqual({ x: 100_000_000, y: 5, width: 1, height: 5 })
  expect(Path.bounds(edge(value(Path.offset(strip, { distance: 1, join: "miter" }))))).toEqual({
    x: 99_999_999,
    y: -1,
    width: 3,
    height: 12,
  })
  const distant = region("M0 0 H1 V10 H0 Z")
  expect(
    Path.resample(edge(value(Path.union(distant, strip))), { maxSpacing: 1 }).map(({ points }) => points.length),
  ).toEqual([22, 22])
  expect(Result.isFailure(Path.region(path("M0 0 H1e24 V10 H0 Z")))).toBe(true)
  const huge = region("M1e24 0 h1e15 v1e15 h-1e15 Z")
  expect(Result.isFailure(Path.union(distant, huge))).toBe(true)
  expect(Result.isFailure(Path.region(path("M0 0 H1e-50 V1e-50 H0 Z")))).toBe(true)
  const wide = path("M-1e308 0 V10 M1e308 0 v10 h1e300 v-10 Z")
  expect(Result.isFailure(Path.region(wide))).toBe(true)
})

it.effect("paints a region's hole and keeps an empty region active as a mask or clip", () =>
  Effect.gen(function* () {
    const size = { width: 64, height: 36 }
    const Mask = Video.view({
      name: "CutoutMask",
      props: Schema.Struct({ area: Path.Region, clip: Schema.Boolean }),
      view: (h) => {
        const { area, clip } = h.props
        const red = h.rect.geometry(size).style({ fill: "#FF0000" })
        return clip
          ? h.group
              .geometry(size)
              .style({ clip: { d: Path.toSvg(area) } })
              .children(red)
          : h.group.geometry(size).children(
              red,
              h.mask(
                h.path
                  .geometry(size)
                  .source(area)
                  .style({
                    fill: "#FFFFFF",
                    stroke: { paint: "#FFFFFF", width: 1, cap: "round" },
                    fillRule: "evenodd",
                  }),
              ),
            )
      },
    })
    const card = region("M2 2 H62 V34 H2 Z")
    const window = region("M20 10 H44 V26 H20 Z")
    const cutout = value(Path.subtract(card, window))
    const empty = value(Path.subtract(card, card))
    const { canvas } = yield* skia({})
    const alpha = (pixels: Uint8Array, x: number, y: number) => pixels[(y * size.width + x) * 4 + 3]
    for (const clip of [false, true]) {
      const render = (area: Path.Region) =>
        VideoUI.prerender(Mask, { area, clip }, size).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
      const cut = yield* render(cutout)
      expect(alpha(cut, 8, 8)).toBe(255)
      expect(alpha(cut, 32, 18)).toBe(0)
      expect((yield* render(empty)).every((byte) => byte === 0)).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it("tests a batch of local points against the fill, its hole and both rims in input order", () => {
  const ring = region("M-6 -6H6V6H-6Z M-2 -2V2H2V-2Z")
  const points = [0, -2, 4, 7, 6, 0].map((x) => ({ x, y: 0 }))
  const packed = new Float64Array(points.flatMap(({ x, y }) => [x, y]))
  const hits = new Uint8Array([0, 1, 1, 0, 1, 0])
  expect(value(Path.membership(ring, points))).toEqual(hits)
  expect(value(Path.membership(ring, packed))).toEqual(hits)
  expect(value(Path.membership(ring, []))).toHaveLength(0)
  expect(value(Path.membership(region("M0 0"), points))).toEqual(new Uint8Array(points.length))
  for (const sites of [packed.subarray(1), new Float64Array([1, Infinity]), [{ x: Number.NaN, y: 1 }]]) {
    expect(Path.membership(ring, sites)).toMatchObject({ failure: { operation: "membership" } })
  }
})

it("turns SVG into editable cubic commands, preserving moves, closing edges and zero-length drawings", () => {
  const svg = "M0 0 h6 q3 6 6 0 z l3 0 M4 4 L4 4 Z M7 8"
  const contours = value(Path.cubicContours(svg))
  expect(value(Path.cubicContours(path(svg)))).toEqual(contours)
  expect(contours.every(Schema.is(Path.CubicContour))).toBe(true)
  expect(contours.map(({ start, curves, closed }) => [start, curves.length, closed])).toEqual([
    [{ x: 0, y: 0 }, 3, true],
    [{ x: 0, y: 0 }, 1, false],
    [{ x: 4, y: 4 }, 1, true],
    [{ x: 7, y: 8 }, 0, false],
  ])
  expect(contours[0]?.curves).toEqual([
    ["C", { x: 2, y: 0 }, { x: 4, y: 0 }, { x: 6, y: 0 }],
    ["C", { x: 8, y: 4 }, { x: 10, y: 4 }, { x: 12, y: 0 }],
    ["C", { x: expect.closeTo(8), y: 0 }, { x: expect.closeTo(4), y: 0 }, { x: 0, y: 0 }],
  ])
  expect(value(Path.cubicContours("M1 1 l0 0"))[0]?.curves).toHaveLength(1)
  for (const bad of ["M0", "M0 0 H1e999", "M1e308 0 l1e308 0"]) {
    expect(Path.cubicContours(bad)).toMatchObject({ failure: { operation: "cubicContours" } })
  }
})

it("preserves an arc's endpoints, then draws shorthand curves from the authored endpoint", () => {
  const [quarter] = value(Path.cubicContours("M10 0 A10 10 0 0 1 0 10"))
  expect(quarter?.curves).toHaveLength(1)
  const [arc] = value(Path.cubicContours("M0 0 A10 10 0 0 1 20 0 s5 5 10 0"))
  expect(arc?.curves).toHaveLength(3)
  expect(arc?.curves[0]?.[3]).toEqual({ x: expect.closeTo(10), y: expect.closeTo(-10) })
  expect(arc?.curves[1]?.[3]).toEqual({ x: 20, y: 0 })
  expect(arc?.curves[2]).toEqual(["C", { x: 20, y: 0 }, { x: 25, y: 5 }, { x: 30, y: 0 }])
  if (arc === undefined) throw new Error("missing arc")
  const rebuilt = value(Path.fromCommands([["M", arc.start], ...arc.curves]))
  expect(Path.bounds(rebuilt).width).toBe(30)
})

it("keeps a long arc when the gap between its endpoints is smaller than a pixel", () => {
  for (const sweep of [0, 1]) {
    const svg = `M0 0 A100 100 0 1 ${sweep} 0.000001 0`
    for (const input of [svg, path(svg)]) {
      const [circle] = value(Path.cubicContours(input))
      if (circle === undefined) throw new Error("missing circle")
      expect(circle.curves).toHaveLength(4)
      expect(circle.curves.at(-1)?.[3]).toEqual({ x: 0.000001, y: 0 })
      const rebuilt = value(Path.fromCommands([["M", circle.start], ...circle.curves]))
      const box = Path.bounds(rebuilt)
      expect(box.width).toBeCloseTo(200, 5)
      expect(box.height).toBeCloseTo(200, 5)
      expect(box.y).toBeCloseTo(sweep === 1 ? -200 : 0, 5)
    }
  }
})
