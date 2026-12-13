import type { PathAttachment, VertexWeight } from "@openbone/core"
import * as Path from "@corte/geometry/Path"
import * as Result from "effect/Result"

type Point = Path.CubicContour["start"]
type Knot = { incoming: Point; at: Point; out: Point }

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const knot = (at: Point): Knot => ({ incoming: at, at, out: at })

export const bind = (
  name: string,
  d: string,
  width: number,
  bones: readonly [{ name: string; at: Point }, { name: string; at: Point }],
  axis: Point,
): ReadonlyArray<PathAttachment> | undefined => {
  const contours = Path.cubicContours(d)
  if (Result.isFailure(contours)) return undefined
  const [upper, lower] = bones
  const across = (p: Point) => (p.x - lower.at.x) * axis.x + (p.y - lower.at.y) * axis.y

  const attachments: Array<PathAttachment> = []
  let knots: Array<Knot> = []
  const add = (from: Point, out: Point, incoming: Point, end: Point, depth = 0): void => {
    const offsets = [across(from), across(out), across(incoming), across(end)]
    const min = Math.min(...offsets)
    const max = Math.max(...offsets)
    // Split where the weights change along a long curve. A straight stroke crossing the
    // elbow needs a curve through the bend even when it has no authored points there.
    if (depth < 12 && min < width / 2 && max > -width / 2 && max - min > width / 4) {
      const a = between(from, out, 0.5)
      const b = between(out, incoming, 0.5)
      const c = between(incoming, end, 0.5)
      const d = between(a, b, 0.5)
      const e = between(b, c, 0.5)
      const middle = between(d, e, 0.5)
      add(from, a, d, middle, depth + 1)
      add(middle, e, c, end, depth + 1)
      return
    }
    const last = knots.at(-1) ?? knot(from)
    if (knots.length === 0) knots.push(last)
    last.out = out
    knots.push({ ...knot(end), incoming })
  }

  const influence = (point: Point, bone: (typeof bones)[number], weight: number): VertexWeight => ({
    bone: bone.name,
    x: point.x - bone.at.x,
    y: bone.at.y - point.y,
    weight,
  })
  const finite = ({ x, y }: Point) => Number.isFinite(Math.fround(x)) && Number.isFinite(Math.fround(y))
  for (const { start, closed, curves } of contours.success) {
    if (!finite(start)) return undefined
    let from = start
    for (const [, out, incoming, end] of curves) {
      if (!finite(out) || !finite(incoming) || !finite(end)) return undefined
      add(from, out, incoming, end)
      from = end
    }
    if (knots.length > 1) {
      const points = knots.flatMap(({ incoming, at, out }) => [incoming, at, out])
      attachments.push({
        type: "path",
        name,
        color: "#ffffff",
        closed,
        vertices: points.flatMap(({ x, y }) => [x - upper.at.x, upper.at.y - y]),
        weights: points.map((p) => {
          const t = Math.min(1, Math.max(0, across(p) / width + 0.5))
          const weight = t * t * (3 - 2 * t)
          return [influence(p, upper, 1 - weight), influence(p, lower, weight)]
        }),
      })
    }
    knots = []
  }

  return attachments.length > 0 ? attachments : undefined
}

export const toSvg = (v: Float32Array, closed: boolean): string => {
  const point = (i: number) => `${v[i]} ${-(v[i + 1] ?? 0)}`
  let d = `M ${point(2)}`
  for (let i = 6; i < v.length; i += 6) d += ` C ${point(i - 2)} ${point(i)} ${point(i + 2)}`
  return closed ? d + " Z" : d
}
