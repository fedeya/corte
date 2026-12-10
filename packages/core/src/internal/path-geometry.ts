import * as Curves from "./path-curves.ts"
import type * as SvgPath from "./path-data.ts"

type ParsedPath = NonNullable<ReturnType<typeof SvgPath.read>>

interface Contour {
  readonly start: Curves.Point
  readonly curves: ReadonlyArray<Curves.Curve>
  readonly closed: boolean
}

interface MeasuredCurve {
  readonly curve: Curves.Curve
  readonly length: number
  readonly from: number
  readonly to: number
}

interface MeasuredContour {
  readonly contour: Contour
  readonly curves: ReadonlyArray<MeasuredCurve>
  readonly from: number
  readonly to: number
}

export interface Geometry {
  readonly svg: string
  readonly length: number
  readonly contours: ReadonlyArray<MeasuredContour>
  readonly curves: ReadonlyArray<MeasuredCurve>
  readonly last: MeasuredCurve
}

const readContours = (parsed: ParsedPath): ReadonlyArray<Contour> | undefined => {
  const contours: Array<Contour> = []
  let at = { x: 0, y: 0 }
  let start = at
  let curves: Array<Curves.Curve> = []
  let open = false
  for (const segment of parsed.abs().unshort().segments) {
    if (segment.some((entry) => typeof entry === "number" && !Number.isFinite(entry))) return undefined
    let curve: Curves.Curve | undefined
    switch (segment[0]) {
      case "M":
        if (open) contours.push({ start, curves, closed: false })
        start = at = { x: segment[1], y: segment[2] }
        curves = []
        open = true
        continue
      case "Z":
      case "z":
        curves.push(Curves.line(at, start))
        contours.push({ start, curves, closed: true })
        at = start
        curves = []
        open = false
        continue
      case "L":
        curve = Curves.line(at, { x: segment[1], y: segment[2] })
        break
      case "H":
        curve = Curves.line(at, { x: segment[1], y: at.y })
        break
      case "V":
        curve = Curves.line(at, { x: at.x, y: segment[1] })
        break
      case "Q":
        curve = Curves.quadratic(at, { x: segment[1], y: segment[2] }, { x: segment[3], y: segment[4] })
        break
      case "C":
        curve = Curves.cubic(
          at,
          { x: segment[1], y: segment[2] },
          { x: segment[3], y: segment[4] },
          { x: segment[5], y: segment[6] },
        )
        break
      case "A":
        curve = Curves.ellipticalArc(
          at,
          { x: segment[6], y: segment[7] },
          {
            radiusX: segment[1],
            radiusY: segment[2],
            rotation: segment[3],
            large: segment[4] === 1,
            clockwise: segment[5] === 1,
          },
        )
        break
      default:
        return undefined
    }
    if (curve === undefined) continue
    curves.push(curve)
    at = curve.end
    open = true
  }
  if (open) contours.push({ start, curves, closed: false })
  return contours
}

const write = (contours: ReadonlyArray<Contour>): string =>
  contours
    .map(({ start, curves, closed }) => {
      // The final line of a closed contour is represented by Z, so its join also stays closed.
      const commands = (closed ? curves.slice(0, -1) : curves).map(Curves.svgCommand)
      return [`M ${Curves.coordinates(start)}`, ...commands, ...(closed ? ["Z"] : [])].join(" ")
    })
    .join(" ")

const measure = (contours: ReadonlyArray<Contour>, svg?: string): Geometry | undefined => {
  let distance = 0
  let last: MeasuredCurve | undefined
  const moving: Array<MeasuredCurve> = []
  const measured: Array<MeasuredContour> = []
  for (const contour of contours) {
    const from = distance
    const curves: Array<MeasuredCurve> = []
    for (const curve of contour.curves) {
      const length = Curves.length(curve)
      const next = distance + length
      if (!Number.isFinite(next)) return undefined
      const entry = { curve, length, from: distance, to: next }
      if (next > distance) {
        moving.push(entry)
        last = entry
      }
      curves.push(entry)
      distance = next
    }
    measured.push({ contour, curves, from, to: distance })
  }
  if (last === undefined) return undefined
  return { svg: svg ?? write(contours), length: distance, contours: measured, curves: moving, last }
}

export const read = (parsed: ParsedPath, svg: string): Geometry | undefined => {
  const contours = readContours(parsed)
  return contours === undefined ? undefined : measure(contours, svg)
}

export const at = (path: Geometry, distance: number) => {
  const { curve, from, length, to } = path.curves.find((curve) => curve.to >= distance) ?? path.last
  return { curve, t: distance === to ? 1 : Curves.parameter(curve, distance - from, length) }
}

const includesPoint = (point: number, from: number, to: number): boolean =>
  (point > from && point <= to) || (point === 0 && from === 0)

const part = (entry: MeasuredCurve, from: number, to: number): Curves.Curve | undefined => {
  if (entry.from === entry.to) return includesPoint(entry.from, from, to) ? entry.curve : undefined
  const lo = Math.max(from, entry.from)
  const hi = Math.min(to, entry.to)
  if (hi <= lo) return undefined
  const start = Curves.parameter(entry.curve, lo - entry.from, entry.length)
  const end = hi === entry.to ? 1 : Curves.parameter(entry.curve, hi - entry.from, entry.length)
  return end > start ? Curves.slice(entry.curve, start, end) : undefined
}

export const trim = (path: Geometry, from: number, to: number): Geometry | undefined => {
  if (to <= from) return undefined
  if (from === 0 && to === path.length) return path
  const contours: Array<Contour> = []
  for (const entry of path.contours) {
    if (entry.from === entry.to) {
      if (includesPoint(entry.from, from, to)) contours.push(entry.contour)
    } else if (from <= entry.from && to >= entry.to) {
      contours.push(entry.contour)
    } else if (to > entry.from && from < entry.to) {
      const curves = entry.curves.flatMap((curve) => {
        const visible = part(curve, from, to)
        return visible === undefined ? [] : [visible]
      })
      const first = curves[0]
      if (first !== undefined) contours.push({ start: first.start, curves, closed: false })
    }
  }
  return measure(contours)
}
