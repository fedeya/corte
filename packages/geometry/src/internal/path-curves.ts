import type { Command } from "@corte/core/Path"
import * as PathCurves from "@corte/shapes/Curves"

type Point = PathCurves.Point
type Curve = PathCurves.Curve
type Arc = PathCurves.Arc
type Cubic = PathCurves.Cubic
const { line, position, cubic, mix } = PathCurves
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const magnitude = ({ x, y }: Point): number => Math.hypot(x, y)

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

const arcLength = (curve: Curve, to: number): number => {
  if (curve.kind === "line") return magnitude(subtract(curve.end, curve.start)) * to
  const speed =
    curve.kind === "arc"
      ? (t: number) => magnitude(arcVelocity(curve, t))
      : (t: number) => 3 * magnitude(cubicSlope(curve, t))
  let from = 0
  let sum = 0
  if (curve.kind === "cubic") {
    for (const split of curve.turns) {
      if (split >= to) break
      if (split === from) continue
      sum += adaptiveLength(speed, from, split, integrate(speed, from, split), 14)
      from = split
    }
  }
  return sum + adaptiveLength(speed, from, to, integrate(speed, from, to), 14)
}

export const length = (curve: Curve): number => arcLength(curve, 1)

export const parameter = (curve: Curve, distance: number, total: number): number => {
  if (distance <= 0) return 0
  if (distance >= total) return 1
  if (curve.kind === "line") return distance / total
  let low = 0
  let high = 1
  for (let i = 0; i < 44; i++) {
    const mid = (low + high) / 2
    const measured = arcLength(curve, mid)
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
