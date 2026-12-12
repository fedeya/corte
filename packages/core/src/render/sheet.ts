import { interpolate, project } from "../internal/deformation.ts"
import type * as Drawn from "./drawn.ts"
import type { Bounds } from "./text-lines.ts"

type Sheet = NonNullable<Drawn.Group["deformation"]>
export const rest = ({ width, height }: Sheet): Bounds => ({ left: 0, top: 0, right: width, bottom: height })
export const follow = (sheet: Sheet, point: Drawn.Point): Drawn.Point => {
  const { width, height } = sheet
  if (width === 0 || height === 0) return point
  const at = { u: point.x / width, v: point.y / height }
  const { across, down } = "projection" in sheet ? project(sheet.projection, at) : interpolate(sheet, at)
  return { x: across * width, y: down * height }
}

// A folded sheet can cover the same pixel more than once. Invert only
// unambiguous references, allowing the two visits to a shared edge.
export const unwarp = (sheet: Sheet, point: Drawn.Point): Drawn.Point | undefined => {
  const { width, height } = sheet
  if (width <= 0 || height <= 0) return undefined
  const x = point.x / width,
    y = point.y / height
  if ("projection" in sheet) {
    const [a, b, c, d, e, f, g, h] = sheet.projection
    const det = (a - g * x) * (e - h * y) - (b - h * x) * (d - g * y)
    if (det === 0) return undefined
    const u = ((x - c) * (e - h * y) - (y - f) * (b - h * x)) / det
    const v = ((y - f) * (a - g * x) - (x - c) * (d - g * y)) / det
    return u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9 ? { x: u * width, y: v * height } : undefined
  }
  const { columns, rows, points } = sheet
  let result: Drawn.Point | undefined
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i,
        c = a + columns + 1
      const bPoint = points[a + 1],
        cPoint = points[c]
      if (!bPoint || !cPoint) continue
      for (const corner of [a, c + 1]) {
        const p = points[corner]
        if (!p) continue
        const bx = bPoint.across - p.across,
          by = bPoint.down - p.down
        const cx = cPoint.across - p.across,
          cy = cPoint.down - p.down
        const det = bx * cy - cx * by
        if (det === 0) continue
        const s = ((x - p.across) * cy - (y - p.down) * cx) / det
        const t = ((y - p.down) * bx - (x - p.across) * by) / det
        if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9) continue
        const at = {
          x: (width * (i + (corner === a ? s : 1 - t))) / columns,
          y: (height * (j + (corner === a ? t : 1 - s))) / rows,
        }
        if (result !== undefined && Math.hypot(result.x - at.x, result.y - at.y) > 1e-6) return undefined
        result = at
      }
    }
  }
  return result
}

// The extrema of a rectangle mapped by a triangle are at the corners of
// their intersection. Include crossings of the diagonal with all four edges.
export const mapped = (sheet: Sheet, box: Bounds): Bounds | undefined => {
  const { width, height } = sheet
  const { columns, rows } = "points" in sheet ? sheet : { columns: 1, rows: 1 }
  if (width <= 0 || height <= 0) return undefined
  const x0 = Math.max(0, (box.left / width) * columns),
    y0 = Math.max(0, (box.top / height) * rows)
  const x1 = Math.min(columns, (box.right / width) * columns),
    y1 = Math.min(rows, (box.bottom / height) * rows)
  if (x0 > x1 || y0 > y1) return undefined
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  const add = (x: number, y: number) => {
    const at = { u: x / columns, v: y / rows }
    const p = "projection" in sheet ? project(sheet.projection, at) : interpolate(sheet, at)
    left = Math.min(left, p.across * width)
    top = Math.min(top, p.down * height)
    right = Math.max(right, p.across * width)
    bottom = Math.max(bottom, p.down * height)
  }
  if ("projection" in sheet) {
    add(x0, y0)
    add(x0, y1)
    add(x1, y0)
    add(x1, y1)
    return { left, top, right, bottom }
  }
  for (let j = Math.min(rows - 1, Math.floor(y0)); j <= Math.min(rows - 1, y1); j++) {
    for (let i = Math.min(columns - 1, Math.floor(x0)); i <= Math.min(columns - 1, x1); i++) {
      const l = Math.max(i, x0),
        r = Math.min(i + 1, x1),
        t = Math.max(j, y0),
        b = Math.min(j + 1, y1)
      const k = i + j + 1
      add(l, t)
      add(l, b)
      add(r, t)
      add(r, b)
      if (k - l > t && k - l < b) add(l, k - l)
      if (k - r > t && k - r < b) add(r, k - r)
      if (k - t > l && k - t < r) add(k - t, t)
      if (k - b > l && k - b < r) add(k - b, b)
    }
  }
  return { left, top, right, bottom }
}
