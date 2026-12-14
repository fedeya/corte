import { ringsOf } from "@corte/shapes/Spline"
import { expect, it } from "@effect/vitest"
import { Space } from "corte-video"
import { Schema } from "effect"

// Curves: one value a tube is swept along and a thing rides, measured by length and framed the
// same way for both.

type Vec3 = Space.Vec3

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const apart = (a: Vec3, b: Vec3) => Math.hypot(...minus(a, b))
const degrees = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI

/** Where a thing's +z and +y go, turned by `rotation` round x, then y, then z, in degrees. */
const axes = ([x, y, z]: Vec3) => {
  const [a, b, c] = [(x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180]
  const turn = (v: Vec3): Vec3 => {
    const rx: Vec3 = [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)]
    const ry: Vec3 = [rx[0] * Math.cos(b) + rx[2] * Math.sin(b), rx[1], -rx[0] * Math.sin(b) + rx[2] * Math.cos(b)]
    return [ry[0] * Math.cos(c) - ry[1] * Math.sin(c), ry[0] * Math.sin(c) + ry[1] * Math.cos(c), ry[2]]
  }
  return { front: turn([0, 0, 1]), top: turn([0, 1, 0]) } satisfies Record<string, Vec3>
}

/** Where on `curve` `distance` along is, and which way it goes there, from its turn. */
const at = (curve: Space.Curve, distance: number) => {
  const place = Space.onCurve(curve, { distance })
  return { ...place, forward: axes(place.rotation).front }
}

// Uneven points: bunched at the start, far apart at the end, up and down.
const wiggle = Space.curve([
  [0, 0, 0],
  [0.2, 0.1, 0],
  [0.5, 0.3, 0.1],
  [2, 0, 1],
  [5, 2, -1],
  [6, 2.5, 3],
])
// A loop that climbs over itself, closed, with no point in any one plane.
const knot = Space.curve(
  Array.from({ length: 9 }, (_, i): Vec3 => {
    const angle = (i / 9) * Math.PI * 2
    return [Math.cos(angle) * 3 + Math.cos(2 * angle), Math.sin(3 * angle), Math.sin(angle) * 3 - Math.sin(2 * angle)]
  }),
  { closed: true },
)

it("goes through every point it's given", () => {
  const points: ReadonlyArray<Vec3> = [
    [0, 0, 0],
    [0.2, 0.1, 0],
    [0.5, 0.3, 0.1],
    [2, 0, 1],
    [5, 2, -1],
    [6, 2.5, 3],
  ]
  const length = Space.curveLength(wiggle)
  const samples = Array.from({ length: 4001 }, (_, i) => at(wiggle, (i / 4000) * length).position)
  for (const point of points) {
    expect(Math.min(...samples.map((sample) => apart(sample, point)))).toBeLessThan(2e-3)
  }
  expect(at(wiggle, 0).position).toEqual(points[0])
  expect(apart(at(wiggle, length).position, [6, 2.5, 3])).toBeLessThan(1e-12)
})

it("measures straight lines exactly, and curves to their length", () => {
  const line = Space.curve([
    [0, 0, 0],
    [1, 0, 0],
    [3, 0, 0],
  ])
  expect(Space.curveLength(line)).toBeCloseTo(3, 12)
  for (const distance of [0.25, 1, 1.7, 2.9]) expect(at(line, distance).position[0]).toBeCloseTo(distance, 9)
  // The length is the limit of chords along it.
  const length = Space.curveLength(knot)
  let chords = 0
  for (let i = 0; i < 20_000; i++) {
    chords += apart(at(knot, (i / 20_000) * length).position, at(knot, ((i + 1) / 20_000) * length).position)
  }
  expect(Math.abs(chords - length) / length).toBeLessThan(1e-6)
})

it("moves the same distance for the same step, however its points are spaced", () => {
  const length = Space.curveLength(wiggle)
  const step = length / 300
  const chords = Array.from({ length: 300 }, (_, i) =>
    apart(at(wiggle, i * step).position, at(wiggle, (i + 1) * step).position),
  )
  for (const chord of chords) expect(Math.abs(chord - step) / step).toBeLessThan(2e-3)
  // A share of its length is that distance.
  expect(Space.onCurve(wiggle, { fraction: 0.37 })).toEqual(Space.onCurve(wiggle, { distance: 0.37 * length }))
})

it("holds at an open curve's ends and goes round a closed one", () => {
  const length = Space.curveLength(wiggle)
  expect(at(wiggle, -2)).toEqual(at(wiggle, 0))
  expect(at(wiggle, length + 5)).toEqual(at(wiggle, length))
  const round = Space.curveLength(knot)
  for (const distance of [0.3, 4, 11]) {
    const here = at(knot, distance)
    for (const other of [at(knot, distance + round), at(knot, distance - 2 * round)]) {
      expect(apart(here.position, other.position)).toBeLessThan(1e-9)
      expect(apart(here.up, other.up)).toBeLessThan(1e-9)
    }
  }
  expect(
    apart(Space.onCurve(knot, { fraction: 1.25 }).position, Space.onCurve(knot, { fraction: 0.25 }).position),
  ).toBeLessThan(1e-9)
})

it("comes round a closed curve with no seam in where it is, where it goes or its top", () => {
  const length = Space.curveLength(knot)
  const [before, after] = [at(knot, length - 1e-6), at(knot, 1e-6)]
  expect(apart(before.position, after.position)).toBeLessThan(1e-5)
  expect(degrees(before.forward, after.forward)).toBeLessThan(1e-2)
  expect(degrees(before.up, after.up)).toBeLessThan(1e-2)
})

it("carries its top along without flipping, square to the way it goes", () => {
  // A loop-the-loop: in, up and over, and out to the side.
  const loop = Space.curve([
    [-6, 0, 0],
    [-2, 0, 0],
    [0, 0.5, 0.3],
    [1.5, 2.5, 0.6],
    [0, 4.5, 0.9],
    [-1.5, 2.5, 1.2],
    [0, 0.5, 1.5],
    [2, 0, 1.8],
    [6, 0, 1.8],
  ])
  const length = Space.curveLength(loop)
  let previous = at(loop, 0)
  for (let i = 1; i <= 2000; i++) {
    const here = at(loop, (i / 2000) * length)
    expect(Math.abs(dot(here.up, here.forward))).toBeLessThan(1e-9)
    expect(Math.hypot(...here.up)).toBeCloseTo(1, 9)
    // It turns no more than the curve does.
    expect(degrees(previous.up, here.up)).toBeLessThanOrEqual(degrees(previous.forward, here.forward) + 1e-6)
    previous = here
  }
  // Upside down at the top of the loop.
  expect(at(loop, 0).up[1]).toBeCloseTo(1, 9)
  expect(Math.min(...Array.from({ length: 200 }, (_, i) => at(loop, (i / 200) * length).up[1]))).toBeLessThan(-0.9)
  // A loop in one plane comes out the way it went in; one that moves aside as it goes round
  // comes out rolled by as much as it twisted, as anything carried with least twist does.
  const flat = Space.curve(loop.points.map(([x, y]): Vec3 => [x, y, 0]))
  expect(at(flat, Space.curveLength(flat)).up[1]).toBeCloseTo(1, 9)
})

it("faces a thing's front along the curve and its top to the curve's", () => {
  for (const curve of [wiggle, knot]) {
    const length = Space.curveLength(curve)
    for (let i = 0; i <= 40; i++) {
      const here = at(curve, (i / 40) * length)
      const { front, top } = axes(here.rotation)
      expect(degrees(front, here.forward)).toBeLessThan(1e-5)
      expect(degrees(top, here.up)).toBeLessThan(1e-5)
    }
  }
  // Facing +x along a level line, as `rotation: [0, 90, 0]` does.
  const level = Space.curve([
    [0, 0, 0],
    [2, 0, 0],
  ])
  expect(at(level, 1).rotation).toEqual([0, 90, 0])
})

it("starts its top toward up", () => {
  const sideways = Space.curve(
    [
      [0, 0, 0],
      [0, 0, 2],
      [1, 0, 4],
    ],
    { up: [1, 0, 0] },
  )
  expect(apart(at(sideways, 0).up, [1, 0, 0])).toBeLessThan(1e-12)
  // Straight up, the default top is +z, as a tube's is.
  const upright = Space.curve([
    [0, 0, 0],
    [0, 3, 0],
  ])
  expect(apart(at(upright, 1).up, [0, 0, 1])).toBeLessThan(1e-12)
})

it("keeps a level curve's top toward up, as near as the curve allows", () => {
  const hills: ReadonlyArray<Vec3> = [
    [-9, 1.4, 0],
    [-6, 0.8, -5],
    [0, 1.2, -6.5],
    [5, 5.2, -5],
    [8, 1.4, -0.5],
    [6, 0.9, 4.5],
    [1, 3.2, 6],
    [-3, 0.7, 4.5],
  ]
  /** The most a curve's top leans from straight up, made square to it, anywhere along it. */
  const lean = (curve: Space.Curve) => {
    const length = Space.curveLength(curve)
    return Math.max(
      ...Array.from({ length: 400 }, (_, i) => {
        const { up, forward } = at(curve, (i / 400) * length)
        const level: Vec3 = [-forward[1] * forward[0], 1 - forward[1] * forward[1], -forward[1] * forward[2]]
        const size = Math.hypot(...level)
        return degrees(up, [level[0] / size, level[1] / size, level[2] / size])
      }),
    )
  }
  // Carried with least twist, a track that climbs as it turns banks; level, it doesn't.
  expect(lean(Space.curve(hills, { closed: true }))).toBeGreaterThan(10)
  expect(lean(Space.curve(hills, { closed: true, level: true }))).toBeLessThan(0.1)
  // Straight up it can't be level: it keeps the top it came with, a number all the same.
  const climb = Space.curve(
    [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 0],
      [1, 3, 0],
    ],
    { level: true },
  )
  for (const distance of [0.5, 1, 2, 4]) expect(at(climb, distance).up.every(Number.isFinite)).toBe(true)
  expect(apart(at(climb, 2).up, [-1, 0, 0])).toBeLessThan(1e-9)
})

it("turns the top by at most the corner angle when cubic endpoints differ by roundoff", () => {
  const point: Vec3 = [0.1, 0.2, 0.3]
  const curve = Space.curve([[0, 0, 0], point, point, [0.1, 1, 1]])
  const distance = Math.hypot(...point)
  const before = at(curve, distance - 1e-6)
  const after = at(curve, distance + 1e-6)
  expect(apart(before.up, after.up)).toBeLessThanOrEqual(apart(before.forward, after.forward) + 1e-9)
})

it("takes the outgoing direction at a reversal and keeps the sweep frame square", () => {
  const a: Vec3 = [0, 0, 0]
  const b: Vec3 = [1, 0, 0]
  const back = Space.curve([a, b, a])
  expect(apart(at(back, 0.999).forward, [1, 0, 0])).toBeLessThan(1e-12)
  expect(apart(at(back, 1).forward, [-1, 0, 0])).toBeLessThan(1e-12)
  const loop = Space.curve([a, b, [2, 1, 0], [3, 0, 0]], { closed: true })
  expect(apart(at(loop, 0).forward, [1, 0, 0])).toBeLessThan(1e-12)
  for (const curve of [back, loop]) {
    const { tangents, ups } = ringsOf(curve)
    tangents.forEach((tangent, i) => {
      const up = ups[i] ?? [0, 0, 0]
      expect(Math.hypot(...tangent)).toBeCloseTo(1, 12)
      expect(Math.hypot(...up)).toBeCloseTo(1, 12)
      expect(dot(up, tangent)).toBeCloseTo(0, 12)
    })
  }
})

it("turns sharp at a point given twice, and makes straight lines of points all given twice", () => {
  const corner = Space.curve([
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
  ])
  expect(Space.curveLength(corner)).toBeCloseTo(2, 12)
  expect(apart(at(corner, 0.999).forward, [1, 0, 0])).toBeLessThan(1e-12)
  expect(at(corner, 1).position).toEqual([1, 0, 0])
  expect(apart(at(corner, 1).forward, [0, 0, 1])).toBeLessThan(1e-12)
  // Three times is the same corner as twice.
  const thrice = Space.curve([
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
  ])
  expect(at(thrice, 1.5)).toEqual(at(corner, 1.5))
  const zigzag = Space.curve(
    (
      [
        [0, 0, 0],
        [1, 1, 0],
        [2, 0, 0],
        [3, 1, 0],
      ] as const
    ).flatMap((point) => [point, point]),
  )
  expect(Space.curveLength(zigzag)).toBeCloseTo(3 * Math.SQRT2, 12)
  for (const [x, y] of [
    [0.5, 0.5],
    [1.5, 0.5],
    [2.5, 0.5],
  ] as const) {
    const halfway = at(zigzag, ((x - 0.5) / 1 + 0.5) * Math.SQRT2).position
    expect(apart(halfway, [x, y, 0])).toBeLessThan(1e-9)
  }
})

it("comes round to a closed curve's first point once, and turns sharp there only when told", () => {
  const square = (corner: boolean) =>
    Space.curve([[0, 0, 0], [2, 0, 0], [2, 0, 2], [0, 0, 2], [0, 0, 0], ...(corner ? ([[0, 0, 0]] as const) : [])], {
      closed: true,
    })
  const smooth = square(false)
  const plain = Space.curve(
    [
      [0, 0, 0],
      [2, 0, 0],
      [2, 0, 2],
      [0, 0, 2],
    ],
    { closed: true },
  )
  expect(Space.curveLength(smooth)).toBe(Space.curveLength(plain))
  const sharp = square(true)
  const length = Space.curveLength(sharp)
  expect(degrees(at(sharp, length - 1e-9).forward, at(sharp, 0).forward)).toBeGreaterThan(30)
  expect(degrees(at(smooth, Space.curveLength(smooth) - 1e-9).forward, at(smooth, 0).forward)).toBeLessThan(1e-3)
})

it("gives the same numbers for the same points, in any order", () => {
  const make = () => Space.curve(knot.points, { closed: true })
  const [one, two] = [make(), make()]
  const distances = [7.1, 0.2, 13.4, 3.3]
  const first = distances.map((distance) => at(one, distance))
  const second = [...distances].reverse().map((distance) => at(two, distance))
  expect(first).toEqual(second.reverse())
  expect(Space.tube({ curve: one, radius: 0.1 }).positions).toEqual(Space.tube({ curve: two, radius: 0.1 }).positions)
})

it("follows a revision: a moved point changes the length, and a share keeps its place in it", () => {
  const points: Array<Vec3> = [
    [0, 0, 0],
    [2, 1, 0],
    [4, 0, 0],
  ]
  const before = Space.curve(points)
  const after = Space.curve([points[0] ?? [0, 0, 0], [2, 3, 0], points[2] ?? [4, 0, 0]])
  expect(Space.curveLength(after)).toBeGreaterThan(Space.curveLength(before) + 1)
  // Halfway is the middle of the arch either way; a distance is that far along either way.
  expect(Space.onCurve(after, { fraction: 0.5 }).position[0]).toBeCloseTo(2, 9)
  expect(Space.onCurve(before, { fraction: 0.5 }).position[0]).toBeCloseTo(2, 9)
  const length = Space.curveLength(after)
  const steps = Array.from({ length: 100 }, (_, i) =>
    apart(at(after, (i * length) / 100).position, at(after, ((i + 1) * length) / 100).position),
  )
  for (const step of steps) expect(Math.abs(step - length / 100) / (length / 100)).toBeLessThan(2e-3)
})

it("sweeps a tube whose top is where a rider's is", () => {
  for (const curve of [wiggle, knot]) {
    const radius = 0.25
    const segments = 16
    const mesh = Space.tube({ curve, radius, segments })
    const rings = ringsOf(curve)
    const vertex = (index: number): Vec3 => [
      mesh.positions[index * 3] ?? 0,
      mesh.positions[index * 3 + 1] ?? 0,
      mesh.positions[index * 3 + 2] ?? 0,
    ]
    rings.points.forEach((_, ring) => {
      // The circle starts at the bottom and runs clockwise: halfway round is its top.
      const top = vertex(ring * (segments + 1) + segments / 2)
      const rider = at(curve, rings.along[ring] ?? 0)
      const [position, up] = [rider.position, rider.up]
      const expected: Vec3 = [position[0] + up[0] * radius, position[1] + up[1] * radius, position[2] + up[2] * radius]
      // As far off as a miter stretches a ring across a bend of a few degrees.
      expect(apart(top, expected)).toBeLessThan(radius * 2e-3)
    })
    for (const value of mesh.positions) expect(Number.isFinite(value)).toBe(true)
  }
})

it("caps an open curve's tube unless told not to, and closes a closed one's", () => {
  const open = Space.tube({ curve: wiggle, segments: 8 })
  const uncapped = Space.tube({ curve: wiggle, segments: 8, caps: false })
  expect(open.positions.length).toBeGreaterThan(uncapped.positions.length)
  expect(uncapped.doubleSided).toBe(true)
  const ring = Space.tube({ curve: knot, segments: 8 })
  expect(ring.doubleSided).toBeUndefined()
  const swept = Space.sweep({
    curve: knot,
    shape: [
      [-0.1, -0.1],
      [0.1, -0.1],
      [0.1, 0.1],
      [-0.1, 0.1],
    ],
  })
  expect(swept.triangles.length).toBeGreaterThan(0)
})

it("says what to change when the points don't make a curve", () => {
  const message = (make: () => void) => {
    try {
      make()
    } catch (error) {
      return String(error)
    }
    return "no error"
  }
  expect(message(() => Space.curve([[0, 0, 0]]))).toContain("at least two points, not 1")
  expect(
    message(() =>
      Space.curve([
        [1, 1, 1],
        [1, 1, 1],
      ]),
    ),
  ).toContain("Every point of the curve is the same point")
  expect(
    message(() =>
      Space.curve(
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 0, 0],
        ],
        { closed: true },
      ),
    ),
  ).toContain("A closed curve goes round at least three different points")
  expect(
    message(() =>
      Space.curve([
        [0, 0, 0],
        [1, Number.NaN, 0],
      ]),
    ),
  ).toContain("Point 1 of the curve isn't a number")
  expect(
    message(() =>
      Space.curve(
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
        { up: [0, 0, 0] },
      ),
    ),
  ).toContain("give it one with some length")
  expect(message(() => Space.onCurve(wiggle, { distance: Number.NaN }))).toContain("distance must be a number")
})

it("sweeps a curve decoded from data, closed or not", () => {
  const decode = Schema.decodeUnknownSync(Space.Curve)
  const open = decode({
    points: [
      [0, 0, 0],
      [1, 1, 0],
      [2, 0, 0],
    ],
    closed: false,
  })
  const loop = decode({ points: knot.points, closed: true })
  // Capped where it's open; no seam where it comes round.
  expect(Space.tube({ curve: open, segments: 8 }).positions).toEqual(
    Space.tube({ curve: Space.curve(open.points), segments: 8 }).positions,
  )
  expect(Space.tube({ curve: loop, segments: 8 }).positions).toEqual(Space.tube({ curve: knot, segments: 8 }).positions)
  expect(
    Schema.is(Space.Shape)({
      kind: "sweep",
      curve: loop,
      shape: [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
    }),
  ).toBe(true)
})

it("is checked where a tree gives it to a tube", () => {
  const open = { kind: "tube", curve: wiggle } as const
  expect(Schema.is(Space.Shape)(open)).toBe(true)
  expect(Schema.is(Space.Shape)({ ...open, caps: false })).toBe(true)
  expect(Schema.is(Space.Shape)({ kind: "tube", curve: knot })).toBe(true)
  expect(Schema.is(Space.Shape)({ kind: "tube", curve: knot, caps: true })).toBe(false)
  expect(Schema.is(Space.Shape)({ kind: "tube", curve: wiggle, up: [1, 0, 0] })).toBe(false)
  expect(Schema.is(Space.Shape)({ kind: "tube", curve: wiggle, points: wiggle.points })).toBe(false)
  // A curve made by hand is checked as `Space.curve` checks it.
  const flat = {
    points: [
      [0, 0, 0],
      [0, 0, 0],
    ],
    closed: false,
  }
  expect(Schema.is(Space.Shape)({ kind: "tube", curve: flat })).toBe(false)
  expect(String(Schema.decodeUnknownResult(Space.Curve)(flat))).toContain("Every point of the curve is the same point")
})

// What doesn't compile: checked here, never run.
export const contracts = () => {
  const h = Space.tags
  h.tube.geometry({ curve: wiggle, radius: 0.1, caps: false })
  h.tube.geometry({ curve: knot, radius: 0.1 })
  h.sweep.geometry({
    curve: knot,
    shape: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  })
  h.box.placement(Space.onCurve(knot, { fraction: 0.5 }))
  const decoded: Space.Curve = knot
  h.tube.geometry({ curve: decoded })
  Space.sweep({
    curve: decoded,
    shape: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  })
  // @ts-expect-error a curve that may be closed takes no caps: narrow it with `closed` first
  Space.tube({ curve: decoded, caps: false })
  // @ts-expect-error a closed curve has no ends to cap
  h.tube.geometry({ curve: knot, caps: true })
  // @ts-expect-error the curve says where it goes
  Space.tube({ curve: wiggle, points: wiggle.points })
  // @ts-expect-error the curve says where its top starts
  Space.tube({ curve: wiggle, up: [1, 0, 0] })
  // @ts-expect-error the curve says whether it comes round
  Space.sweep({
    curve: wiggle,
    closed: true,
    shape: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  })
  const byHand = { points: wiggle.points, closed: false }
  // @ts-expect-error a curve is made by Space.curve, which checks it
  Space.tube({ curve: byHand })
  // @ts-expect-error one place on the curve: a distance or a share of its length
  Space.onCurve(wiggle, { distance: 1, fraction: 0.5 })
  // @ts-expect-error a place on the curve says how far along
  Space.onCurve(wiggle, {})
}
void contracts
