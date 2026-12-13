import type { Command } from "./path-command.ts"

export interface Point {
  readonly x: number
  readonly y: number
}

interface Line {
  readonly kind: "line"
  readonly start: Point
  readonly end: Point
}

interface Cubic {
  readonly kind: "cubic"
  readonly start: Point
  readonly control1: Point
  readonly control2: Point
  readonly end: Point
}

interface Arc {
  readonly kind: "arc"
  readonly start: Point
  readonly end: Point
  readonly center: Point
  readonly radiusX: number
  readonly radiusY: number
  readonly rotation: number
  readonly cosine: number
  readonly sine: number
  readonly startAngle: number
  readonly sweep: number
}

export type Curve = Line | Cubic | Arc

export const line = (start: Point, end: Point): Line => ({ kind: "line", start, end })

export const cubic = (start: Point, control1: Point, control2: Point, end: Point): Cubic => ({
  kind: "cubic",
  start,
  control1,
  control2,
  end,
})

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t })
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const magnitude = ({ x, y }: Point): number => Math.hypot(x, y)

export const quadratic = (start: Point, control: Point, end: Point): Cubic =>
  cubic(start, mix(start, control, 2 / 3), mix(end, control, 2 / 3), end)

/** SVG 2 endpoint-to-center conversion, including the radii correction for an undersized ellipse. */
export const ellipticalArc = (
  start: Point,
  end: Point,
  {
    radiusX,
    radiusY,
    rotation,
    large,
    clockwise,
  }: {
    readonly radiusX: number
    readonly radiusY: number
    readonly rotation: number
    readonly large: boolean
    readonly clockwise: boolean
  },
): Curve | undefined => {
  if (start.x === end.x && start.y === end.y) return undefined
  if (radiusX === 0 || radiusY === 0) return line(start, end)
  const radians = (rotation % 360) * (Math.PI / 180)
  const cosine = Math.cos(radians)
  const sine = Math.sin(radians)
  const halfX = start.x / 2 - end.x / 2
  const halfY = start.y / 2 - end.y / 2
  const x = (cosine * halfX + sine * halfY) / Math.abs(radiusX)
  const y = (-sine * halfX + cosine * halfY) / Math.abs(radiusY)
  const distance = Math.hypot(x, y)
  const scale = Math.max(1, distance)
  const rx = Math.abs(radiusX) * scale
  const ry = Math.abs(radiusY) * scale
  const side = large === clockwise ? -1 : 1
  const offset = side * Math.sqrt(Math.max(0, 1 - distance * distance))
  const centerX = offset * (y / distance)
  const centerY = -offset * (x / distance)
  const mid = mix(start, end, 0.5)
  const center = {
    x: mid.x + cosine * rx * centerX - sine * ry * centerY,
    y: mid.y + sine * rx * centerX + cosine * ry * centerY,
  }
  const startAngle = Math.atan2(y / scale - centerY, x / scale - centerX)
  // The half chord in unit-circle space gives the minor angle even when the
  // endpoint angles round to the same value. The other arc travels the rest of a turn.
  const minor = 2 * Math.asin(Math.min(1, distance))
  const sweep = (clockwise ? 1 : -1) * (large ? 2 * Math.PI - minor : minor)
  return { kind: "arc", start, end, center, radiusX: rx, radiusY: ry, rotation, cosine, sine, startAngle, sweep }
}

export const position = (curve: Curve, t: number): Point => {
  if (t === 0) return curve.start
  if (t === 1) return curve.end
  switch (curve.kind) {
    case "line":
      return mix(curve.start, curve.end, t)
    case "cubic": {
      const a = mix(curve.start, curve.control1, t)
      const b = mix(curve.control1, curve.control2, t)
      const c = mix(curve.control2, curve.end, t)
      return mix(mix(a, b, t), mix(b, c, t), t)
    }
    case "arc": {
      const angle = curve.startAngle + t * curve.sweep
      const x = curve.radiusX * Math.cos(angle)
      const y = curve.radiusY * Math.sin(angle)
      return {
        x: curve.center.x + curve.cosine * x - curve.sine * y,
        y: curve.center.y + curve.sine * x + curve.cosine * y,
      }
    }
  }
}

const cubicSlope = (curve: Cubic, t: number): Point => {
  const a = subtract(curve.control1, curve.start)
  const b = subtract(curve.control2, curve.control1)
  const c = subtract(curve.end, curve.control2)
  return mix(mix(a, b, t), mix(b, c, t), t)
}

const arcVelocity = (curve: Arc, t: number): Point => {
  const angle = curve.startAngle + t * curve.sweep
  const x = -curve.radiusX * Math.sin(angle) * curve.sweep
  const y = curve.radiusY * Math.cos(angle) * curve.sweep
  return { x: curve.cosine * x - curve.sine * y, y: curve.sine * x + curve.cosine * y }
}

// Cubics tangent to the ellipse at both ends and passing through its midpoint.
// Use the authored endpoints so adjacent segments meet exactly.
export const arcCubics = (arc: Arc): ReadonlyArray<Cubic> => {
  const count = Math.max(1, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 2) - Number.EPSILON))
  const scale = ((4 / 3) * Math.tan(arc.sweep / (4 * count))) / arc.sweep
  const handle = (point: Point, t: number, factor: number) => {
    const velocity = arcVelocity(arc, t)
    return { x: point.x + velocity.x * factor, y: point.y + velocity.y * factor }
  }
  return Array.from({ length: count }, (_, index) => {
    const from = index / count
    const to = (index + 1) / count
    const start = position(arc, from)
    const end = position(arc, to)
    return cubic(start, handle(start, from, scale), handle(end, to, -scale), end)
  })
}

export const tangent = (curve: Curve, t: number): Point => {
  const direction = (() => {
    switch (curve.kind) {
      case "line":
        return subtract(curve.end, curve.start)
      case "arc":
        return arcVelocity(curve, t)
      case "cubic": {
        const slope = cubicSlope(curve, t)
        const a = subtract(curve.control1, curve.start)
        const b = subtract(curve.control2, curve.control1)
        const c = subtract(curve.end, curve.control2)
        const tolerance = Math.max(magnitude(a), magnitude(b), magnitude(c)) * Number.EPSILON * 8
        if (magnitude(slope) > tolerance) return slope
        const before = subtract(b, a)
        const after = subtract(c, b)
        const acceleration = mix(before, after, t)
        const oneSided = t === 0 ? 1 : -1
        // At a cusp take the limit on approach, or on departure at the start of a segment.
        if (magnitude(acceleration) > tolerance) return { x: oneSided * acceleration.x, y: oneSided * acceleration.y }
        return subtract(after, before)
      }
    }
  })()
  const norm = magnitude(direction)
  return { x: direction.x === 0 ? 0 : direction.x / norm, y: direction.y === 0 ? 0 : direction.y / norm }
}

// Five-point Gauss–Legendre quadrature. Compare the integral over the whole interval to the sum
// over its halves, so bends and cusps get more samples without flattening the curve into chords.
const integrate = (speed: (t: number) => number, a: number, b: number): number => {
  const mid = (a + b) / 2
  const half = (b - a) / 2
  const inner = half * 0.5384693101056831
  const outer = half * 0.906179845938664
  return (
    half * 0.5688888888888889 * speed(mid) +
    half * 0.47862867049936647 * (speed(mid - inner) + speed(mid + inner)) +
    half * 0.23692688505618908 * (speed(mid - outer) + speed(mid + outer))
  )
}

const adaptiveLength = (speed: (t: number) => number, a: number, b: number, whole: number, depth: number): number => {
  const mid = (a + b) / 2
  const left = integrate(speed, a, mid)
  const right = integrate(speed, mid, b)
  const sum = left + right
  if (!Number.isFinite(sum) || depth === 0 || Math.abs(sum - whole) <= sum * 1e-10) return sum
  return adaptiveLength(speed, a, mid, left, depth - 1) + adaptiveLength(speed, mid, b, right, depth - 1)
}

const slopeRoots = (start: number, middle: number, end: number): ReadonlyArray<number> => {
  if (Math.min(start, middle, end) >= 0 || Math.max(start, middle, end) <= 0) return []
  const scale = Math.max(Math.abs(start), Math.abs(middle), Math.abs(end))
  const constant = start / scale
  const linear = 2 * (middle / scale - constant)
  const quadratic = end / scale - constant - linear
  if (quadratic === 0) return [-constant / linear]
  const discriminant = linear * linear - 4 * quadratic * constant
  if (discriminant < 0) return []
  if (discriminant === 0) return [-linear / (2 * quadratic)]
  const root = Math.sqrt(discriminant)
  const q = -(linear + (linear < 0 ? -root : root)) / 2
  return [q / quadratic, constant / q]
}

const lengthBreaks = (curve: Curve): ReadonlyArray<number> => {
  if (curve.kind !== "cubic") return []
  const a = subtract(curve.control1, curve.start)
  const b = subtract(curve.control2, curve.control1)
  const c = subtract(curve.end, curve.control2)
  // Quadrature can miss a short reversal when all its samples fall on one side of it.
  return [...slopeRoots(a.x, b.x, c.x), ...slopeRoots(a.y, b.y, c.y)]
    .filter((t) => t > 0 && t < 1)
    .sort((a, b) => a - b)
}

export const extrema = (curve: Curve): ReadonlyArray<Point> => {
  if (curve.kind !== "arc") return [curve.start, ...lengthBreaks(curve).map((t) => position(curve, t)), curve.end]
  // Each rotated axis is A cos(angle) + B sin(angle). Its extremes occur a half-turn apart.
  const x = Math.atan2(-curve.sine * curve.radiusY, curve.cosine * curve.radiusX)
  const y = Math.atan2(curve.cosine * curve.radiusY, curve.sine * curve.radiusX)
  const turn = 2 * Math.PI
  const direction = Math.sign(curve.sweep)
  const points = [curve.start, curve.end]
  for (const angle of [x, x + Math.PI, y, y + Math.PI]) {
    const delta = ((((angle - curve.startAngle) * direction) % turn) + turn) % turn
    const t = delta / Math.abs(curve.sweep)
    if (t > 0 && t < 1) points.push(position(curve, t))
  }
  return points
}

const arcLength = (curve: Curve, to: number, breaks: ReadonlyArray<number>): number => {
  if (curve.kind === "line") return magnitude(subtract(curve.end, curve.start)) * to
  const speed =
    curve.kind === "arc"
      ? (t: number) => magnitude(arcVelocity(curve, t))
      : (t: number) => 3 * magnitude(cubicSlope(curve, t))
  let from = 0
  let sum = 0
  for (const split of breaks) {
    if (split >= to) break
    if (split === from) continue
    sum += adaptiveLength(speed, from, split, integrate(speed, from, split), 14)
    from = split
  }
  return sum + adaptiveLength(speed, from, to, integrate(speed, from, to), 14)
}

export const length = (curve: Curve): number => arcLength(curve, 1, lengthBreaks(curve))

export const parameter = (curve: Curve, distance: number, total: number): number => {
  if (distance <= 0) return 0
  if (distance >= total) return 1
  if (curve.kind === "line") return distance / total
  const breaks = lengthBreaks(curve)
  let low = 0
  let high = 1
  for (let i = 0; i < 44; i++) {
    const mid = (low + high) / 2
    const measured = arcLength(curve, mid, breaks)
    if (measured < distance) low = mid
    else high = mid
  }
  return (low + high) / 2
}

export const slice = (curve: Curve, from: number, to: number): Curve | undefined => {
  if (from === 0 && to === 1) return curve
  const start = position(curve, from)
  const end = position(curve, to)
  switch (curve.kind) {
    case "line":
      return line(start, end)
    case "arc":
      if (start.x === end.x && start.y === end.y) return undefined
      return {
        ...curve,
        start,
        end,
        startAngle: curve.startAngle + from * curve.sweep,
        sweep: (to - from) * curve.sweep,
      }
    case "cubic": {
      // Endpoints and first derivatives determine the cubic on the smaller parameter interval.
      const span = to - from
      const a = cubicSlope(curve, from)
      const b = cubicSlope(curve, to)
      return cubic(
        start,
        { x: start.x + span * a.x, y: start.y + span * a.y },
        { x: end.x - span * b.x, y: end.y - span * b.y },
        end,
      )
    }
  }
}

export const command = (curve: Curve): Command => {
  switch (curve.kind) {
    case "line":
      return ["L", curve.end]
    case "cubic":
      return ["C", curve.control1, curve.control2, curve.end]
    case "arc":
      return [
        "A",
        curve.radiusX,
        curve.radiusY,
        curve.rotation,
        Math.abs(curve.sweep) > Math.PI ? 1 : 0,
        curve.sweep > 0 ? 1 : 0,
        curve.end,
      ]
  }
}
