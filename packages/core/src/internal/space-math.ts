import type { Camera } from "../space.ts"
import * as Color from "./color.ts"

// The math Space shares between building meshes, placing things and projecting points: vectors,
// colors, placements as 3 by 4 matrices, and the camera's view.

export type Vec = readonly [number, number, number]

export const subtract = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const unit = (a: Vec): Vec => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

/** A color as three numbers from 0 to 1: `#rrggbb`, or anything else the IR reads, such as `hsl(…)`. */
export const channels = (color: string): Vec => Color.channels(color)

// The camera's view: where it is, which way is right, up and forward, and how it projects.

export interface View {
  readonly eye: Vec
  readonly right: Vec
  readonly up: Vec
  readonly forward: Vec
  readonly perspective: boolean
  /** Pixels a world unit (orthographic), or the focal length in pixels (perspective), per pixel of height. */
  readonly scale: number
}

export const viewOf = (camera: Camera): View => {
  const eye = camera.position
  const forward = unit(subtract(camera.target ?? [0, 0, 0], eye))
  const wanted = camera.up ?? [0, 1, 0]
  // Looking straight along `up` leaves no right: take another up.
  const across = cross(forward, wanted)
  const right = unit(Math.hypot(...across) < 1e-9 ? cross(forward, [0, 0, -1]) : across)
  const up = cross(right, forward)
  return camera.projection.kind === "orthographic"
    ? { eye, right, up, forward, perspective: false, scale: 1 / camera.projection.height }
    : { eye, right, up, forward, perspective: true, scale: 0.5 / Math.tan((camera.projection.fov * Math.PI) / 180 / 2) }
}

// Placements: a 3 by 4 matrix, row by row, that scales, turns around x, then y, then z, and moves.

export type Affine = ReadonlyArray<number>

export const identity: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

interface Placed {
  readonly position?: Vec
  readonly rotation?: Vec
  readonly scale?: number | Vec
}

export const affine = ({ position, rotation, scale }: Placed): Affine => {
  const [sx, sy, sz] = typeof scale === "number" ? [scale, scale, scale] : (scale ?? [1, 1, 1])
  const [rx, ry, rz] =
    rotation === undefined
      ? [0, 0, 0]
      : [rotation[0], rotation[1], rotation[2]].map((degrees) => (degrees * Math.PI) / 180)
  const [cx, snx] = [Math.cos(rx ?? 0), Math.sin(rx ?? 0)]
  const [cy, sny] = [Math.cos(ry ?? 0), Math.sin(ry ?? 0)]
  const [cz, snz] = [Math.cos(rz ?? 0), Math.sin(rz ?? 0)]
  const [px, py, pz] = position ?? [0, 0, 0]
  // Rz · Ry · Rx, row by row, each column times its scale.
  return [
    cz * cy * sx,
    (cz * sny * snx - snz * cx) * sy,
    (cz * sny * cx + snz * snx) * sz,
    px,
    snz * cy * sx,
    (snz * sny * snx + cz * cx) * sy,
    (snz * sny * cx - cz * snx) * sz,
    py,
    -sny * sx,
    cy * snx * sy,
    cy * cx * sz,
    pz,
  ]
}

/** `a` after `b`: a point placed by `b`, then by `a`. */
export const compose = (a: Affine, b: Affine): Affine => {
  const out: Array<number> = []
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      let sum = column === 3 ? (a[row * 4 + 3] ?? 0) : 0
      for (let k = 0; k < 3; k++) sum += (a[row * 4 + k] ?? 0) * (b[k * 4 + column] ?? 0)
      out.push(sum)
    }
  }
  return out
}

/**
 * How a placement turns normals: the cofactors of its matrix, which keep them square to a
 * squashed surface, and whether it mirrors, which turns triangles the other way round.
 */
export const normalsOf = (matrix: Affine) => {
  const m = (index: number) => matrix[index] ?? 0
  const [a, b, c, d, e, f, g, h, i] = [m(0), m(1), m(2), m(4), m(5), m(6), m(8), m(9), m(10)]
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  const sign = determinant < 0 ? -1 : 1
  return {
    normal: [
      e * i - f * h,
      -(d * i - f * g),
      d * h - e * g,
      -(b * i - c * h),
      a * i - c * g,
      -(a * h - b * g),
      b * f - c * e,
      -(a * f - c * d),
      a * e - b * d,
    ].map((value) => value * sign),
    mirrored: determinant < 0,
  }
}
