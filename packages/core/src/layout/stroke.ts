import type * as Drawn from "./drawn.ts"

/**
 * How far a stroke can reach past its path: half its width, out to a miter's tip at its limit (SVG's
 * default is 4), or a square cap's corner.
 */
export const strokeReach = (stroke: Drawn.Stroke | undefined) => {
  if (stroke === undefined) return 0
  const mitered = stroke.join === undefined || stroke.join === "miter"
  return (stroke.width / 2) * Math.max(Math.SQRT2, mitered ? (stroke.miterLimit ?? 4) : 1)
}
