import * as Schema from "effect/Schema"

// A smooth curve through points, in 3D: centripetal Catmull–Rom (Barry and Goldman's
// parametrization, as three.js's CatmullRomCurve3 draws by default), so it passes through every
// point, makes no cusp or loop within a span and doesn't overshoot where points bunch up.
// Measured by length, and framed by rotation-minimizing frames (Wang, Jüttler, Zheng and Liu's
// double reflection), so a tube swept along it and a thing moved along it agree on where its top
// is. Everything here is a function of the curve's points: the same curve gives the same numbers
// in any process, in any order.

type Point = readonly [number, number, number]

/** Three finite coordinates: a point or a direction. */
export const Vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])

const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const times = (a: Point, factor: number): Point => [a[0] * factor, a[1] * factor, a[2] * factor]
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const size = (a: Point) => Math.hypot(a[0], a[1], a[2])
const unit = (a: Point): Point => {
  const length = size(a)
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

// ─── Carrying a frame ──────────────────────────────────────────────────────────────────────────
// Shared with the polyline sweep, so a tube through points and one along a curve turn alike.

/** `vector` reflected in the plane square to `across`. */
export const reflect = (vector: Point, across: Point): Point =>
  minus(vector, times(across, (2 * dot(across, vector)) / dot(across, across)))

/** `vector`, square to the unit `axis`, turned `angle` radians round it. */
export const turn = (vector: Point, axis: Point, angle: number): Point =>
  plus(times(vector, Math.cos(angle)), times(cross(axis, vector), Math.sin(angle)))

/**
 * The top `up`, square to the way on `tangent` at a point, carried a `step` on to where the way
 * on is `next`, by two reflections: it turns no more than the path does, and stays square to it.
 */
export const carry = (up: Point, step: Point, tangent: Point, next: Point): Point => {
  const rest = minus(next, reflect(tangent, step))
  const moved = dot(rest, rest) > 1e-12 ? reflect(reflect(up, step), rest) : reflect(up, step)
  return unit(minus(moved, times(next, dot(moved, next))))
}

/** How far `back` is turned from `home` round the unit `axis` square to both, in radians. */
export const twist = (home: Point, back: Point, axis: Point) =>
  Math.atan2(dot(cross(home, back), axis), dot(home, back))

/** The first of `hints` made square to the unit `tangent`, one long: +y, or +z along it. */
export const squareUp = (tangent: Point, up: Point | undefined): Point => {
  const hints: ReadonlyArray<Point> = [...(up === undefined ? [] : [unit(up)]), [0, 1, 0], [0, 0, 1]]
  const square = hints.map((hint) => minus(hint, times(tangent, dot(hint, tangent)))).find((hint) => size(hint) > 1e-6)
  return unit(square ?? [0, 1, 0])
}

/** The least turn that carries the unit `from` onto the unit `to`, applied to `vector`; `fraction` of it. */
const swing = (vector: Point, from: Point, to: Point, fraction = 1): Point => {
  const axis = cross(from, to)
  const sine = size(axis)
  const cosine = dot(from, to)
  // Along, nothing to turn; straight back, no least turn: the vector stays, square to both.
  if (sine < 1e-12) return vector
  const angle = Math.atan2(sine, cosine) * fraction
  const k = times(axis, 1 / sine)
  // Rodrigues: v cos + (k × v) sin + k (k · v)(1 − cos).
  return plus(
    plus(times(vector, Math.cos(angle)), times(cross(k, vector), Math.sin(angle))),
    times(k, dot(k, vector) * (1 - Math.cos(angle))),
  )
}

// ─── The curve ─────────────────────────────────────────────────────────────────────────────────

/** Where a curve's points are, the curve's own run of them less repeats, and where it has corners. */
interface Run {
  readonly points: ReadonlyArray<Point>
  /** A repeated point or a reversal where the curve turns sharp. */
  readonly corners: ReadonlyArray<boolean>
}

const toleranceOf = (points: ReadonlyArray<Point>) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (const point of points) {
    for (const axis of [0, 1, 2] as const) {
      low[axis] = Math.min(low[axis] ?? 0, point[axis])
      high[axis] = Math.max(high[axis] ?? 0, point[axis])
    }
  }
  const extent = Math.max(1, ...[0, 1, 2].map((axis) => (high[axis] ?? 0) - (low[axis] ?? 0)))
  return 1e-9 * extent
}

/**
 * The points a curve goes through, each once: a point given twice or more running is one point,
 * with a corner. A closed curve's last point that repeats its first is where the loop comes back
 * to, not a point of its own; repeated again, it's a corner there.
 */
const runOf = (points: ReadonlyArray<Point>, closed: boolean): Run => {
  const tiny = toleranceOf(points)
  const same = (a: Point, b: Point) => size(minus(a, b)) <= tiny
  const kept: Array<Point> = []
  const corners: Array<boolean> = []
  for (const point of points) {
    const previous = kept.at(-1)
    if (previous !== undefined && same(previous, point)) corners[corners.length - 1] = true
    else {
      kept.push(point)
      corners.push(false)
    }
  }
  const [first, last] = [kept[0], kept.at(-1)]
  if (closed && kept.length > 1 && first !== undefined && last !== undefined && same(first, last)) {
    kept.pop()
    const repeated = corners.pop() ?? false
    corners[0] = (corners[0] ?? false) || repeated
  }
  // At an exact reversal the two unit directions cancel in the centripetal tangent.
  // Treat it like an explicit corner so both spans keep their own direction, even at the seam.
  kept.forEach((point, index) => {
    const before = kept[index - 1] ?? (closed ? kept.at(-1) : undefined)
    const after = kept[index + 1] ?? (closed ? kept[0] : undefined)
    if (before === undefined || after === undefined) return
    const directions = plus(unit(minus(point, before)), unit(minus(after, point)))
    if (size(directions) <= 1e-12) corners[index] = true
  })
  return { points: kept, corners }
}

/**
 * What's wrong with a curve, said as what to change, or nothing: it needs two different points,
 * three to close, finite coordinates, and an `up` with some length.
 */
export const curveProblem = (curve: {
  readonly points: ReadonlyArray<Point>
  readonly closed: boolean
  readonly up?: Point | undefined
}): string | undefined => {
  const { points, closed, up } = curve
  const broken = points.findIndex((point) => !point.every(Number.isFinite))
  if (broken >= 0) return `Point ${broken} of the curve isn't a number: [${points[broken]?.join(", ")}].`
  if (up !== undefined && (!up.every(Number.isFinite) || size(up) === 0)) {
    return `A curve's up is a direction: give it one with some length, not [${up.join(", ")}].`
  }
  const run = runOf(points, closed)
  if (run.points.length < 2) {
    return points.length < 2
      ? `A curve goes through at least two points, not ${points.length}.`
      : "Every point of the curve is the same point: give it at least two that differ."
  }
  if (closed && run.points.length < 3) {
    return `A closed curve goes round at least three different points; this one has ${run.points.length}. Add a point, or leave it open.`
  }
  return undefined
}

// The shape a schema decodes: the points given, whether the curve comes back round, and its top
// where it starts.
const fields = {
  points: Schema.Array(Vector),
  closed: Schema.Boolean,
  up: Schema.optionalKey(Vector),
  level: Schema.optionalKey(Schema.Boolean),
}

/**
 * A smooth curve through points in 3D, checked: make one with `Space.curve`, or decode one from
 * data. Its brand says it was checked, so an object written by hand isn't one.
 *
 * @category models
 */
export const Curve = Schema.Struct(fields)
  .check(Schema.makeFilter((curve) => curveProblem(curve) ?? true))
  .pipe(Schema.brand("corte/Space/Curve"))
/**
 * A smooth curve through points in 3D, checked: make one with `Space.curve`.
 *
 * @category models
 */
export type Curve = typeof Curve.Type

/**
 * A curve that comes back round to its first point, as `Space.curve(points, { closed: true })`
 * makes: a tube along it has no ends to cap.
 *
 * @category models
 */
export type ClosedCurve = Curve & { readonly closed: true }
/**
 * A curve with two ends, as `Space.curve(points)` makes: a tube along it is capped at both unless
 * `caps` is false.
 *
 * @category models
 */
export type OpenCurve = Curve & { readonly closed: false }

// Written out rather than named, so the published declarations spell them out too.
export const ClosedCurve = Curve.pipe(
  Schema.refine((curve): curve is Curve & { readonly closed: true } => curve.closed, {
    message: "A curve that isn't closed has two ends: give this one closed: true, or caps",
  }),
)
export const OpenCurve = Curve.pipe(
  Schema.refine((curve): curve is Curve & { readonly closed: false } => !curve.closed, {
    message: "A closed curve has no ends to cap: leave out caps",
  }),
)

// ─── Spans, measured ───────────────────────────────────────────────────────────────────────────

/** One piece of the curve, from one of its points to the next, as a cubic in t from 0 to 1. */
interface Span {
  readonly c0: Point
  readonly c1: Point
  readonly c2: Point
  readonly c3: Point
}

const at = ({ c0, c1, c2, c3 }: Span, t: number): Point =>
  plus(c0, times(plus(c1, times(plus(c2, times(c3, t)), t)), t))
const way = ({ c1, c2, c3 }: Span, t: number): Point => plus(c1, times(plus(times(c2, 2), times(c3, 3 * t)), t))

/**
 * The span from `b` to `c`, with `a` before it and `d` after: centripetal Catmull–Rom, written as
 * the Hermite cubic with the tangents it gives at `b` and `c`.
 */
const spanOf = (a: Point, b: Point, c: Point, d: Point): Span => {
  const [d0, d1, d2] = [size(minus(b, a)) ** 0.5, size(minus(c, b)) ** 0.5, size(minus(d, c)) ** 0.5]
  const tangentB = times(
    plus(minus(times(minus(b, a), 1 / d0), times(minus(c, a), 1 / (d0 + d1))), times(minus(c, b), 1 / d1)),
    d1,
  )
  const tangentC = times(
    plus(minus(times(minus(c, b), 1 / d1), times(minus(d, b), 1 / (d1 + d2))), times(minus(d, c), 1 / d2)),
    d1,
  )
  return {
    c0: b,
    c1: tangentB,
    c2: minus(minus(plus(times(b, -3), times(c, 3)), times(tangentB, 2)), tangentC),
    c3: plus(plus(minus(times(b, 2), times(c, 2)), tangentB), tangentC),
  }
}

// Three-point Gauss–Legendre: exact for the speed of a cubic over a short step, near enough.
const nodes = [-Math.sqrt(3 / 5), 0, Math.sqrt(3 / 5)] as const
const weights = [5 / 9, 8 / 9, 5 / 9] as const
const lengthOf = (span: Span, from: number, to: number) => {
  const [middle, half] = [(from + to) / 2, (to - from) / 2]
  let sum = 0
  for (let index = 0; index < 3; index++) {
    sum += (weights[index] ?? 0) * size(way(span, middle + half * (nodes[index] ?? 0)))
  }
  return sum * half
}

/** How many steps a span is measured in: fine enough that a ring every few degrees is a step. */
const steps = 48

/** A point of the curve's table: where it is, which way it goes, its top, and how far along. */
interface Station {
  readonly span: number
  readonly t: number
  readonly point: Point
  readonly tangent: Point
  readonly up: Point
  readonly distance: number
}

/** A curve measured: its spans, and stations along it fine enough to look up by distance. */
export interface Measured {
  readonly closed: boolean
  readonly length: number
  readonly spans: ReadonlyArray<Span>
  /** In order along the curve; a corner is two stations at the same distance, one each way. */
  readonly stations: ReadonlyArray<Station>
  /** A closed curve with a corner where it comes round: its last station turns sharp into its first. */
  readonly seam: boolean
}

const measuredCurves = new WeakMap<object, Measured>()

// A curve is decoded again wherever a frame's scene is decoded: on each of its shutter's samples,
// as the pixel source binds it, and on every thread, each time a new object with the same points.
// So measurements are also kept by what the curve is, its points, ends and top, for the curves
// last measured, and a decoded copy finds the table its original made.
interface Kept {
  readonly curve: Curve
  readonly measured: Measured
}
const keptByContent = new Map<string, Array<Kept>>()
const keptLimit = 512
let keptCount = 0

/** A hash of a curve's numbers: where to look, never what decides; `sameCurve` decides. */
const contentKey = (curve: Curve) => {
  let a = 2_166_136_261
  let b = 16_777_619
  const mix = (value: number) => {
    const bits = Math.fround(value) * 10_000
    a = Math.imul(a ^ (bits | 0), 16_777_619)
    b = Math.imul(b ^ ((bits / 4_294_967_296) | 0) ^ (a >>> 7), 1_540_483_477)
  }
  for (const [x, y, z] of curve.points) {
    mix(x)
    mix(y)
    mix(z)
  }
  return `${curve.points.length}:${curve.closed ? 1 : 0}:${curve.level === true ? 1 : 0}:${curve.up?.join(",") ?? ""}:${a >>> 0}:${b >>> 0}`
}

const samePoint = (p: Point, q: Point) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2]
const sameCurve = (one: Curve, other: Curve) =>
  one.closed === other.closed &&
  (one.level === true) === (other.level === true) &&
  (one.up === undefined ? other.up === undefined : other.up !== undefined && samePoint(one.up, other.up)) &&
  one.points.length === other.points.length &&
  one.points.every((point, index) => {
    const there = other.points[index]
    return there !== undefined && samePoint(point, there)
  })

/**
 * `curve` measured, once per curve: the same curve gives the same table wherever it's measured,
 * also when it was decoded again into a new object, and a new one, as a revision makes, is
 * measured again.
 */
export const measure = (curve: Curve): Measured => {
  const known = measuredCurves.get(curve)
  if (known !== undefined) return known
  const key = contentKey(curve)
  const bucket = keptByContent.get(key)
  const kept = bucket?.find((entry) => sameCurve(entry.curve, curve))
  if (kept !== undefined) {
    measuredCurves.set(curve, kept.measured)
    return kept.measured
  }
  const measured = measureNew(curve)
  measuredCurves.set(curve, measured)
  // The oldest go first once there are as many as `keptLimit`.
  if (keptCount >= keptLimit) {
    const oldest = keptByContent.keys().next()
    if (oldest.done !== true) {
      keptCount -= keptByContent.get(oldest.value)?.length ?? 0
      keptByContent.delete(oldest.value)
    }
  }
  keptByContent.set(key, [...(bucket ?? []), { curve, measured }])
  keptCount++
  return measured
}

const measureNew = (curve: Curve): Measured => {
  const { closed } = curve
  const { points, corners } = runOf(curve.points, closed)
  const count = points.length
  const point = (index: number): Point => points[((index % count) + count) % count] ?? [0, 0, 0]
  const corner = (index: number) => corners[((index % count) + count) % count] ?? false
  const total = closed ? count : count - 1
  // Before a span's start and after its end, the curve's neighbors; at an end or a corner, a
  // point as far beyond it as the span's other end, so it leaves straight toward that.
  const spans = Array.from({ length: total }, (_, index) => {
    const [b, c] = [point(index), point(index + 1)]
    const a = (!closed && index === 0) || corner(index) ? minus(times(b, 2), c) : point(index - 1)
    const d = (!closed && index + 1 === count - 1) || corner(index + 1) ? minus(times(c, 2), b) : point(index + 2)
    return spanOf(a, b, c, d)
  })

  // Stations: each span in `steps`, its end only where the next span turns sharp from it, or at
  // the curve's end. A closed curve's last station is back at its first point, `length` along.
  const raw: Array<Omit<Station, "up">> = []
  let distance = 0
  spans.forEach((span, index) => {
    const last = index === total - 1
    const ends = last || corner(index + 1)
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      if (step > 0) distance += lengthOf(span, (step - 1) / steps, t)
      // A smooth join: the next span's first station is this one's end.
      if (step === steps && !ends) break
      raw.push({ span: index, t, point: at(span, t), tangent: unit(way(span, t)), distance })
    }
  })
  const length = distance

  // Tops, carried from the first station on, without twisting more than the curve turns; or,
  // level, `up` made square to the curve wherever it doesn't run along it, and carried where it
  // does.
  const first = raw[0]
  const level = curve.level === true
  const toward = unit(curve.up ?? [0, 1, 0])
  const ups: Array<Point> = [squareUp(first?.tangent ?? [0, 0, 1], curve.up)]
  for (let index = 1; index < raw.length; index++) {
    const [before, here] = [raw[index - 1], raw[index]]
    const up = ups[index - 1] ?? [0, 1, 0]
    if (before === undefined || here === undefined) break
    const square = minus(toward, times(here.tangent, dot(toward, here.tangent)))
    // A corner has two stations at one distance. Evaluating adjacent cubics can leave
    // a tiny spurious chord whose direction would flip the transported frame.
    const step = minus(here.point, before.point)
    ups.push(
      level && size(square) > 1e-6
        ? unit(square)
        : here.distance > before.distance && dot(step, step) > 0
          ? carry(up, step, before.tangent, here.tangent)
          : unit(swing(up, before.tangent, here.tangent)),
    )
  }
  // Round a loop the top comes back turned by however much the curve twists; that turn is undone
  // a little at a time along the way, so the seam doesn't show. Through a corner at the seam, the
  // top is carried round it first, as anywhere else. A level curve's top is where it was.
  let turned = 0
  const [home, end] = [raw[0], raw.at(-1)]
  if (closed && !level && home !== undefined && end !== undefined) {
    const back = unit(swing(ups.at(-1) ?? [0, 1, 0], end.tangent, home.tangent))
    turned = twist(ups[0] ?? [0, 1, 0], back, home.tangent)
  }
  const stations = raw.map((station, index) => ({
    ...station,
    up:
      turned === 0
        ? (ups[index] ?? [0, 1, 0])
        : turn(ups[index] ?? [0, 1, 0], station.tangent, (-turned * station.distance) / length),
  }))
  return { closed, length, spans, stations, seam: closed && corner(0) }
}

// ─── Looking up by distance ────────────────────────────────────────────────────────────────────

/** Where on the curve `distance` along is, which way it goes there, and its top. */
export interface Frame {
  readonly point: Point
  readonly tangent: Point
  readonly up: Point
  /** How far along, held to the curve: 0 to its length. */
  readonly distance: number
}

/**
 * The point `distance` along the curve, by length: held to its ends if it's open, and round and
 * round if it's closed. Past a corner, the way out of it.
 */
export const frameAt = (curve: Curve, distance: number): Frame => {
  const { closed, length, spans, stations } = measure(curve)
  const along = closed ? ((distance % length) + length) % length : Math.min(Math.max(distance, 0), length)
  // The last station at or before it.
  let [low, high] = [0, stations.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((stations[middle]?.distance ?? 0) <= along) low = middle
    else high = middle - 1
  }
  const from = stations[low]
  const to = stations[low + 1]
  if (from === undefined) return { point: [0, 0, 0], tangent: [0, 0, 1], up: [0, 1, 0], distance: along }
  if (to === undefined || to.distance <= from.distance) {
    return { point: from.point, tangent: from.tangent, up: from.up, distance: along }
  }
  const span = spans[from.span]
  if (span === undefined) return { point: from.point, tangent: from.tangent, up: from.up, distance: along }
  // The span's t that far along: by share of the step, then twice corrected by the curve's speed.
  // The next station may be the next span's first, where this span ends.
  const end = to.span === from.span ? to.t : 1
  const share = (along - from.distance) / (to.distance - from.distance)
  let t = from.t + share * (end - from.t)
  for (let round = 0; round < 2; round++) {
    const speed = size(way(span, t))
    if (speed === 0) break
    t = Math.min(end, Math.max(from.t, t - (from.distance + lengthOf(span, from.t, t) - along) / speed))
  }
  const tangent = unit(way(span, t))
  const blended = plus(times(from.up, 1 - share), times(to.up, share))
  const up = unit(minus(blended, times(tangent, dot(blended, tangent))))
  return { point: at(span, t), tangent, up: size(up) > 0 ? up : squareUp(tangent, from.up), distance: along }
}

// ─── Rings for a sweep ─────────────────────────────────────────────────────────────────────────

/** How far a sweep's rings are apart at most: a turn of this many degrees, or this share of its length. */
const ringTurn = 3
const ringShare = 1 / 64

/** Where a sweep along a curve puts its rings: each point, its way on and top, and how far along. */
export interface Rings {
  readonly points: ReadonlyArray<Point>
  readonly tangents: ReadonlyArray<Point>
  readonly ups: ReadonlyArray<Point>
  /** How far along each ring is; a closed curve's has one more, its length, where it comes round. */
  readonly along: ReadonlyArray<number>
  readonly closed: boolean
  readonly length: number
}

/**
 * The stations a sweep makes rings at: one where the curve has turned `ringTurn` degrees since the
 * last, or gone a sixty-fourth of its length, and one at each corner, across it as a miter is.
 */
export const ringsOf = (curve: Curve): Rings => {
  // Kept with the curve's measurements, so a decoded copy finds them too: the bound on a solid's
  // vertices counts them each time a scene is decoded.
  const measured = measure(curve)
  const kept = ringsMeasured.get(measured)
  if (kept !== undefined) return kept
  const rings = ringsFrom(measured)
  ringsMeasured.set(measured, rings)
  return rings
}

const ringsMeasured = new WeakMap<Measured, Rings>()

const ringsFrom = ({ closed, length, stations, seam }: Measured): Rings => {
  const points: Array<Point> = []
  const tangents: Array<Point> = []
  const ups: Array<Point> = []
  const along: Array<number> = []
  const ring = (point: Point, tangent: Point, up: Point, distance: number) => {
    points.push(point)
    tangents.push(tangent)
    ups.push(up)
    along.push(distance)
  }
  // A corner: one ring at its point, its way on halfway between the way in and the way out.
  const across = (into: Station, out: Station) => {
    const sum = plus(into.tangent, out.tangent)
    const tangent = size(sum) > 1e-6 ? unit(sum) : unit(cross(into.up, into.tangent))
    ring(out.point, tangent, unit(swing(into.up, into.tangent, tangent)), out.distance)
  }
  const cosine = Math.cos((ringTurn * Math.PI) / 180)
  const spacing = length * ringShare
  // A closed curve's last station is its first again: the sweep joins the last ring to the first.
  const last = closed ? stations.length - 2 : stations.length - 1
  let kept: Station | undefined
  for (let index = 0; index <= last; index++) {
    const station = stations[index]
    if (station === undefined) continue
    const next = stations[index + 1]
    // A corner: two stations at one point.
    if (next !== undefined && next.distance === station.distance) {
      across(station, next)
      kept = next
      index++
      continue
    }
    // Where a closed curve comes round through a corner, the way in is its last station's.
    const end = stations.at(-1)
    if (index === 0 && seam && end !== undefined) {
      across(end, station)
      kept = station
      continue
    }
    const due =
      kept === undefined ||
      index === last ||
      dot(kept.tangent, station.tangent) <= cosine ||
      station.distance - kept.distance >= spacing
    if (!due) continue
    ring(station.point, station.tangent, station.up, station.distance)
    kept = station
  }
  if (closed) along.push(length)
  return { points, tangents, ups, along, closed, length }
}
