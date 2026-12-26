import type { Mesh, Vec3, Wall } from "@corte/core/Space"
import { Plane, Resolution } from "@corte/shapes/Grid"
import { centroid, enclosure, loftProblem, loftSections, loftTolerance, subdivisions } from "@corte/shapes/Solids"
import {
  carry,
  type ClosedCurve,
  type Curve,
  type OpenCurve,
  type Rings,
  ringsOf,
  turn,
  twist,
} from "@corte/shapes/Spline"
import earcut from "earcut"
import * as Cause from "effect/Cause"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { thicken as thickenMesh } from "./internal/thicken.ts"

export { curve, curveLength } from "./curve.ts"

const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const times = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

/** Builds a mesh face by face; each face's triangles are turned to face along its `outward` normal. */
const builder = () => {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const uvs: Array<number> = []
  const triangles: Array<number> = []
  const vertex = (point: Vec3, normal: Vec3, uv: readonly [number, number] = [0, 0]) => {
    positions.push(...point)
    normals.push(...normal)
    uvs.push(...uv)
    return positions.length / 3 - 1
  }
  const point = (index: number): Vec3 => [
    positions[index * 3] ?? 0,
    positions[index * 3 + 1] ?? 0,
    positions[index * 3 + 2] ?? 0,
  ]
  const triangle = (a: number, b: number, c: number, outward?: Vec3) => {
    if (outward === undefined) return void triangles.push(a, b, c)
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    if (dot(facing, outward) < 0) triangles.push(a, c, b)
    else triangles.push(a, b, c)
  }
  const build = () => ({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    triangles: Uint32Array.from(triangles),
  })
  return { vertex, point, triangle, build, positions, normals, triangles }
}
type Builder = ReturnType<typeof builder>

// A box's faces: each one's outward normal, and which ways are right and up seen from outside,
// which its texture is laid by.
const boxFaces: ReadonlyArray<readonly [Vec3, Vec3, Vec3]> = [
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, -1],
    [-1, 0, 0],
    [0, 1, 0],
  ],
]

/**
 * A box, `width` across x, `height` up y and `depth` along z. Its edges are sharp, or rounded to
 * `radius` in `segments` steps, smooth all round: toys, bricks, soft-cornered characters. Each
 * face shows a whole texture, upright seen from outside.
 *
 * @also cube, bevel
 * @category meshes
 */
export const box = ({
  width = 1,
  height = 1,
  depth = 1,
  radius = 0,
  segments = subdivisions.bevel,
}: {
  readonly width?: number
  readonly height?: number
  readonly depth?: number
  readonly radius?: number
  readonly segments?: number
} = {}): Mesh => {
  const mesh = builder()
  const half: Vec3 = [width / 2, height / 2, depth / 2]
  const round = Math.max(0, Math.min(radius, ...half))
  const steps = Math.max(1, Math.round(segments))
  const inner: Vec3 = [half[0] - round, half[1] - round, half[2] - round]
  const extent = (axis: Vec3) => Math.abs(axis[0]) * half[0] + Math.abs(axis[1]) * half[1] + Math.abs(axis[2]) * half[2]
  const reach = (axis: Vec3) =>
    Math.abs(axis[0]) * inner[0] + Math.abs(axis[1]) * inner[1] + Math.abs(axis[2]) * inner[2]
  // Where a face's rows and columns fall: its edges, and the start of each rounded edge, with
  // steps between that turn the rounding by even angles once pushed out to it.
  const marks = (axis: Vec3) => {
    const flat = reach(axis)
    if (round === 0) return [-extent(axis), extent(axis)]
    const bends = Array.from(
      { length: steps },
      (_, step) => flat + round * Math.tan((((step + 1) / steps) * Math.PI) / 4),
    )
    const all = [...bends.map((bend) => -bend).reverse(), -flat, flat, ...bends]
    return all.filter((mark, index) => index === 0 || mark - (all[index - 1] ?? 0) > 1e-9)
  }
  for (const [normal, right, up] of boxFaces) {
    const [across, upward] = [marks(right), marks(up)]
    const [wide, tall] = [extent(right), extent(up)]
    const distance = extent(normal)
    const grid = upward.map((v) =>
      across.map((u) => {
        const flat: Vec3 = [
          normal[0] * distance + right[0] * u + up[0] * v,
          normal[1] * distance + right[1] * u + up[1] * v,
          normal[2] * distance + right[2] * u + up[2] * v,
        ]
        const uv = [(u + wide) / (2 * wide), (tall - v) / (2 * tall)] as const
        if (round === 0) return mesh.vertex(flat, normal, uv)
        // Pushed out from the box inside to the rounding's distance, the way it bulges there.
        const core: Vec3 = [
          Math.max(-inner[0], Math.min(inner[0], flat[0])),
          Math.max(-inner[1], Math.min(inner[1], flat[1])),
          Math.max(-inner[2], Math.min(inner[2], flat[2])),
        ]
        const bulge = normalize(subtract(flat, core))
        return mesh.vertex(
          [core[0] + bulge[0] * round, core[1] + bulge[1] * round, core[2] + bulge[2] * round],
          bulge,
          uv,
        )
      }),
    )
    for (let row = 0; row + 1 < grid.length; row++) {
      for (let column = 0; column + 1 < across.length; column++) {
        const [a = 0, b = 0, c = 0, d = 0] = [
          grid[row]?.[column],
          grid[row]?.[column + 1],
          grid[row + 1]?.[column + 1],
          grid[row + 1]?.[column],
        ]
        mesh.triangle(a, b, c, normal)
        mesh.triangle(a, c, d, normal)
      }
    }
  }
  return mesh.build()
}

/**
 * A flat rectangle, `width` across x and `height` up y, facing +z and drawn on both sides: a
 * card, a poster, a sprite stood up in the world, a floor laid down. Its texture shows once, or
 * `repeat` times across and down, tiled. Pass a grid resolution for a flexible sheet.
 * Each cell has the same two triangles as Deform.grid. The default is one cell.
 *
 * @also quad
 * @category meshes
 */
export const plane = ({
  width = 1,
  height = 1,
  repeat = [1, 1],
  resolution = Resolution.make({ columns: 1, rows: 1 }),
}: {
  readonly width?: number
  readonly height?: number
  readonly repeat?: readonly [number, number]
  readonly resolution?: Resolution
} = {}): Plane & Mesh => {
  const mesh = builder()
  const [x, y] = [width / 2, height / 2]
  const [across, down] = repeat
  const normal: Vec3 = [0, 0, 1]
  const { columns, rows } = resolution
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const u = i / columns,
        v = j / rows
      const d = mesh.vertex([width * u - x, y - height * v, 0], normal, [across * u, down * v])
      if (i > 0 && j > 0) {
        const a = d - columns - 2,
          b = a + 1,
          c = d - 1
        mesh.triangle(a, c, b)
        mesh.triangle(d, b, c)
      }
    }
  }
  return new Plane(mesh.build(), resolution)
}

/**
 * A solid of revolution: `profile` is its outline as `[radius, height]` points from bottom to top,
 * turned around the y axis in `segments` steps, smooth all round. Start and end at radius 0 to
 * close it; repeat a point to keep a sharp edge there, as the rim of a cup has. Chess pieces,
 * vases, bottles, columns. A texture wraps round it once, its top at the top.
 *
 * @also revolve
 * @category meshes
 */
export const lathe = ({
  profile,
  segments = subdivisions.round,
}: {
  readonly profile: ReadonlyArray<readonly [number, number]>
  readonly segments?: number
}): Mesh => {
  const mesh = builder()
  // One more step than the turn takes: the seam's two copies hold either edge of the texture.
  const rings = profile.map(([radius, height], index) =>
    Array.from({ length: segments + 1 }, (_, step) => {
      const angle = (step / segments) * Math.PI * 2
      return mesh.vertex(
        [radius * Math.cos(angle), height, radius * Math.sin(angle)],
        [0, 0, 0],
        [step / segments, 1 - index / Math.max(1, profile.length - 1)],
      )
    }),
  )
  // Normals: the sum of the faces around each vertex, so the surface shades smooth.
  const normals = mesh.normals
  const face = (a: number, b: number, c: number) => {
    mesh.triangle(a, b, c)
    const facing = cross(subtract(mesh.point(b), mesh.point(a)), subtract(mesh.point(c), mesh.point(a)))
    for (const index of [a, b, c]) {
      for (let axis = 0; axis < 3; axis++) {
        normals[index * 3 + axis] = (normals[index * 3 + axis] ?? 0) + (facing[axis] ?? 0)
      }
    }
  }
  for (let ring = 0; ring + 1 < rings.length; ring++) {
    const lower = rings[ring] ?? []
    const upper = rings[ring + 1] ?? []
    for (let step = 0; step < segments; step++) {
      const [a = 0, b = 0, c = 0, d = 0] = [lower[step], lower[step + 1], upper[step], upper[step + 1]]
      face(a, c, b)
      face(b, c, d)
    }
  }
  // The seam's copies share their faces' sum, so it doesn't show.
  for (const ring of rings) {
    const [first = 0, last = 0] = [ring[0], ring[segments]]
    for (let axis = 0; axis < 3; axis++) {
      const sum = (normals[first * 3 + axis] ?? 0) + (normals[last * 3 + axis] ?? 0)
      normals[first * 3 + axis] = sum
      normals[last * 3 + axis] = sum
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const [x = 0, y = 0, z = 0] = normalize([normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0])
    normals[index] = x
    normals[index + 1] = y
    normals[index + 2] = z
  }
  return mesh.build()
}

/**
 * A sphere of `radius`, centered on its origin.
 *
 * @also ball
 * @category meshes
 */
export const sphere = ({
  radius = 0.5,
  segments = subdivisions.round,
  rings = subdivisions.rings,
}: { readonly radius?: number; readonly segments?: number; readonly rings?: number } = {}): Mesh =>
  lathe({
    segments,
    profile: Array.from({ length: rings + 1 }, (_, ring) => {
      const angle = (ring / rings) * Math.PI
      // Both poles on the axis exactly: sin(π) isn't 0 in floating point, and the top would
      // keep a pinhole a ray straight down it slips through.
      return [ring === rings ? 0 : radius * Math.sin(angle), -radius * Math.cos(angle)] as const
    }),
  })

/**
 * A cylinder of `radius` and `height`, centered on its origin, with sharp rims.
 *
 * @category meshes
 */
export const cylinder = ({
  radius = 0.5,
  height = 1,
  segments = subdivisions.round,
}: { readonly radius?: number; readonly height?: number; readonly segments?: number } = {}): Mesh =>
  lathe({
    segments,
    profile: [
      [0, -height / 2],
      [radius, -height / 2],
      [radius, -height / 2],
      [radius, height / 2],
      [radius, height / 2],
      [0, height / 2],
    ],
  })

/**
 * The triangles of a polygon, by earcut, as indices of its points. Which way round each goes is
 * the builder's to settle, by the face's outward normal.
 */
const triangulate = (
  shape: ReadonlyArray<readonly [number, number]>,
): ReadonlyArray<readonly [number, number, number]> => {
  const corners = earcut(shape.flat())
  return Array.from(
    { length: corners.length / 3 },
    (_, triangle) =>
      [corners[triangle * 3] ?? 0, corners[triangle * 3 + 1] ?? 0, corners[triangle * 3 + 2] ?? 0] as const,
  )
}

/**
 * A flat shape made solid: `shape` is a simple polygon in the x-y plane, as `[x, y]` points,
 * pushed `depth` along z and centered there. Arrows, logos, a slab cut to any outline. A texture
 * covers its front and back once, and runs round its sides.
 *
 * @also prism
 * @category meshes
 */
export const extrude = ({
  shape,
  depth = 0.2,
}: {
  readonly shape: ReadonlyArray<readonly [number, number]>
  readonly depth?: number
}): Mesh => {
  // Counterclockwise, whichever way it was drawn.
  const signed = shape.reduce((sum, [x, y], index) => {
    const [nx, ny] = shape[(index + 1) % shape.length] ?? [0, 0]
    return sum + x * ny - nx * y
  }, 0)
  const outline = signed < 0 ? [...shape].reverse() : shape
  const mesh = builder()
  const half = depth / 2
  const [left, right] = [Math.min(...outline.map(([x]) => x)), Math.max(...outline.map(([x]) => x))]
  const [bottom, top] = [Math.min(...outline.map(([, y]) => y)), Math.max(...outline.map(([, y]) => y))]
  const capUv = (x: number, y: number) =>
    [(x - left) / Math.max(1e-9, right - left), (top - y) / Math.max(1e-9, top - bottom)] as const
  for (const [z, normal] of [
    [half, [0, 0, 1]],
    [-half, [0, 0, -1]],
  ] as const) {
    const indices = outline.map(([x, y]) => mesh.vertex([x, y, z], normal, capUv(x, y)))
    for (const [a, b, c] of triangulate(outline)) {
      mesh.triangle(indices[a] ?? 0, indices[b] ?? 0, indices[c] ?? 0, normal)
    }
  }
  const lengths = outline.map(([x, y], index) => {
    const [nx, ny] = outline[(index + 1) % outline.length] ?? [0, 0]
    return Math.hypot(nx - x, ny - y)
  })
  const perimeter = Math.max(
    1e-9,
    lengths.reduce((sum, length) => sum + length, 0),
  )
  let along = 0
  outline.forEach(([x, y], index) => {
    const [nx, ny] = outline[(index + 1) % outline.length] ?? [0, 0]
    const normal = normalize([ny - y, -(nx - x), 0])
    const [from, to] = [along / perimeter, (along + (lengths[index] ?? 0)) / perimeter]
    along += lengths[index] ?? 0
    const a = mesh.vertex([x, y, half], normal, [from, 0])
    const b = mesh.vertex([nx, ny, half], normal, [to, 0])
    const c = mesh.vertex([nx, ny, -half], normal, [to, 1])
    const d = mesh.vertex([x, y, -half], normal, [from, 1])
    mesh.triangle(a, b, c, normal)
    mesh.triangle(a, c, d, normal)
  })
  return mesh.build()
}

// Meshes swept along a path: a shape carried through points in 3D, turned from each point to the
// next by parallel transport, the least turn that keeps it square to the path, so it neither
// twists nor flips where the path bends.

/**
 * How a swept mesh's path ends. `closed` joins its last point to its first, a loop with no ends:
 * a ring, a track that comes round. Otherwise each end is capped flat, unless `caps` is false and
 * it's left open to see into; an end made 0 wide comes to a point instead.
 *
 * @category models
 */
export type Ends =
  | { readonly closed: true; readonly caps?: never }
  | { readonly closed?: false; readonly caps?: boolean }

/**
 * Where a swept mesh goes: through `points`, straight from one to the next, its ends as `Ends`
 * say and its top toward `up` at the start; or along a `curve`, which says all three: a closed
 * curve comes round, and an open one is capped unless `caps` is false. A curve that may be either,
 * as one decoded from data is, takes no `caps`.
 */
type Route =
  | ({ readonly points: ReadonlyArray<Vec3>; readonly up?: Vec3; readonly curve?: never } & Ends)
  | {
      readonly curve: ClosedCurve
      readonly caps?: never
      readonly points?: never
      readonly up?: never
      readonly closed?: never
    }
  | {
      readonly curve: OpenCurve
      readonly caps?: boolean
      readonly points?: never
      readonly up?: never
      readonly closed?: never
    }
  | {
      readonly curve: Curve
      readonly caps?: never
      readonly points?: never
      readonly up?: never
      readonly closed?: never
    }

/** What `sweepAlong` follows: points to carry a frame through, or a curve's rings, framed already. */
type Followed =
  | { readonly points: ReadonlyArray<Vec3>; readonly up: Vec3 | undefined; readonly ends: Ends }
  | { readonly rings: Rings; readonly caps: boolean }

const followed = (route: Route): Followed => {
  if (route.curve !== undefined) return { rings: ringsOf(route.curve), caps: route.caps ?? true }
  const { points, up, curve: _, ...ends } = route
  return { points, up, ends }
}

/** A width along a path: one for all of it, or one for each fraction of its length, 0 to 1. */
const widthsOf =
  (width: number | ((along: number) => number)) =>
  (along: number): number =>
    typeof width === "number" ? width : width(along)

/**
 * `profile` with each corner that turns more than 30° repeated, so it stays sharp; a corner already
 * repeated stays as it is.
 */
const creased = (profile: ReadonlyArray<readonly [number, number]>) => {
  const sides = profile.length
  const same = (a: readonly [number, number], b: readonly [number, number]) => a[0] === b[0] && a[1] === b[1]
  const at = (index: number) => profile[((index % sides) + sides) % sides] ?? [0, 0]
  // The nearest point that isn't `index`'s own, looking one way round.
  const apart = (index: number, step: 1 | -1) => {
    for (let offset = 1; offset < sides; offset++) {
      const other = at(index + step * offset)
      if (!same(other, at(index))) return other
    }
    return at(index)
  }
  return profile.flatMap((point, index) => {
    if (same(at(index - 1), point) || same(at(index + 1), point)) return [point]
    const [before, after] = [apart(index, -1), apart(index, 1)]
    const into = [point[0] - before[0], point[1] - before[1]] as const
    const out = [after[0] - point[0], after[1] - point[1]] as const
    const cosine = (into[0] * out[0] + into[1] * out[1]) / (Math.hypot(...into) * Math.hypot(...out))
    return cosine < Math.cos(Math.PI / 6) ? [point, point] : [point]
  })
}

const still: Vec3 = [0, 0, 0]
const ahead: Vec3 = [0, 0, 1]

/** A unit direction square to the unit `direction`: the world's up made square to it, or +z. */
const squareTo = (direction: Vec3): Vec3 => {
  const [square = ahead] = ([[0, 1, 0], ahead] as const).flatMap((hint) => {
    const rest = subtract(hint, times(direction, dot(hint, direction)))
    return Math.hypot(...rest) > 1e-6 ? [rest] : []
  })
  return normalize(square)
}

/**
 * Rings of as many points each joined into a surface, point i of each ring to point i of the
 * next, and the last ring to the first when `closed`. Each ring runs clockwise seen with the next
 * coming toward you, so the surface faces out. Every ring gets a copy of its first vertex at its
 * end, the seam where the texture's edges meet, and a closed surface a copy of its first ring at
 * its end. `uv` says each vertex's texture coordinate, by ring and side, seam copies included.
 * Returns the vertices, ring by ring.
 */
const bridge = (
  mesh: Builder,
  rings: ReadonlyArray<ReadonlyArray<Vec3>>,
  options: {
    readonly closed: boolean
    readonly uv: (ring: number, side: number) => readonly [number, number]
    /** Which way a vertex faces where no quad of any size touches it. */
    readonly facing: (ring: number, side: number) => Vec3
  },
): ReadonlyArray<ReadonlyArray<number>> => {
  const count = rings.length
  const sides = rings[0]?.length ?? 0
  const total = options.closed ? count + 1 : count
  const grid = Array.from({ length: total }, (_, ring) =>
    Array.from({ length: sides + 1 }, (_, side) =>
      mesh.vertex(rings[ring % count]?.[side % sides] ?? still, still, options.uv(ring, side)),
    ),
  )
  // Each quad adds the cross of its diagonals to its four corners, so a vertex weighs the quads
  // round it alike and a straight tube's normals point straight out. A quad of no size, where a
  // point or a ring repeats, adds nothing and draws nothing: that's a sharp edge.
  const normals = mesh.normals
  const normalAt = (index: number): Vec3 => [
    normals[index * 3] ?? 0,
    normals[index * 3 + 1] ?? 0,
    normals[index * 3 + 2] ?? 0,
  ]
  const setNormal = (index: number, normal: Vec3) => {
    normals[index * 3] = normal[0]
    normals[index * 3 + 1] = normal[1]
    normals[index * 3 + 2] = normal[2]
  }
  // Run once a quad: arithmetic on the coordinates themselves, with nothing allocated.
  const at = mesh.positions
  const coordinate = (index: number, axis: number) => at[index * 3 + axis] ?? 0
  const face = (a: number, b: number, c: number) => {
    const abx = coordinate(b, 0) - coordinate(a, 0)
    const aby = coordinate(b, 1) - coordinate(a, 1)
    const abz = coordinate(b, 2) - coordinate(a, 2)
    const acx = coordinate(c, 0) - coordinate(a, 0)
    const acy = coordinate(c, 1) - coordinate(a, 1)
    const acz = coordinate(c, 2) - coordinate(a, 2)
    const area = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx)
    if (area > 1e-9 * Math.hypot(abx, aby, abz) * Math.hypot(acx, acy, acz)) mesh.triangle(a, b, c)
  }
  const add = (corner: number, x: number, y: number, z: number) => {
    normals[corner * 3] = (normals[corner * 3] ?? 0) + x
    normals[corner * 3 + 1] = (normals[corner * 3 + 1] ?? 0) + y
    normals[corner * 3 + 2] = (normals[corner * 3 + 2] ?? 0) + z
  }
  for (let ring = 0; ring + 1 < total; ring++) {
    const lower = grid[ring] ?? []
    const upper = grid[ring + 1] ?? []
    for (let side = 0; side < sides; side++) {
      const a = lower[side] ?? 0
      const b = lower[side + 1] ?? 0
      const c = upper[side + 1] ?? 0
      const d = upper[side] ?? 0
      const ux = coordinate(d, 0) - coordinate(b, 0)
      const uy = coordinate(d, 1) - coordinate(b, 1)
      const uz = coordinate(d, 2) - coordinate(b, 2)
      const vx = coordinate(c, 0) - coordinate(a, 0)
      const vy = coordinate(c, 1) - coordinate(a, 1)
      const vz = coordinate(c, 2) - coordinate(a, 2)
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      add(a, nx, ny, nz)
      add(b, nx, ny, nz)
      add(c, nx, ny, nz)
      add(d, nx, ny, nz)
      face(a, d, c)
      face(a, c, b)
    }
  }
  // Copies on a seam share their sums, so it doesn't show.
  const share = (one: number, other: number) => {
    const sum = plus(normalAt(one), normalAt(other))
    setNormal(one, sum)
    setNormal(other, sum)
  }
  for (const ring of grid) share(ring[0] ?? 0, ring[sides] ?? 0)
  if (options.closed) for (let side = 0; side <= sides; side++) share(grid[0]?.[side] ?? 0, grid[count]?.[side] ?? 0)
  grid.forEach((vertices, ring) =>
    vertices.forEach((vertex, side) => {
      const normal = normalize(normalAt(vertex))
      setNormal(vertex, dot(normal, normal) > 0.5 ? normal : normalize(options.facing(ring, side)))
    }),
  )
  return grid
}

/**
 * A flat cap over the vertices `corners` of a ring, cut into the triangles `pieces` of them,
 * facing `outward`, with each corner's texture coordinate `uv`.
 */
const cap = (
  mesh: Builder,
  ring: ReadonlyArray<number>,
  corners: ReadonlyArray<number>,
  pieces: ReadonlyArray<readonly [number, number, number]>,
  outward: Vec3,
  uv: (side: number) => readonly [number, number],
) => {
  const vertices = corners.map((side) => mesh.vertex(mesh.point(ring[side] ?? 0), outward, uv(side)))
  for (const [a, b, c] of pieces) mesh.triangle(vertices[a] ?? 0, vertices[b] ?? 0, vertices[c] ?? 0, outward)
}

/** The tops of a frame carried through `path`'s points, undone round a loop so its ends meet. */
const carriedUps = (
  path: ReadonlyArray<Vec3>,
  tangentAt: (index: number) => Vec3,
  up: Vec3 | undefined,
  closed: boolean,
  along: ReadonlyArray<number>,
  total: number,
): ReadonlyArray<Vec3> => {
  const count = path.length
  const spans = closed ? count : count - 1
  const pointAt = (index: number): Vec3 => path[index % count] ?? still
  const start = tangentAt(0)
  const hints: ReadonlyArray<Vec3> = [...(up === undefined ? [] : [normalize(up)]), [0, 1, 0], ahead]
  const square = hints
    .map((hint) => subtract(hint, times(start, dot(hint, start))))
    .find((hint) => Math.hypot(...hint) > 1e-6)
  const carried: Array<Vec3> = [normalize(square ?? [0, 1, 0])]
  for (let index = 0; index < spans; index++) {
    const step = subtract(pointAt(index + 1), pointAt(index))
    carried.push(carry(carried[index] ?? start, step, tangentAt(index), tangentAt(index + 1)))
  }
  // Round a loop the frame comes back turned by however much the path twists; that turn is undone
  // a little at a time along the way, so the ends meet.
  const [home = start, back = home] = [carried[0], carried[count]]
  const turned = closed ? twist(home, back, start) : 0
  return carried.map((up, index) => turn(up, tangentAt(index), (-turned * (along[index] ?? 0)) / total))
}

/**
 * `profile` swept along `points` or a curve's rings, sized by `widths`. The profile runs clockwise
 * seen with the path coming toward you, x to its right and y up: the way a texture's u runs round
 * it seen from outside, so the texture shows the right way round, with v along the path from its
 * start.
 */
const sweepAlong = (
  profile: ReadonlyArray<readonly [number, number]>,
  options: {
    readonly route: Followed
    readonly widths: (along: number) => number
    readonly repeat: readonly [number, number]
  },
): Mesh => {
  const mesh = builder()
  const route = options.route
  const rings = "rings" in route ? route.rings : undefined
  const path: Array<Vec3> = []
  let [closed, capped] = [false, true]
  if ("rings" in route) {
    path.push(...route.rings.points)
    closed = route.rings.closed
    capped = !closed && route.caps
  } else {
    const loop = route.ends.closed === true
    // The path, less any point that repeats the one before; a loop's last point needn't repeat
    // its first.
    const apart = (a: Vec3, b: Vec3) => Math.hypot(...subtract(a, b)) > 1e-9
    for (const point of route.points) {
      const previous = path.at(-1)
      if (previous === undefined || apart(point, previous)) path.push(point)
    }
    const [first, last] = [path[0], path.at(-1)]
    if (loop && path.length > 1 && first !== undefined && last !== undefined && !apart(first, last)) {
      path.pop()
    }
    // A loop of two points has no way round: it's a straight piece, capped.
    closed = loop && path.length > 2
    capped = loop ? !closed : (route.ends.caps ?? true)
  }
  const count = path.length
  const sides = profile.length
  if (count < 2 || sides < 3) return mesh.build()
  const pointAt = (index: number): Vec3 => path[index % count] ?? still

  // Where the path goes from each point to the next, and how far it has come at each point.
  const spans = closed ? count : count - 1
  const directions = Array.from({ length: spans }, (_, index) =>
    normalize(subtract(pointAt(index + 1), pointAt(index))),
  )
  // Along a curve, by the curve's own length.
  const along = rings === undefined ? [0] : [...rings.along]
  for (let index = 0; rings === undefined && index < spans; index++) {
    along.push((along[index] ?? 0) + Math.hypot(...subtract(pointAt(index + 1), pointAt(index))))
  }
  const total = rings?.length ?? along[spans] ?? 1
  // Each point's width, from how far along the path it is.
  const widthAt = (index: number) => Math.max(0, options.widths((along[index % count] ?? 0) / total))
  const widths = path.map((_, index) => widthAt(index))

  // At each point the way on, halfway between the way in and the way out. Where the path bends
  // the ring there is stretched across the bend, as a miter is, so the tube keeps its width round
  // a corner: up to twice, a turn of 120°. Where it turns straight back, the way on is square to
  // it, as it is a hair short of that, so the ring folds the tube back rather than turning it
  // inside out.
  const joints = path.map((_, index) => {
    const before = closed || index > 0 ? directions[(index + spans - 1) % spans] : undefined
    const after = closed || index < count - 1 ? directions[index % spans] : undefined
    const into = before ?? after ?? ahead
    const out = after ?? into
    const sum = plus(into, out)
    const given = rings?.tangents[index]
    const tangent = given ?? (Math.hypot(...sum) > 1e-6 ? normalize(sum) : squareTo(into))
    return { tangent, bend: normalize(subtract(out, into)), stretch: 1 / Math.max(0.5, dot(tangent, out)) }
  })
  const tangentAt = (index: number): Vec3 => joints[index % count]?.tangent ?? ahead

  // The frame's top at the start: `up`, or +y, or +z where the path starts along it, made square
  // to the path; then carried point to point by two reflections (Wang, Jüttler, Zheng and Liu's
  // rotation-minimizing frames), which turn it no more than the path turns. A curve's rings come
  // with their tops, carried the same way along the curve itself.
  const start = tangentAt(0)
  const ups = rings?.ups ?? carriedUps(path, tangentAt, "points" in route ? route.up : undefined, closed, along, total)

  // Each ring's frame: its top, its right, square to the top and the way on, and its joint.
  const frameAt = (ring: number) => {
    const up = ups[ring % count] ?? start
    return { up, right: cross(up, tangentAt(ring)), joint: joints[ring % count] }
  }

  // u round the profile by its length, v along the path by its length.
  const lengths = profile.map(([x, y], index) => {
    const [nx = x, ny = y] = profile[(index + 1) % sides] ?? []
    return Math.hypot(nx - x, ny - y)
  })
  const perimeter = lengths.reduce((sum, length) => sum + length, 0) || 1
  const round = [0]
  for (let index = 0; index < sides; index++) round.push((round[index] ?? 0) + (lengths[index] ?? 0))
  const [across, down] = options.repeat

  // The profile placed at each point, across the bend as a miter is.
  const placed = Array.from({ length: count }, (_, ring) => {
    const { up, right, joint } = frameAt(ring)
    const [bend, stretch] = [joint?.bend ?? still, joint?.stretch ?? 1]
    const width = widths[ring] ?? 0
    return profile.map(([x, y]) => {
      const offset = plus(times(right, x), times(up, y))
      const mitered = plus(offset, times(bend, (stretch - 1) * dot(offset, bend)))
      return plus(pointAt(ring), times(mitered, width))
    })
  })
  // A vertex no quad of any size touches, as where the path is 0 wide twice running, faces the
  // way its profile does there.
  const facing = profile.map(([x, y], index) => {
    const [px = x, py = y] = profile[(index + sides - 1) % sides] ?? []
    const [nx = x, ny = y] = profile[(index + 1) % sides] ?? []
    const length = Math.hypot(nx - px, ny - py)
    return length > 0 ? ([(py - ny) / length, (nx - px) / length] as const) : ([0, 1] as const)
  })
  const grid = bridge(mesh, placed, {
    closed,
    uv: (ring, side) => [((round[side] ?? 0) / perimeter) * across, ((along[ring] ?? 0) / total) * down],
    facing: (ring, side) => {
      const { up, right } = frameAt(ring)
      const [x = 0, y = 1] = facing[side % sides] ?? []
      return plus(times(right, x), times(up, y))
    },
  })

  // Caps: the profile at each end, less its repeats, filled flat and facing on along the path,
  // each showing the texture once, upright and the right way round seen from outside.
  const corners = profile.flatMap(([x, y], index) => {
    const [px, py] = profile[(index + sides - 1) % sides] ?? []
    return px === x && py === y ? [] : [index]
  })
  const outline = corners
  // Only an end that's capped and has some width: a loop, an open end or a point needs none.
  const caps = [
    { ring: 0, outward: times(start, -1), mirrored: true },
    { ring: count - 1, outward: tangentAt(count - 1), mirrored: false },
  ].filter(({ ring }) => capped && corners.length >= 3 && (widths[ring] ?? 0) > 0)
  const pieces = caps.length > 0 ? triangulate(outline.map((side) => profile[side] ?? [0, 0])) : []
  const [left, right, bottom, top] = profile.reduce(
    ([l, r, b, t], [x, y]) => [Math.min(l, x), Math.max(r, x), Math.min(b, y), Math.max(t, y)] as const,
    [Infinity, -Infinity, Infinity, -Infinity] as const,
  )
  const [wide, tall] = [right - left || 1, top - bottom || 1]
  for (const { ring, outward, mirrored } of caps) {
    cap(mesh, grid[ring] ?? [], outline, pieces, outward, (side) => {
      const [x = 0, y = 0] = profile[side] ?? []
      return [mirrored ? (right - x) / wide : (x - left) / wide, (top - y) / tall]
    })
  }
  // An open end shows the inside, so both sides of its walls are drawn.
  return { ...mesh.build(), ...(!closed && !capped ? { doubleSided: true } : {}) }
}

/** The polygon `shape`, clockwise as `sweepAlong` takes it, from the same first point. */
const clockwise = (shape: ReadonlyArray<readonly [number, number]>) => {
  const signed = shape.reduce((sum, [x, y], index) => {
    const [nx = x, ny = y] = shape[(index + 1) % shape.length] ?? []
    return sum + x * ny - nx * y
  }, 0)
  return signed > 0 ? [...shape.slice(0, 1), ...shape.slice(1).reverse()] : shape
}

/**
 * A tube through `points`: a circle of `radius` swept along them in `segments` steps round,
 * smooth all along. It sits where its points are, not centered on its origin. It's carried from
 * point to point by parallel transport, so it neither twists nor flips where the path bends, and
 * keeps its width round a corner of up to 120°; sharper, it narrows, and turned straight back it
 * folds. `radius` is one for all of it, or a function of how far along it is, 0 at its first
 * point to 1 at its last by length, so a taper holds however many points the path has. `up` is
 * where its top faces at the start, +y by default. Cables, rope, rails, a party horn, a long
 * neck; `closed`, a ring or a loop of track. A texture wraps round it once, its middle along the
 * top and its seam beneath, and runs its length once from its top at the start, or `repeat`
 * times round and along: stripes on a scarf, ties under a rail. A smooth curve takes many points:
 * three make an elbow.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // Three turns of a spring, 60 points a turn.
 * export const spring = Space.tube({
 *   points: Array.from({ length: 181 }, (_, i) => {
 *     const angle = (i / 60) * Math.PI * 2
 *     return [Math.cos(angle), i / 120, Math.sin(angle)] as const
 *   }),
 *   radius: 0.05,
 * })
 *
 * // A party horn: wide at its mouth, to a point at its end.
 * export const horn = Space.tube({
 *   points: Array.from({ length: 41 }, (_, i) => [i / 20, Math.sin(i / 8) * 0.3, 0] as const),
 *   radius: (along) => 0.3 * (1 - along),
 * })
 * ```
 *
 * @also pipe, hose
 * @category meshes
 */
export const tube = ({
  radius = 0.1,
  segments = subdivisions.round,
  repeat = [1, 1],
  ...route
}: {
  /** One radius for all of it, or one for how far along it is, 0 to 1 by length: 0.1 by default. */
  readonly radius?: number | ((along: number) => number)
  /** How many steps round: 32 by default. */
  readonly segments?: number
  /** How many times its texture shows round it and along it. */
  readonly repeat?: readonly [number, number]
} & Route): Mesh => {
  const sides = Math.max(3, Math.round(segments))
  // Clockwise from the bottom, so the texture's middle runs along the top.
  const circle = Array.from({ length: sides }, (_, side) => {
    const angle = -Math.PI / 2 - (side / sides) * Math.PI * 2
    return [Math.cos(angle), Math.sin(angle)] as const
  })
  return sweepAlong(circle, { route: followed(route), widths: widthsOf(radius), repeat })
}

/**
 * A shape swept along `points`, as a tube sweeps a circle: `shape` is a simple polygon of `[x, y]`
 * points, x to the right of the path and y up, seen with the path coming toward you, made
 * `scale` times its size, or a function of how far along it is, 0 to 1 by length. A corner of the
 * shape that turns more than 30° stays sharp, as `extrude`'s do, and gentler ones shade smooth, so
 * an I-section has crisp edges and a many-sided round shape stays round; repeat a point to make
 * any corner sharp. Rails with an I-section, a beam, a moulding, a ribbon of candy. Carried and
 * capped as a tube is; a texture runs round it from its first point.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A rail with an I-section along a gentle curve.
 * export const rail = Space.sweep({
 *   points: Array.from({ length: 41 }, (_, i) => [i / 4, 0, Math.sin(i / 10)] as const),
 *   shape: [[-0.1, -0.1], [0.1, -0.1], [0.1, -0.07], [0.02, -0.07], [0.02, 0.07], [0.1, 0.07], [0.1, 0.1], [-0.1, 0.1], [-0.1, 0.07], [-0.02, 0.07], [-0.02, -0.07], [-0.1, -0.07]],
 * })
 * ```
 *
 * @category meshes
 */
export const sweep = ({
  shape,
  scale = 1,
  repeat = [1, 1],
  ...route
}: {
  readonly shape: ReadonlyArray<readonly [number, number]>
  /** One scale for all of it, or one for how far along it is, 0 to 1 by length: 1 by default. */
  readonly scale?: number | ((along: number) => number)
  /** How many times its texture shows round it and along it. */
  readonly repeat?: readonly [number, number]
} & Route): Mesh => sweepAlong(creased(clockwise(shape)), { route: followed(route), widths: widthsOf(scale), repeat })

/**
 * A surface through changing cross sections: `sections` are loops of 3D points, from one end to the
 * other, and point i of each joins point i of the next, so each can change its size, its
 * proportions and its outline. A car's body from its tail to its nose, a forearm into a palm, a
 * bottle from a square base to a round neck, a boat's hull, a leaf's stem. The sections sit
 * where their points are, in any direction and at any tilt; give them as many as the outline
 * needs, and more where the silhouette curves: from one to the next the surface runs straight.
 *
 * Every section has the same number of points, in the same order round: start each at the same
 * place round, or the surface twists between them, as a hyperboloid is drawn on purpose. Which
 * way they run round doesn't matter, as long as all run the same way: the surface faces out.
 * Repeat a point in every section to keep the edge through it sharp, as a box's corner is; where
 * the outline is round the repeat shows no more than its facets do. Unlike `sweep`, a loft keeps no
 * corner sharp by itself: its sections can change from frame to frame, and an edge that came and
 * went as an outline turned past an angle would flicker. Repeat a section for a sharp edge all round, as
 * a lid's rim has. The first or the last section may close to a point, a fingertip or the tip of
 * a nose cone; one between can't.
 *
 * Each end is capped flat, unless `caps` is false and it's left open to see into; `closed` joins
 * the last section to the first, a ring of changing sections with no ends. A texture runs round
 * each section once from its first point, by its length, and along the surface once from the
 * first section, or `repeat` times round and along; a cap shows the texture once, upright seen
 * from outside. Sections that don't fit raise `Cause.IllegalArgumentError`, saying what to
 * change.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A bottle: square at its base, rounding into a round neck. Each section repeats the points
 * // at the square's corners, so the base keeps sharp edges.
 * const round = 48 // a multiple of 8, so a point lands on each corner
 * const section = (height: number, width: number, squareness: number) =>
 *   Array.from({ length: round }, (_, i) => {
 *     const angle = (i / round) * Math.PI * 2
 *     const [x, z] = [Math.cos(angle), Math.sin(angle)]
 *     // Out to the square along the same ray, then partway back to the circle.
 *     const square = 1 / Math.max(Math.abs(x), Math.abs(z))
 *     const reach = width * (1 + (square - 1) * squareness)
 *     return [x * reach, height, z * reach] as const
 *   }).flatMap((point, i) => (i % (round / 4) === round / 8 ? [point, point] : [point]))
 * export const bottle = Space.loft({
 *   sections: [
 *     section(0, 0.4, 1),
 *     section(0.9, 0.4, 1),
 *     section(1.15, 0.33, 0.5),
 *     section(1.35, 0.16, 0),
 *     section(1.7, 0.13, 0),
 *   ],
 * })
 * ```
 *
 * @also bridge edge loops
 * @category meshes
 */
export const loft = ({
  sections,
  repeat = [1, 1],
  ...ends
}: {
  /** Loops of points, one end to the other; point i of each joins point i of the next. */
  readonly sections: ReadonlyArray<ReadonlyArray<Vec3>>
  /** How many times its texture shows round it and along it: once each way by default. */
  readonly repeat?: readonly [number, number]
} & Ends): Mesh => {
  const closed = ends.closed === true
  const problem = loftProblem(sections, closed)
  if (problem !== undefined) throw new Cause.IllegalArgumentError(`Space.loft: ${problem}`)
  const given = loftSections(sections, closed)
  const capped = !closed && (ends.caps ?? true)
  const count = given.length
  const sides = given[0]?.length ?? 0
  const middles = given.map(centroid)
  const tiny = loftTolerance(given)
  // The way on at each section, from the one before it to the one after.
  const ways = middles.map((middle, index) => {
    const before = closed || index > 0 ? middles[(index + count - 1) % count] : middle
    const after = closed || index < count - 1 ? middles[(index + 1) % count] : middle
    return subtract(after ?? middle, before ?? middle)
  })
  // The bridge takes rings clockwise seen with the way on toward you; sections that run the other
  // way are turned round, each keeping its first point.
  const turning = given.reduce((sum, ring, index) => sum + dot(enclosure(ring), ways[index] ?? still), 0)
  const rings = turning > 0 ? given.map((ring) => [...ring.slice(0, 1), ...ring.slice(1).reverse()]) : given
  const areas = rings.map(enclosure)

  // u round each section by its length, from its first point; a section that is a point takes
  // its neighbour's, so the texture doesn't swirl into it.
  const fractions = rings.map((ring) => {
    const round = [0]
    for (let side = 0; side < sides; side++) {
      const [from = still, to = from] = [ring[side], ring[(side + 1) % sides]]
      round.push((round[side] ?? 0) + Math.hypot(...subtract(to, from)))
    }
    const perimeter = round[sides] ?? 0
    return perimeter > tiny ? round.map((length) => length / perimeter) : undefined
  })
  const sized = fractions.flatMap((fraction, index) => (fraction === undefined ? [] : [index]))
  const rounds = fractions.map((fraction, ring) => {
    if (fraction !== undefined) return fraction
    const nearest = sized.reduce((best, index) => (Math.abs(index - ring) < Math.abs(best - ring) ? index : best))
    return fractions[nearest] ?? []
  })
  // v along by how far the sections' points go from one to the next, on average.
  const spans = closed ? count : count - 1
  const along = [0]
  for (let span = 0; span < spans; span++) {
    const [from = [], to = []] = [rings[span], rings[(span + 1) % count]]
    const step = from.reduce((sum, point, side) => sum + Math.hypot(...subtract(to[side] ?? point, point)), 0) / sides
    along.push((along[span] ?? 0) + step)
  }
  const length = along[spans] || 1
  const [across, down] = repeat

  const mesh = builder()
  const grid = bridge(mesh, rings, {
    closed,
    uv: (ring, side) => [(rounds[ring % count]?.[side] ?? 0) * across, ((along[ring] ?? 0) / length) * down],
    // Where no quad of any size touches a vertex: out from its section, square to the way on.
    facing: (ring, side) => {
      const at = rings[ring % count] ?? []
      const way = ways[ring % count] ?? still
      const edge = subtract(at[(side + 1) % sides] ?? still, at[(side + sides - 1) % sides] ?? still)
      const out = cross(way, edge)
      return Math.hypot(...out) > 0 ? out : Math.hypot(...way) > 0 ? way : [0, 1, 0]
    },
  })

  // Caps: an end that encloses something, filled flat, facing out along its plane, the texture
  // laid on it upright seen from outside.
  const lids = capped
    ? [
        { ring: 0, outward: normalize(areas[0] ?? still) },
        { ring: count - 1, outward: normalize(times(areas[count - 1] ?? still, -1)) },
      ].filter(({ ring }) => Math.hypot(...(areas[ring] ?? still)) > tiny * tiny)
    : []
  for (const { ring, outward } of lids) {
    const points = rings[ring] ?? []
    // Its outline less its repeats, a last point that repeats the first included.
    const same = (one: number, other: number) =>
      Math.hypot(...subtract(points[one] ?? still, points[other] ?? still)) <= tiny
    const corners = points.flatMap((_, side) =>
      (side > 0 && same(side, side - 1)) || (side === sides - 1 && same(side, 0)) ? [] : [side],
    )
    const middle = middles[ring] ?? still
    const up = squareTo(outward)
    const right = cross(up, outward)
    const flat = points.map((point) => {
      const offset = subtract(point, middle)
      return [dot(offset, right), dot(offset, up)] as const
    })
    const [left, rightmost, bottom, top] = corners.reduce(
      ([l, r, b, t], side) => {
        const [x = 0, y = 0] = flat[side] ?? []
        return [Math.min(l, x), Math.max(r, x), Math.min(b, y), Math.max(t, y)] as const
      },
      [Infinity, -Infinity, Infinity, -Infinity] as const,
    )
    const [wide, tall] = [rightmost - left || 1, top - bottom || 1]
    const pieces = triangulate(corners.map((side) => flat[side] ?? [0, 0]))
    cap(mesh, grid[ring] ?? [], corners, pieces, outward, (side) => {
      const [x = 0, y = 0] = flat[side] ?? []
      return [(x - left) / wide, (top - y) / tall]
    })
  }
  // An open end shows the inside, so both sides of its walls are drawn.
  return { ...mesh.build(), ...(!closed && !capped ? { doubleSided: true } : {}) }
}

/**
 * A surface can't take the wall asked of it. `at` gives the location in the mesh's coordinates,
 * `message` says what to change and `reason` identifies the problem.
 *
 * - `"curve"` or `"opening"` means the surface or its open edge curves too tightly for the wall.
 *   In both cases `fits` gives the greatest thickness that fits there.
 * - `"gap"` means parts of the wall overlap. The original surface may also cross itself
 *   (`"crossing"`) or fold back on itself (`"fold"`).
 * - `"edge"` means more than two triangles share an edge or parts meet only at a point.
 *   With `"facing"`, two triangles across an edge face opposite ways.
 * - `"moves"` means the model moves through a skeleton, morph targets or animation clips.
 * - `"mesh"` means the triangles or surfaces don't fit the mesh's vertices.
 * - `"thickness"` means the thickness must be positive and finite, and the wall must remain
 *   solid when its positions are stored in Float32.
 *
 * @category errors
 */
export class ThickenError extends Schema.TaggedError<ThickenError>()("ThickenError", {
  reason: Schema.Literals([
    "thickness",
    "moves",
    "mesh",
    "edge",
    "facing",
    "fold",
    "curve",
    "opening",
    "crossing",
    "gap",
  ]),
  message: Schema.String,
  at: Schema.optionalKey(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
  fits: Schema.optionalKey(Schema.Finite),
}) {}

/**
 * A surface given a wall: a housing, a shell, a hull, a cup's body, a leaf, made as an open surface
 * and made solid. Its own triangles stay its face, a copy behind them faces the other way, and a
 * rim joins the two along every open edge, so the result is closed: what's cut through it or seen
 * edge on shows its wall. `side` says where the wall goes from the surface: `"back"`, behind the
 * way it faces, so a housing modeled as its outside keeps its outside dimensions; `"front"`, in
 * front of it, so the surface is the wall's inside; or `"center"`, half each way. Every mesh Space
 * makes faces out.
 *
 * The wall is `thickness` thick in the mesh's own units, so a thing's `scale` or a model's `size`
 * scales it too. It's measured square to the surface: each point moves to where it's that far from
 * the plane of every triangle round it, so on a flat or a smooth curve the wall is exactly that
 * thick, and across a crease, as Blender's Solidify keeps it with even thickness, as thick on either
 * side. Where more triangles meet at a point than one point can be that far from, as on a curve cut
 * into coarse triangles, it comes as near as they let it, by least squares: within 1% on a housing
 * of a dozen sections. Corners within a millionth of the mesh's size of each other are one point of
 * the surface, so a texture's seam or a sharp edge's copies don't open a crack, and a triangle whose
 * corners meet in fewer than three points, as a lathe's do at its axis, is left out.
 *
 * Each triangle keeps what its surface is made of, its texture coordinates, colors, alphas and
 * tangents; the back takes the face's texture coordinates, and the rim's run along each open edge
 * from 0 to 1 by length and across it from the face (0) to the back (1). Name the back or the rim
 * in `names` to give them a material of their own through a thing's `materials`: a glazed outside
 * and a raw inside, a painted body with bare metal at its cut edges. A closed surface, a ball,
 * becomes a hollow one, with no rim. An imported model's nodes don't come along, and a model that
 * moves is refused.
 *
 * It returns a `Result`, as `Path.offset` does, so a view can call it as it draws and an Effect can
 * carry its `ThickenError` with `Effect.fromResult`. The error says why the wall can't be made,
 * where, how thick a wall fits there when that's the trouble, and what to change.
 *
 * ```ts
 * import { Result } from "effect"
 * import { Space } from "corte-video"
 *
 * // A curved housing, open at the bottom and closing to a point at its top: an outside skin lofted
 * // from its sections, given a wall 0.03 thick inside it, with a lip named for a material of its own.
 * const section = (y: number, width: number) =>
 *   Array.from({ length: 32 }, (_, i) => {
 *     const angle = (i / 32) * Math.PI * 2
 *     return [Math.cos(angle) * width, y, Math.sin(angle) * width * 0.6] as const
 *   })
 * const skin = Space.loft({
 *   sections: [section(0, 1), section(0.3, 0.95), section(0.5, 0.7), section(0.6, 0)],
 *   caps: false,
 * })
 * export const housing = Result.getOrThrow(Space.thicken(skin, { thickness: 0.03, names: { rim: "Lip" } }))
 * ```
 *
 * @also wall thickness
 * @category meshes
 */
export const thicken = (mesh: Mesh, wall: Wall): Result.Result<Mesh, ThickenError> => {
  const made = thickenMesh(mesh, wall)
  return "problem" in made
    ? Result.fail(new ThickenError({ ...made.problem, message: `Space.thicken: ${made.problem.message}` }))
    : Result.succeed(made.mesh)
}
