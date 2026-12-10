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
  expect(Path.bounds(edge(value(Path.offset(square, { distance: -3 }))))).toEqual({ x: 3, y: 3, width: 14, height: 14 })
  expect(Path.bounds(edge(value(Path.offset(square, { distance: 3, join: "miter" }))))).toEqual({
    x: -3,
    y: -3,
    width: 26,
    height: 26,
  })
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
  expect(Result.isFailure(Path.union(distant, strip))).toBe(true)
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
                    stroke: { color: "#FFFFFF", width: 1, cap: "round" },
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
