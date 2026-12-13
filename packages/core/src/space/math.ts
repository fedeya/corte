import type { Camera, Instance, Placement } from "../space.ts"
import * as Color from "../scene/color.ts"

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

/**
 * Whether a tangent can lay a normal map: a finite direction with a part along the surface, square
 * to the normal (the part the shader keeps), and a side of 1 or -1.
 */
export const laysBy = (tangent: readonly [number, number, number, number], normal: Vec): boolean => {
  const along = Math.hypot(tangent[0], tangent[1], tangent[2])
  const across = dot([tangent[0], tangent[1], tangent[2]], normal) / (Math.hypot(...normal) || 1)
  const flat = Math.sqrt(Math.max(0, along * along - across * across))
  return Number.isFinite(along) && flat > 1e-6 * along && Math.abs(tangent[3]) === 1
}
export const unit = (a: Vec): Vec => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

/** An sRGB-encoded share, 0 to 1, as linear light. */
export const decoded = Color.toLinear

/**
 * A color as linear light, three numbers from 0 to 1, as Space lights it and the renderer encodes
 * back as sRGB: `#rrggbb`, or anything else the IR reads, such as `hsl(…)`, each sRGB.
 */
export const linear = (color: string): Vec => {
  const [r, g, b] = Color.channels(color)
  return [decoded(r), decoded(g), decoded(b)]
}

/** A copy's color multiplier in linear light and its share of the surface or lamp. */
export interface Modulation {
  readonly tint: Vec
  readonly opacity: number
}
export const unchanged: Modulation = { tint: [1, 1, 1], opacity: 1 }

export const tinted = (color: Vec, tint: Vec): Vec => [color[0] * tint[0], color[1] * tint[1], color[2] * tint[2]]

// Space.Instance normalizes CSS to #RRGGBB or #RRGGBBAA.
export const coverage = (copy: typeof Instance.Type) =>
  (copy.opacity ?? 1) * (copy.tint?.length === 9 ? Number.parseInt(copy.tint.slice(7), 16) / 255 : 1)

type GroupPlacement = Placement & { readonly placements?: ReadonlyArray<typeof Instance.Type> }

export const visibleCopies = (group: GroupPlacement) =>
  group.placements?.reduce((total, row) => total + (coverage(row) > 0 ? 1 : 0), 0) ?? 1

/** Multiplicity of each template that needs preparing, before drawing any of its copies. */
export const visibleVariants = (rows: ReadonlyArray<Instance<string>>) => {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (coverage(row) > 0) counts.set(row.variant, (counts.get(row.variant) ?? 0) + 1)
  }
  return counts
}

const modulate = (parent: Modulation, copy: typeof Instance.Type): Modulation => {
  if (copy.tint === undefined && copy.opacity === undefined) return parent
  return {
    tint: copy.tint === undefined ? parent.tint : tinted(parent.tint, linear(copy.tint)),
    opacity: parent.opacity * coverage(copy),
  }
}

/** Resolve a lamp back to the RGB representation in the frame's world. */
export const lampColor = (color: string, tint: Vec) =>
  tint === unchanged.tint
    ? color
    : "#" +
      tinted(linear(color), tint)
        .map((channel) =>
          Math.round(255 * Color.fromLinear(channel))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")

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

export const near = 1e-3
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

interface Placed {
  readonly position?: Vec
  readonly rotation?: Vec
  readonly scale?: number | Vec
  readonly target?: Vec
  readonly up?: Vec
}

export const affine = ({ position, rotation, scale }: Placed): Affine => {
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
  return [
    cz * cy * sx,
    (cz * sny * snx - snz * cx) * sy,
    (cz * sny * cx + snz * snx) * sz,
    position?.[0] ?? 0,
    snz * cy * sx,
    (snz * sny * snx + cz * cx) * sy,
    (snz * sny * cx - cz * snx) * sz,
    position?.[1] ?? 0,
    -sny * sx,
    cy * snx * sy,
    cy * cx * sz,
    position?.[2] ?? 0,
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

/**
 * Where `placed` is in the world, inside a group placed at `parent`. With a `target`, a point of
 * the world, it's moved to its `position` in the group, then faced at the target with its top
 * toward `up`, a direction in the world, whatever the group turns. It keeps the group's size along
 * each of its axes, and its mirroring, as if the group had turned to face the target with it; its
 * own `rotation` and `scale` come first, in its own axes.
 */
export const placeIn = (parent: Affine, placed: Placed): Affine => {
  if (placed.target === undefined) {
    if (placed.position === undefined && placed.rotation === undefined && placed.scale === undefined) return parent
    return compose(parent, affine(placed))
  }
  const p = (index: number) => parent[index] ?? 0
  const [x, y, z] = placed.position ?? [0, 0, 0]
  const at: Vec = [
    p(0) * x + p(1) * y + p(2) * z + p(3),
    p(4) * x + p(5) * y + p(6) * z + p(7),
    p(8) * x + p(9) * y + p(10) * z + p(11),
  ]
  // The group's size along each of its axes: the length of each column, the first made negative
  // where the group mirrors.
  const volume =
    p(0) * (p(5) * p(10) - p(6) * p(9)) - p(1) * (p(4) * p(10) - p(6) * p(8)) + p(2) * (p(4) * p(9) - p(5) * p(8))
  const sizes = [0, 1, 2].map(
    (column) => Math.hypot(p(column), p(column + 4), p(column + 8)) * (column === 0 && volume < 0 ? -1 : 1),
  )
  const [right, top, front] = facing(subtract(placed.target, at), placed.up ?? [0, 1, 0])
  const faced: Affine = [0, 1, 2].flatMap((row) => [
    (right[row] ?? 0) * (sizes[0] ?? 1),
    (top[row] ?? 0) * (sizes[1] ?? 1),
    (front[row] ?? 0) * (sizes[2] ?? 1),
    at[row] ?? 0,
  ])
  // Its own turn and size, without its move, which `at` already holds.
  const own = affine(placed).map((value, index) => (index % 4 === 3 ? 0 : value))
  return compose(faced, own)
}

/** The same order for a whole subtree, including its local lights: parent, group, copy, child. */
export const visitGroup = (
  group: GroupPlacement,
  parent: Affine,
  paint: Modulation,
  visit: (matrix: Affine, paint: Modulation, variant?: string) => void,
) => {
  const base = placeIn(parent, group)
  if (group.placements === undefined) return visit(base, paint)
  for (const copy of group.placements) {
    const next = modulate(paint, copy)
    if (next.opacity > 0) visit(placeIn(base, copy), next, copy.variant)
  }
}

export const eachLamp = (groups: ReadonlyArray<GroupPlacement>, draw: (matrix: Affine, paint: Modulation) => void) => {
  const visit = (index: number, matrix: Affine, paint: Modulation): void => {
    const group = groups[index]
    if (group === undefined) return draw(matrix, paint)
    visitGroup(group, matrix, paint, (next, modulation) => visit(index + 1, next, modulation))
  }
  visit(0, identity, unchanged)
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
