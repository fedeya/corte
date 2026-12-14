import * as Schema from "effect/Schema"
import { Resolution, maxVertices } from "./grid.ts"
import { ClosedCurve, Curve, OpenCurve, ringsOf, Vector } from "./spline.ts"

// The frame validator and the mesh constructors must count the same subdivisions.
export const subdivisions = { bevel: 4, round: 32, rings: 16 } as const

export { Vector }
export const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
export const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
export const Wall = Schema.Struct({
  /** How thick the wall is, measured square to the surface, in its local units. */
  thickness: Positive,
  /** Where the wall goes: behind the surface, `"back"`, by default, in front, or half each side, `"center"`. */
  side: Schema.optionalKey(Schema.Literals(["back", "front", "center"])),
  /** Names for its back and its rim, so `.materials({ [name]: … })` paints them apart from the front. */
  names: Schema.optionalKey(
    Schema.Struct({ back: Schema.optionalKey(Schema.NonEmptyString), rim: Schema.optionalKey(Schema.NonEmptyString) }),
  ),
})
const wall = Schema.optionalKey(Wall)
const Pair = Schema.Tuple([Schema.Finite, Schema.Finite])
const Polygon = Schema.Array(Pair).check(Schema.isMinLength(3))
const Segments = Schema.Int.check(Schema.isGreaterThanOrEqualTo(3))
const pathFields = {
  wall,
  /** The path it follows, two points or more, in its local units; a smooth path takes many. A `curve` instead is smooth through a few. */
  points: Schema.Array(Vector).check(Schema.isMinLength(2)),
  /** Where its top faces at its start: +y by default. */
  up: Schema.optionalKey(Vector),
  /** How many times its texture shows round it and along it: `[1, 1]` by default. */
  repeat: Schema.optionalKey(Pair),
  curve: Schema.optionalKey(Schema.Never),
}
const loop = {
  /** Joins its end to its start: a ring, a loop of track. */
  closed: Schema.Literal(true),
  caps: Schema.optionalKey(Schema.Never),
}
const open = {
  closed: Schema.optionalKey(Schema.Literal(false)),
  /** Caps each open end flat: on by default; `false` leaves it open to see into. */
  caps: Schema.optionalKey(Schema.Boolean),
}
const tube = {
  ...pathFields,
  /** How thick it is, from its middle: 0.1 by default. */
  radius: Schema.optionalKey(NonNegative),
  /** Steps round it: 32 by default. */
  segments: Schema.optionalKey(Segments),
}
const sweep = {
  ...pathFields,
  /** The section it sweeps: a simple polygon of `[x, y]` points, x to the path's right and y up. */
  shape: Polygon,
  /** How big the section is, times its size: 1 by default. */
  scale: Schema.optionalKey(NonNegative),
}
// Along a curve, the curve says where it goes, whether it comes round and where its top is.
const curved = {
  points: Schema.optionalKey(Schema.Never),
  up: Schema.optionalKey(Schema.Never),
  closed: Schema.optionalKey(Schema.Never),
}
const aroundCurve = {
  ...curved,
  /** The `Space.curve` it follows: equal distances along it are equal steps, and its top is the curve's. */
  curve: ClosedCurve,
  caps: Schema.optionalKey(Schema.Never),
}
const alongCurve = {
  ...curved,
  /** The `Space.curve` it follows: equal distances along it are equal steps, and its top is the curve's. */
  curve: OpenCurve,
  /** Caps each end flat: on by default; `false` leaves it open to see into. */
  caps: Schema.optionalKey(Schema.Boolean),
}
// A curve that may be either: capped if it's open.
const onCurve = {
  ...curved,
  /** The `Space.curve` it follows: equal distances along it are equal steps, and its top is the curve's. */
  curve: Curve,
  caps: Schema.optionalKey(Schema.Never),
}
const loft = {
  wall,
  /**
   * Loops of 3D points from one end to the other, at least two, each with the same number of
   * points in the same order round: point i of each joins point i of the next. The first or last
   * may close to a point, a section of size 0.
   */
  sections: Schema.Array(Schema.Array(Vector).check(Schema.isMinLength(3))).check(Schema.isMinLength(2)),
  /** How many times its texture shows round it and along it: `[1, 1]` by default. */
  repeat: Schema.optionalKey(Pair),
}
const size = {
  /** How wide it is, along x: 1 by default. */
  width: Schema.optionalKey(Positive),
  /** How tall it is, along y: 1 by default. */
  height: Schema.optionalKey(Positive),
}
const round = {
  /** How far its surface is from its middle: 0.5 by default. */
  radius: Schema.optionalKey(Positive),
  /** Steps round it: 32 by default. */
  segments: Schema.optionalKey(Segments),
}

export const PlaneShape = Schema.Struct({
  kind: Schema.Literal("plane"),
  wall,
  ...size,
  /** How many times its texture shows across and down, tiled: `[1, 1]` by default. */
  repeat: Schema.optionalKey(Pair),
  /** Cells across and down, for a `.deform` to bend: one cell by default. */
  resolution: Schema.optionalKey(Schema.toType(Resolution)),
})
const Solid = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("box"),
    wall,
    ...size,
    /** How deep it is, along z: 1 by default. */
    depth: Schema.optionalKey(Positive),
    /** Rounds its edges to this radius: 0, sharp, by default. */
    radius: Schema.optionalKey(NonNegative),
    /** Steps each rounded edge takes: 4 by default. */
    segments: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    kind: Schema.Literal("sphere"),
    wall,
    ...round,
    /** Steps from pole to pole: 16 by default. */
    rings: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(2))),
  }),
  Schema.Struct({
    kind: Schema.Literal("cylinder"),
    wall,
    ...round,
    /** How tall it is, along y: 1 by default. */
    height: Schema.optionalKey(Positive),
  }),
  Schema.Struct({
    kind: Schema.Literal("lathe"),
    wall,
    /** Its outline as `[radius, height]` points, bottom to top, turned round y. Start and end at radius 0 to close it. */
    profile: Schema.Array(Pair).check(Schema.isMinLength(2)),
    /** Steps round it: 32 by default. */
    segments: Schema.optionalKey(Segments),
  }),
  Schema.Struct({
    kind: Schema.Literal("extrude"),
    wall,
    /** The outline it pushes out: a simple polygon of `[x, y]` points. */
    shape: Polygon,
    /** How far it's pushed along z, centered there: 0.2 by default. */
    depth: Schema.optionalKey(Positive),
  }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...loop }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...open }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...aroundCurve }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...alongCurve }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...onCurve }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...loop }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...open }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...aroundCurve }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...alongCurve }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...onCurve }),
  Schema.Struct({ kind: Schema.Literal("loft"), ...loft, ...loop }),
  Schema.Struct({ kind: Schema.Literal("loft"), ...loft, ...open }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    font: Schema.NonEmptyString,
    text: Schema.String,
    depth: Schema.optionalKey(Positive),
    spacing: Schema.optionalKey(Schema.Finite),
  }),
])

// Bound the tessellation a small frame description can request, as for a plane grid.
const stations = (path: { readonly points: ReadonlyArray<unknown> } | { readonly curve: Curve }) =>
  "curve" in path ? ringsOf(path.curve).points.length + 1 : path.points.length
const vertices = (shape: typeof Solid.Type) => {
  switch (shape.kind) {
    case "box":
      return (shape.radius ?? 0) > 0 ? 6 * (2 * ((shape.segments ?? subdivisions.bevel) + 1)) ** 2 : 24
    case "sphere":
      return ((shape.segments ?? subdivisions.round) + 1) * ((shape.rings ?? subdivisions.rings) + 1)
    case "cylinder":
      return ((shape.segments ?? subdivisions.round) + 1) * 6
    case "lathe":
      return ((shape.segments ?? subdivisions.round) + 1) * shape.profile.length
    case "tube":
      return ((shape.segments ?? subdivisions.round) + 1) * (stations(shape) + 2)
    case "sweep":
      return (2 * shape.shape.length + 1) * (stations(shape) + 2)
    case "loft":
      return ((shape.sections[0]?.length ?? 0) + 1) * (shape.sections.length + 1) + 2 * (shape.sections[0]?.length ?? 0)
    case "extrude":
      return 6 * shape.shape.length
    case "text":
      return 0
  }
}
export const SolidShape = Solid.check(
  Schema.makeFilter((shape) => {
    if (vertices(shape) > maxVertices) return "Reduce the shape's subdivisions to fit 2,097,152 vertices"
    return shape.kind === "loft" ? (loftProblem(shape.sections, shape.closed === true) ?? true) : true
  }),
)

type Point = readonly [number, number, number]

/** Where `ring`'s points are on average. */
export const centroid = (ring: ReadonlyArray<Point>): Point => {
  // Average offsets to avoid accumulating a large translation once per point.
  const [x, y, z] = ring[0] ?? [0, 0, 0]
  const sum = ring.reduce<Point>(
    (total, point) => [total[0] + (point[0] - x), total[1] + (point[1] - y), total[2] + (point[2] - z)],
    [0, 0, 0],
  )
  return [x + sum[0] / ring.length, y + sum[1] / ring.length, z + sum[2] / ring.length]
}

/**
 * Twice the area `ring` encloses, as a vector square to it (Newell's method): it points the way
 * the ring runs counterclockwise round, and is 0 long for a ring that encloses nothing.
 */
export const enclosure = (ring: ReadonlyArray<Point>): Point => {
  const middle = centroid(ring)
  const area: [number, number, number] = [0, 0, 0]
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length] ?? point
    const [ax, ay, az] = [point[0] - middle[0], point[1] - middle[1], point[2] - middle[2]]
    const [bx, by, bz] = [next[0] - middle[0], next[1] - middle[1], next[2] - middle[2]]
    area[0] += ay * bz - az * by
    area[1] += az * bx - ax * bz
    area[2] += ax * by - ay * bx
  })
  return area
}

/** How far `ring`'s farthest point is from its middle. */
const reach = (ring: ReadonlyArray<Point>) => {
  const middle = centroid(ring)
  let farthest = 0
  for (const point of ring) {
    farthest = Math.max(farthest, Math.hypot(point[0] - middle[0], point[1] - middle[1], point[2] - middle[2]))
  }
  return farthest
}

/** Use the loft's extent for both validation and tessellation, wherever the film puts it. */
export const loftTolerance = (sections: ReadonlyArray<ReadonlyArray<Point>>) => {
  const low: [number, number, number] = [Infinity, Infinity, Infinity]
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const ring of sections) {
    for (const point of ring) {
      for (const axis of [0, 1, 2] as const) {
        low[axis] = Math.min(low[axis], point[axis])
        high[axis] = Math.max(high[axis], point[axis])
      }
    }
  }
  return 1e-9 * Math.max(1, high[0] - low[0], high[1] - low[1], high[2] - low[2])
}

/**
 * The sections a loft joins, less a last one that repeats the first in a closed loft: that one is
 * where the loop comes round to anyway.
 */
export const loftSections = (
  sections: ReadonlyArray<ReadonlyArray<Point>>,
  closed: boolean,
): ReadonlyArray<ReadonlyArray<Point>> => {
  const [first, last] = [sections[0], sections.at(-1)]
  const same =
    closed &&
    sections.length > 1 &&
    first !== undefined &&
    last !== undefined &&
    first.length === last.length &&
    first.every((point, index) => {
      const other = last[index] ?? point
      return Math.hypot(point[0] - other[0], point[1] - other[1], point[2] - other[2]) <= 1e-9
    })
  return same ? sections.slice(0, -1) : sections
}

/**
 * What's wrong with a loft's sections, said as what to change, or nothing. Point i of each section
 * joins point i of the next, so the sections must have as many points, run round the same way,
 * and only an end of an open loft may close to a point.
 */
export const loftProblem = (sections: ReadonlyArray<ReadonlyArray<Point>>, closed: boolean): string | undefined => {
  if (sections.length < 2) return `A loft joins sections: give it at least two, not ${sections.length}.`
  for (const [index, section] of sections.entries()) {
    if (section.length < 3) {
      return `sections[${index}] has ${section.length} points: a section is a loop round the surface, at least three points.`
    }
    const bad = section.findIndex((point) => !point.every(Number.isFinite))
    if (bad >= 0) {
      return `sections[${index}][${bad}] is [${section[bad]?.join(", ")}]: every coordinate must be a finite number.`
    }
  }
  const points = sections[0]?.length ?? 0
  const other = sections.findIndex((section) => section.length !== points)
  if (other >= 0) {
    return `sections[${other}] has ${sections[other]?.length} points and sections[0] has ${points}. Point i of each section joins point i of the next, so give every section the same number of points, in the same order round: sample each outline at ${points} points.`
  }
  const joined = loftSections(sections, closed)
  if (closed && joined.length < 3) {
    return `A closed loft comes round from its last section to its first: give it at least three different sections, not ${joined.length}.`
  }
  const tiny = loftTolerance(joined)
  if (joined.length === 2 && joined.every((section) => reach(section) <= tiny)) {
    return "A loft with both ends reduced to points needs a section with some width between them."
  }
  const pointed = joined.findIndex(
    (section, index) => reach(section) <= tiny && (closed || (index > 0 && index < joined.length - 1)),
  )
  if (pointed >= 0) {
    return closed
      ? `sections[${pointed}] comes to a point, which would pinch a closed loft shut. Give it some size.`
      : `sections[${pointed}] comes to a point between the ends. Only the first or the last section may close to a point; give it some size, or end the loft there.`
  }
  // Consecutive sections that enclose something must face the same way round. One that faces
  // away runs round the other way, or tilts more than a quarter turn, and the surface folds. A twist
  // round the way on turns no section's plane, so it passes.
  const areas = joined.map(enclosure)
  const pairs = joined.flatMap((_, index) =>
    index + 1 < joined.length ? [[index, index + 1] as const] : closed ? [[index, 0] as const] : [],
  )
  for (const [from, to] of pairs) {
    const none: Point = [0, 0, 0]
    const [a, b] = [areas[from] ?? none, areas[to] ?? none]
    const [lengthA, lengthB] = [Math.hypot(...a), Math.hypot(...b)]
    if (lengthA <= tiny * tiny || lengthB <= tiny * tiny) continue
    // A right angle can round to a slightly negative cosine at the closing seam.
    const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    if (dot < -1e-12 * lengthA * lengthB) {
      return `sections[${to}] faces away from sections[${from}]: its points run round the other way, or its plane tilts more than a quarter turn from it, and the surface would fold. List its points in the same direction round as the others, keeping the first, or add sections between to bend that far.`
    }
  }
  return undefined
}
