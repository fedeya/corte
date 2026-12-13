import type { Commands } from "./commands.ts"

export type Point = Commands[0][1]

interface Line {
  readonly kind: "line"
  readonly start: Point
  readonly end: Point
}

export interface Cubic {
  readonly kind: "cubic"
  readonly start: Point
  readonly control1: Point
  readonly control2: Point
  readonly turns: ReadonlyArray<number>
  readonly end: Point
}

export interface Arc {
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

export const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x * (1 - t) + b.x * t,
  y: a.y * (1 - t) + b.y * t,
})

const quadratic = (start: Point, control: Point, end: Point): Cubic =>
  cubic(start, mix(start, control, 2 / 3), mix(end, control, 2 / 3), end)

/** SVG 2 endpoint-to-center conversion, including the radii correction for an undersized ellipse. */
const ellipticalArc = (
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

// Bounds and length use the same turns. Splitting the length integral here
// also catches short reversals that fall between quadrature samples.
export const cubic = (start: Point, control1: Point, control2: Point, end: Point): Cubic => {
  const turns: Array<number> = []
  for (const axis of ["x", "y"] as const) {
    const roots = slopeRoots(control1[axis] - start[axis], control2[axis] - control1[axis], end[axis] - control2[axis])
    for (const t of roots) if (t > 0 && t < 1) turns.push(t)
  }
  if (turns.length > 1) turns.sort((a, b) => a - b)
  return { kind: "cubic", start, control1, control2, end, turns }
}

const includeArcExtrema = (curve: Arc, include: (point: Point) => void) => {
  // Each rotated axis is A cos(angle) + B sin(angle). Its extremes occur a half-turn apart.
  const x = Math.atan2(-curve.sine * curve.radiusY, curve.cosine * curve.radiusX)
  const y = Math.atan2(curve.cosine * curve.radiusY, curve.sine * curve.radiusX)
  const turn = 2 * Math.PI
  const direction = Math.sign(curve.sweep)
  for (const angle of [x, x + Math.PI, y, y + Math.PI]) {
    const delta = ((((angle - curve.startAngle) * direction) % turn) + turn) % turn
    const t = delta / Math.abs(curve.sweep)
    if (t > 0 && t < 1) include(position(curve, t))
  }
}

export interface Contour {
  readonly start: Point
  readonly curves: ReadonlyArray<Curve>
  readonly closed: boolean
}

export const readContours = (commands: Commands): ReadonlyArray<Contour> => {
  const contours: Array<Contour> = []
  let at = { x: 0, y: 0 }
  let start = at
  let curves: Array<Curve> = []
  let open = false
  for (const segment of commands) {
    let curve: Curve | undefined
    switch (segment[0]) {
      case "M":
        if (open) contours.push({ start, curves, closed: false })
        start = at = segment[1]
        curves = []
        open = true
        continue
      case "Z":
        curves.push(line(at, start))
        contours.push({ start, curves, closed: true })
        at = start
        curves = []
        open = false
        continue
      case "L":
        curve = line(at, segment[1])
        break
      case "Q":
        curve = quadratic(at, segment[1], segment[2])
        break
      case "C":
        curve = cubic(at, segment[1], segment[2], segment[3])
        break
      case "A":
        curve = ellipticalArc(at, segment[6], {
          radiusX: segment[1],
          radiusY: segment[2],
          rotation: segment[3],
          large: segment[4] === 1,
          clockwise: segment[5] === 1,
        })
        break
    }
    if (curve === undefined) continue
    curves.push(curve)
    at = curve.end
    open = true
  }
  if (open) contours.push({ start, curves, closed: false })
  return contours
}

export interface Bounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

// A move sets the next start but draws no segment. Keep actual zero-length
// segments, whose caps can paint even though they contribute no distance.
export const bounds = (contours: ReadonlyArray<Contour>): Bounds | undefined => {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  const include = ({ x, y }: Point) => {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  for (const { curves } of contours) {
    for (const curve of curves) {
      include(curve.start)
      include(curve.end)
      if (curve.kind === "arc") includeArcExtrema(curve, include)
      if (curve.kind === "cubic") {
        for (const t of curve.turns) include(position(curve, t))
      }
    }
  }
  return left === Infinity ? undefined : { left, top, right, bottom }
}
