import { type Vec, cross, dot, subtract, unit } from "@corte/runtime/Vector"
import { toLinear } from "@corte/runtime/Color"
import type { Camera } from "@corte/core/Space"
import { channels } from "@corte/core/internal/space-engine"

// The math Space shares between building meshes, placing things and projecting points: vectors,
// colors, placements as 3 by 4 matrices, and the camera's view.

/**
 * A color as linear light, three numbers from 0 to 1, as Space lights it and the renderer encodes
 * back as sRGB: `#rrggbb`, or anything else the IR reads, such as `hsl(…)`, each sRGB.
 */
export const linear = (color: string): Vec => {
  const [r, g, b] = channels(color)
  return [toLinear(r), toLinear(g), toLinear(b)]
}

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

export const viewOf = (camera: Camera, aspect: number): View => {
  const fit = Math.min(1, aspect / (camera.projection.aspect ?? aspect))
  const eye = camera.position
  const forward = unit(subtract(camera.target ?? [0, 0, 0], eye))
  const wanted = camera.up ?? [0, 1, 0]
  // Looking straight along `up` leaves no right: take another up.
  const across = cross(forward, wanted)
  const right = unit(Math.hypot(...across) < 1e-9 ? cross(forward, [0, 0, -1]) : across)
  const up = cross(right, forward)
  return camera.projection.kind === "orthographic"
    ? { eye, right, up, forward, perspective: false, scale: fit / camera.projection.height }
    : {
        eye,
        right,
        up,
        forward,
        perspective: true,
        scale: (fit * 0.5) / Math.tan((camera.projection.fov * Math.PI) / 180 / 2),
      }
}

// Placements: a 3 by 4 matrix, row by row, that scales, turns around x, then y, then z, and moves.

export type Affine = ReadonlyArray<number>

export const identity: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

interface Slide {
  readonly axis: Vec
  readonly travel: number
  readonly min: number
  readonly max: number
}

interface Hinge {
  readonly axis: Vec
  readonly angle: number
  readonly min: number
  readonly max: number
}

interface Placed {
  readonly position?: Vec
  readonly anchor?: Vec
  readonly slide?: Slide
  readonly hinge?: Hinge
  readonly rotation?: Vec
  readonly scale?: number | Vec
  readonly target?: Vec
  readonly up?: Vec
}

/** How far a slide has run: its travel, held at the stop it passed. */
export const travelOf = ({ travel, min, max }: Slide): number => Math.min(Math.max(travel, min), max)

/** How far a hinge has turned, in degrees: its angle, held at the stop it passed. */
export const angleOf = ({ angle, min, max }: Hinge): number => Math.min(Math.max(angle, min), max)

/**
 * A hinge's turn as a 3 by 3 matrix, row by row: round its axis, counterclockwise seen from the
 * axis's positive end, by the right hand.
 */
export const hingeTurn = (hinge: Hinge): ReadonlyArray<number> => {
  const [x, y, z] = unit(hinge.axis)
  const radians = (angleOf(hinge) * Math.PI) / 180
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  const t = 1 - c
  return [
    c + x * x * t,
    x * y * t - z * s,
    x * z * t + y * s,
    y * x * t + z * s,
    c + y * y * t,
    y * z * t - x * s,
    z * x * t - y * s,
    z * y * t + x * s,
    c + z * z * t,
  ]
}

/** Where its anchor goes in its group: its `position`, run along its slide. */
export const jointAt = ({
  position,
  slide,
}: {
  readonly position?: ReadonlyArray<number> | undefined
  readonly slide?: Slide | undefined
}): Vec => {
  const [x = 0, y = 0, z = 0] = position ?? []
  if (slide === undefined) return [x, y, z]
  const [ax, ay, az] = slide.axis
  const run = travelOf(slide) / Math.hypot(ax, ay, az)
  return [x + ax * run, y + ay * run, z + az * run]
}

export const affine = (placed: Placed): Affine => {
  const { rotation, scale, anchor } = placed
  const position = placed.slide === undefined ? placed.position : jointAt(placed)
  const sx = typeof scale === "number" ? scale : (scale?.[0] ?? 1)
  const sy = typeof scale === "number" ? scale : (scale?.[1] ?? 1)
  const sz = typeof scale === "number" ? scale : (scale?.[2] ?? 1)
  const rx = ((rotation?.[0] ?? 0) * Math.PI) / 180
  const ry = ((rotation?.[1] ?? 0) * Math.PI) / 180
  const rz = ((rotation?.[2] ?? 0) * Math.PI) / 180
  const cx = Math.cos(rx)
  const snx = Math.sin(rx)
  const cy = Math.cos(ry)
  const sny = Math.sin(ry)
  const cz = Math.cos(rz)
  const snz = Math.sin(rz)
  // Rz · Ry · Rx, row by row, each column times its scale.
  const turned = [
    cz * cy * sx,
    (cz * sny * snx - snz * cx) * sy,
    (cz * sny * cx + snz * snx) * sz,
    snz * cy * sx,
    (snz * sny * snx + cz * cx) * sy,
    (snz * sny * cx - cz * snx) * sz,
    -sny * sx,
    cy * snx * sy,
    cy * cx * sz,
  ]
  // A hinge turns it, as it sits, round a line through its anchor.
  const hinge = placed.hinge === undefined ? undefined : hingeTurn(placed.hinge)
  const linear =
    hinge === undefined
      ? turned
      : [0, 1, 2].flatMap((row) =>
          [0, 1, 2].map((column) =>
            [0, 1, 2].reduce((sum, k) => sum + (hinge[row * 3 + k] ?? 0) * (turned[k * 3 + column] ?? 0), 0),
          ),
        )
  const m = (index: number) => linear[index] ?? 0
  const [px = 0, py = 0, pz = 0] = anchor ?? []
  // The anchor, turned and sized, lands on the position: the origin goes back by as much.
  const at = (row: number, moved: number) =>
    anchor === undefined ? moved : moved - (m(row * 3) * px + m(row * 3 + 1) * py + m(row * 3 + 2) * pz)
  return [
    m(0),
    m(1),
    m(2),
    at(0, position?.[0] ?? 0),
    m(3),
    m(4),
    m(5),
    at(1, position?.[1] ?? 0),
    m(6),
    m(7),
    m(8),
    at(2, position?.[2] ?? 0),
  ]
}

// Turns read back: the degrees `affine` turns by, from where a turn carries the three axes.

/** A turn as where it carries +x, +y and +z: its matrix's columns, each one long, square to each other. */
export type Basis = readonly [Vec, Vec, Vec]

/** An angle in (-180, 180]. */
const wrap = (degrees: number) => 180 - ((((180 - degrees) % 360) + 360) % 360)

/**
 * The degrees round x, then y, then z whose turn Rz · Ry · Rx carries the axes as `basis` says.
 * The turn round z is read first, then y, then x from what z and y leave, so each angle agrees
 * with the others even where y is a quarter turn and x and z turn round the same line. Of the two
 * triples every turn has, it gives the one with the least turning: [0, 180, 0] rather than
 * [180, 0, 180], as a person would write it.
 */
export const turnsOf = ([x, y, z]: Basis): Vec => {
  const across = Math.hypot(x[0], x[1])
  const aroundZ = across < 1e-12 ? 0 : Math.atan2(x[1], x[0])
  const aroundY = Math.atan2(-x[2], across)
  const [cosine, sine] = [Math.cos(aroundZ), Math.sin(aroundZ)]
  const aroundX = Math.atan2(sine * z[0] - cosine * z[1], cosine * y[1] - sine * y[0])
  const toDegrees = 180 / Math.PI
  const near: Vec = [aroundX * toDegrees, aroundY * toDegrees, aroundZ * toDegrees]
  const far: Vec = [wrap(near[0] + 180), wrap(180 - near[1]), wrap(near[2] + 180)]
  const turning = (turns: Vec) => Math.abs(turns[0]) + Math.abs(turns[1]) + Math.abs(turns[2])
  const [a, b, c] = turning(far) < turning(near) ? far : near
  // `+ 0` makes -0 a plain 0.
  return [a + 0, b + 0, c + 0]
}

/**
 * The least turn that carries `from`, one of the axes, onto the direction `to`, one long: round
 * the line square to both. Opposite them, it's half a turn round `pivot`, another axis.
 */
export const swing = (from: Vec, to: Vec, pivot: Vec): Basis => {
  const normal = cross(from, to)
  const sine = Math.hypot(normal[0], normal[1], normal[2])
  const cosine = dot(from, to)
  const [axis, s, c]: readonly [Vec, number, number] =
    sine > 1e-12 ? [unit(normal), sine, cosine] : cosine > 0 ? [from, 0, 1] : [pivot, 0, -1]
  // Rodrigues: v cos + (axis × v) sin + axis (axis · v)(1 − cos).
  const turn = (v: Vec): Vec => {
    const [side, along] = [cross(axis, v), dot(axis, v) * (1 - c)]
    return [
      v[0] * c + side[0] * s + axis[0] * along,
      v[1] * c + side[1] * s + axis[1] * along,
      v[2] * c + side[2] * s + axis[2] * along,
    ]
  }
  return [turn([1, 0, 0]), turn([0, 1, 0]), turn([0, 0, 1])]
}

/**
 * The turn that faces +z along `forward` with +y as near `up` as it goes. Where `up` lies along
 * `forward` it can't say which way the top goes, so it turns the least it can from facing +z:
 * facing up, its top goes to -z, as a thing on its back; facing down, to +z, as a thing on its
 * face. No `forward` at all leaves it unturned.
 */
export const facing = (forward: Vec, up: Vec): Basis => {
  const z = unit(forward)
  if (z[0] === 0 && z[1] === 0 && z[2] === 0) {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]
  }
  const left = cross(unit(up), z)
  if (Math.hypot(left[0], left[1], left[2]) < 1e-12) return swing([0, 0, 1], z, [0, 1, 0])
  const x = unit(left)
  return [x, cross(z, x), z]
}

export const axisScales = (matrix: Affine): Vec => {
  const p = (index: number) => matrix[index] ?? 0
  // The group's size along each of its axes: the length of each column, the first made negative
  // where the group mirrors.
  const volume =
    p(0) * (p(5) * p(10) - p(6) * p(9)) - p(1) * (p(4) * p(10) - p(6) * p(8)) + p(2) * (p(4) * p(9) - p(5) * p(8))
  return [
    Math.hypot(p(0), p(4), p(8)) * (volume < 0 ? -1 : 1),
    Math.hypot(p(1), p(5), p(9)),
    Math.hypot(p(2), p(6), p(10)),
  ]
}

/**
 * Where `placed` is in the world, inside a group placed at `parent`. With a `target`, a point of
 * the world, its anchor is moved to its `position` in the group, run along its slide, then faced at the target with its top
 * toward `up`, a direction in the world, whatever the group turns. It keeps the group's size along
 * each of its axes, and its mirroring, as if the group had turned to face the target with it; its
 * own `rotation` and `scale` come first, in its own axes.
 */
export const placeIn = (parent: Affine, placed: Placed): Affine => {
  if (placed.target === undefined) {
    if (
      placed.position === undefined &&
      placed.rotation === undefined &&
      placed.scale === undefined &&
      placed.anchor === undefined &&
      placed.slide === undefined &&
      placed.hinge === undefined
    ) {
      return parent
    }
    return compose(parent, affine(placed))
  }
  const p = (index: number) => parent[index] ?? 0
  const [x, y, z] = jointAt(placed)
  const at: Vec = [
    p(0) * x + p(1) * y + p(2) * z + p(3),
    p(4) * x + p(5) * y + p(6) * z + p(7),
    p(8) * x + p(9) * y + p(10) * z + p(11),
  ]
  const sizes = axisScales(parent)
  const [right, top, front] = facing(subtract(placed.target, at), placed.up ?? [0, 1, 0])
  const faced: Affine = [0, 1, 2].flatMap((row) => [
    (right[row] ?? 0) * (sizes[0] ?? 1),
    (top[row] ?? 0) * (sizes[1] ?? 1),
    (front[row] ?? 0) * (sizes[2] ?? 1),
    at[row] ?? 0,
  ])
  // Its own turn and size round its anchor, without its move, which `at` already holds.
  const { rotation, scale, anchor, hinge } = placed
  const own = affine({
    ...(rotation && { rotation }),
    ...(scale !== undefined && { scale }),
    ...(anchor && { anchor }),
    ...(hinge && { hinge }),
  })
  return compose(faced, own)
}

/** Transform a direction, omitting the translation. */
export const direction = (matrix: Affine, [x, y, z]: Vec): Vec => {
  const m = (index: number) => matrix[index] ?? 0
  return [m(0) * x + m(1) * y + m(2) * z, m(4) * x + m(5) * y + m(6) * z, m(8) * x + m(9) * y + m(10) * z]
}

export const point = (matrix: Affine, [x, y, z]: Vec): Vec => {
  const m = (index: number) => matrix[index] ?? 0
  return [
    m(0) * x + m(1) * y + m(2) * z + m(3),
    m(4) * x + m(5) * y + m(6) * z + m(7),
    m(8) * x + m(9) * y + m(10) * z + m(11),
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
