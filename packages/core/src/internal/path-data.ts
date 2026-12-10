import { svgPathBbox } from "svg-path-bbox"
import svgpath from "svgpath"

// SVG path data, read and mapped by svgpath, Fontello's library for moving and scaling paths, and
// measured by svg-path-bbox, which finds each curve's and arc's own extremes on svgpath's reading.

/** svgpath's reading of path data, when it's path data that draws: none for anything else. */
export const read = (data: string): ReturnType<typeof svgpath> | undefined => {
  if (data.trim() === "") return undefined
  const path = svgpath(data)
  if (path.err !== "") return undefined
  // svgpath reads `1e999` as Infinity, which no renderer can place.
  for (const segment of path.segments) {
    for (const value of segment) if (typeof value === "number" && !Number.isFinite(value)) return undefined
  }
  return path
}

/**
 * Whether `data` is SVG path data a renderer draws: beginning with a move, its commands complete,
 * implicit ones and adjacent arc flags included, and every number finite.
 */
export const isPathData = (data: string): boolean => read(data) !== undefined

/**
 * Path data mapped by a scale and a move along each axis, `x` to `scaleX * x + moveX`, written in
 * absolute commands: how a path drawn in its own box is put where layout placed it, and stretched
 * from its viewBox to its box without stretching its stroke. An arc stays an arc, its ellipse
 * stretched with it, turned or not, and runs the other way round when one axis is mirrored.
 */
export const mapped = (
  data: string,
  {
    scaleX,
    scaleY,
    moveX,
    moveY,
  }: { readonly scaleX: number; readonly scaleY: number; readonly moveX: number; readonly moveY: number },
): string => {
  if (scaleX === 1 && scaleY === 1 && moveX === 0 && moveY === 0) return data
  return svgpath(data).scale(scaleX, scaleY).translate(moveX, moveY).abs().toString()
}

/**
 * The box a path's outline covers: where each line, curve and arc reaches, not where its control
 * points are, so it fits a curve tight. None for data that isn't a path.
 */
export const extent = (
  d: string,
): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | undefined => {
  const path = read(d)
  if (path === undefined) return undefined
  const [left, top, right, bottom] = svgPathBbox(path)
  return { left, top, right, bottom }
}
