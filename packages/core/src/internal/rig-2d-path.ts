import type { PathAttachment, VertexWeight } from "@openbone/core"
import { read } from "./path-data.ts"

type Point = { readonly x: number; readonly y: number }
type Cubic = readonly [start: Point, out: Point, incoming: Point, end: Point]
type Knot = { incoming: Point; at: Point; out: Point }

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const line = (start: Point, end: Point): Cubic => [start, between(start, end, 1 / 3), between(start, end, 2 / 3), end]
const knot = (at: Point): Knot => ({ incoming: at, at, out: at })

export const bind = (
  name: string,
  d: string,
  width: number,
  bones: readonly [{ name: string; at: Point }, { name: string; at: Point }],
  axis: Point,
): ReadonlyArray<PathAttachment> | undefined => {
  const path = read(d)?.unshort().unarc().abs()
  if (
    path === undefined ||
    path.segments.some((segment) => segment.some((v) => typeof v === "number" && !Number.isFinite(Math.fround(v))))
  ) {
    return undefined
  }
  const [upper, lower] = bones
  const across = (p: Point) => (p.x - lower.at.x) * axis.x + (p.y - lower.at.y) * axis.y

  const attachments: Array<PathAttachment> = []
  let knots: Array<Knot> = []
  let normalized = true
  let start = { x: 0, y: 0 }
  const add = ([from, out, incoming, end]: Cubic, depth = 0): void => {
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
      add([from, a, d, middle], depth + 1)
      add([middle, e, c, end], depth + 1)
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
  const flush = (closed: boolean) => {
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

  path.iterate((segment, _index, x, y) => {
    const from = { x, y }
    switch (segment[0]) {
      case "M":
        flush(false)
        start = { x: segment[1], y: segment[2] }
        break
      case "L":
        add(line(from, { x: segment[1], y: segment[2] }))
        break
      case "H":
        add(line(from, { x: segment[1], y }))
        break
      case "V":
        add(line(from, { x, y: segment[1] }))
        break
      case "C":
        add([
          from,
          { x: segment[1], y: segment[2] },
          { x: segment[3], y: segment[4] },
          { x: segment[5], y: segment[6] },
        ])
        break
      case "Q": {
        const control = { x: segment[1], y: segment[2] }
        const end = { x: segment[3], y: segment[4] }
        add([from, between(from, control, 2 / 3), between(end, control, 2 / 3), end])
        break
      }
      case "Z":
      case "z":
        if (x !== start.x || y !== start.y) add(line(from, start))
        flush(true)
        break
      // svgpath converts these commands before iteration. Reject unexpected backend output.
      case "A":
      case "S":
      case "T":
      case "a":
      case "c":
      case "h":
      case "l":
      case "m":
      case "q":
      case "s":
      case "t":
      case "v":
        normalized = false
        break
    }
  })
  flush(false)
  return normalized && attachments.length > 0 ? attachments : undefined
}

export const toSvg = (v: Float32Array, closed: boolean): string => {
  const point = (i: number) => `${v[i]} ${-(v[i + 1] ?? 0)}`
  let d = `M ${point(2)}`
  for (let i = 6; i < v.length; i += 6) d += ` C ${point(i - 2)} ${point(i)} ${point(i + 2)}`
  return closed ? d + " Z" : d
}
