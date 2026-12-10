import type * as Scene from "../scene.ts"

/**
 * One reusable step in a path built from coordinates or `Video.ref` points.
 *
 * @category layout
 */
export type PathCommand = Scene.PathCommands[number]

type Command<Tag extends PathCommand[0]> = Extract<PathCommand, readonly [Tag, ...ReadonlyArray<unknown>]>
type Point = Scene.PathCommands[0][1]

interface EllipticalArc {
  readonly to: Point
  readonly radiusX: number
  readonly radiusY: number
  /** Rotation of the ellipse's axes, in degrees. Defaults to zero. */
  readonly rotationDegrees?: number
  readonly size: "small" | "large"
  readonly direction: "clockwise" | "counterclockwise"
}

/**
 * Builds commands to pass to `h.path.commands` or to append to an open path. A complete path
 * starts with `MoveTo`; a fragment continues from the current point until another `MoveTo`.
 * Points are in the parent group's pixels or references to another drawing's laid-out box.
 *
 * @category layout
 */
export const PathCommand = {
  /** Starts a new contour at `to`. */
  MoveTo: (to: Point): Command<"M"> => ["M", to],
  /** Draws a straight segment to `to`. */
  LineTo: (to: Point): Command<"L"> => ["L", to],
  /** Draws a quadratic Bézier curve with one control point. */
  QuadraticTo: ({ control, to }: { readonly control: Point; readonly to: Point }): Command<"Q"> => ["Q", control, to],
  /** Draws a cubic Bézier curve with one control point at each end. */
  CubicTo: ({
    control1,
    control2,
    to,
  }: {
    readonly control1: Point
    readonly control2: Point
    readonly to: Point
  }): Command<"C"> => ["C", control1, control2, to],
  /** Draws an SVG elliptical arc to `to`, with radii in the parent group's pixels. */
  EllipticalArcTo: ({ to, radiusX, radiusY, rotationDegrees = 0, size, direction }: EllipticalArc): Command<"A"> => [
    "A",
    radiusX,
    radiusY,
    rotationDegrees,
    size === "large" ? 1 : 0,
    direction === "clockwise" ? 1 : 0,
    to,
  ],
  /** Closes the current contour and returns its current point to the start. */
  ClosePath: (): Command<"Z"> => ["Z"],
} as const
