import * as Cause from "effect/Cause"
import { freeze } from "./path-command.ts"
import { type Command, type Commands, writeCommands } from "@corte/core/Path"
import * as Curves from "./path-curves.ts"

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
  readonly commands: Commands
  readonly length: number
  readonly contours: ReadonlyArray<MeasuredContour>
  readonly curves: ReadonlyArray<MeasuredCurve>
  readonly last: MeasuredCurve
}

export const readContours = (commands: Commands): ReadonlyArray<Contour> => {
  const contours: Array<Contour> = []
  let at = { x: 0, y: 0 }
  let start = at
  let curves: Array<Curves.Curve> = []
  let open = false
  for (const segment of commands) {
    let curve: Curves.Curve | undefined
    switch (segment[0]) {
      case "M":
        if (open) contours.push({ start, curves, closed: false })
        start = at = segment[1]
        curves = []
        open = true
        continue
      case "Z":
        curves.push(Curves.line(at, start))
        contours.push({ start, curves, closed: true })
        at = start
        curves = []
        open = false
        continue
      case "L":
        curve = Curves.line(at, segment[1])
        break
      case "Q":
        curve = Curves.quadratic(at, segment[1], segment[2])
        break
      case "C":
        curve = Curves.cubic(at, segment[1], segment[2], segment[3])
        break
      case "A":
        curve = Curves.ellipticalArc(at, segment[6], {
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

const contourCommands = ({ curves, closed }: Contour): Array<Command> => {
  // Represent the last line of a closed contour by Z so its join stays closed.
  const commands = (closed ? curves.slice(0, -1) : curves).map(Curves.command)
  if (closed) commands.push(["Z"])
  return commands
}

const measure = (
  contours: ReadonlyArray<Contour>,
  source?: { readonly svg?: string; readonly commands: Commands },
): Geometry | undefined => {
  const first = contours[0]
  if (first === undefined) return undefined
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
  const commands = freeze(
    source?.commands ?? [
      ["M", first.start],
      ...contourCommands(first),
      ...contours.slice(1).flatMap((contour): Commands => [["M", contour.start], ...contourCommands(contour)]),
    ],
  )
  return {
    svg: source?.svg ?? writeCommands(commands),
    commands,
    length: distance,
    contours: measured,
    curves: moving,
    last,
  }
}

export const read = (commands: Commands, svg?: string): Geometry | undefined =>
  measure(readContours(commands), { commands, ...(svg === undefined ? {} : { svg }) })

export const at = (path: Geometry, distance: number) => {
  const { curve, from, length, to } = path.curves.find((curve) => curve.to >= distance) ?? path.last
  return { curve, t: distance === to ? 1 : Curves.parameter(curve, distance - from, length) }
}

export const bounds = (path: Geometry) => {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const { curves } of path.contours) {
    for (const { curve } of curves) {
      for (const { x, y } of Curves.extrema(curve)) {
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
      }
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

const subdivisions = (operation: string, parameter: string, spacing: number) => {
  if (!Number.isFinite(spacing) || spacing <= 0) {
    throw new Cause.IllegalArgumentError(`${operation} expects ${parameter} to be positive and finite`)
  }
  let remaining = 1_000_000
  return (distance: number, extraPoints = 0): number => {
    const count = distance === 0 ? 0 : Math.max(1, Math.ceil(distance / spacing))
    remaining -= count + extraPoints
    if (remaining < 0) {
      throw new Cause.IllegalArgumentError(`${operation} needs more than 1,000,000 points; increase ${parameter}`)
    }
    return count
  }
}

export const resample = (path: Geometry, maxSpacing: number) => {
  const steps = subdivisions("Path.resample", "maxSpacing", maxSpacing)
  return path.contours.map(({ contour, curves }) => {
    const length = curves.reduce((total, entry) => total + entry.length, 0)
    const points: [Curves.Point, ...Array<Curves.Point>] = [{ ...contour.start }]
    const count = steps(length, length === 0 || !contour.closed ? 1 : 0)
    let index = 0
    let entry = curves[index]
    let traveled = 0
    for (let i = 1; i < count; i++) {
      const distance = length * (i / count)
      while (entry !== undefined && traveled + entry.length < distance) {
        traveled += entry.length
        entry = curves[++index]
      }
      if (entry !== undefined) {
        const t = Curves.parameter(entry.curve, distance - traveled, entry.length)
        points.push({ ...Curves.position(entry.curve, t) })
      }
    }
    if (!contour.closed && count > 0) {
      const last = curves.at(-1)
      if (last !== undefined) points.push({ ...last.curve.end })
    }
    return { closed: contour.closed, points }
  })
}

export const warp = (path: Geometry, mapPoint: (point: Curves.Point) => Curves.Point, maxSegmentLength: number) => {
  const steps = subdivisions("Path.warp", "maxSegmentLength", maxSegmentLength)
  const map = (point: Curves.Point): Curves.Point => {
    const { x, y } = mapPoint({ ...point })
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Cause.IllegalArgumentError("Path.warp requires the point mapper to return finite coordinates")
    }
    return { x, y }
  }
  const contours = path.contours.map(({ contour, curves }) => {
    steps(0, 1)
    const start = map(contour.start)
    let from = start
    const mapped: Array<Curves.Curve> = []
    for (const [index, { curve, length }] of curves.entries()) {
      const count = Math.max(1, steps(length, length === 0 ? 1 : 0))
      for (let i = 1; i <= count; i++) {
        const to =
          i < count
            ? map(Curves.position(curve, Curves.parameter(curve, length * (i / count), length)))
            : contour.closed && index === curves.length - 1
              ? start
              : map(curve.end)
        mapped.push(Curves.line(from, to))
        from = to
      }
    }
    return { start, curves: mapped, closed: contour.closed }
  })
  return measure(contours)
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
