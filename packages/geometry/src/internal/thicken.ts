import type { Mesh, Surface, Vec3 } from "@corte/core/Space"

// A surface given a wall: its own triangles as the face it was, a copy pushed back through the
// thickness facing the other way, and a rim joining the two along every open edge. The wall is
// measured square to the surface, at a crease as on a flat, and nothing it makes crosses itself:
// where the thickness asked for can't be made, the reason comes back instead of a mesh.

/** Which side of the surface the wall goes, seen from the way the surface faces. */
export type Side = "back" | "front" | "center"

/** Why a surface can't take the wall asked of it. */
export type Reason =
  | "thickness"
  | "moves"
  | "mesh"
  | "edge"
  | "facing"
  | "fold"
  | "curve"
  | "opening"
  | "crossing"
  | "gap"

/** What keeps a surface from taking a wall: why, where, and how thick a wall fits there. */
export interface Problem {
  readonly reason: Reason
  readonly message: string
  readonly at?: Vec3
  readonly fits?: number
}

export interface Options {
  readonly thickness: number
  readonly side?: Side
  readonly names?: { readonly back?: string; readonly rim?: string }
}

type Mutable = [number, number, number]

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const size = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: Vec3): Vec3 => {
  const length = size(a)
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}
const write = (a: Vec3) => `[${a.map((value) => Number(value.toPrecision(4))).join(", ")}]`
const amount = (value: number) => String(Number(value.toPrecision(3)))

/** A cell of a grid, as one number: cells that share one are told apart by what's in them. */
const hash = (x: number, y: number, z: number) =>
  Math.imul(x | 0, 73_856_093) ^ Math.imul(y | 0, 19_349_663) ^ Math.imul(z | 0, 83_492_791)

/**
 * Corners that sit at one position, within a millionth of the mesh's size, as one point of the
 * surface: a texture's seam, a crease's two normals. Returns each vertex's point and the points.
 */
const weld = (positions: Float32Array) => {
  const count = positions.length / 3
  const low: Mutable = [Infinity, Infinity, Infinity]
  const high: Mutable = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < positions.length; index++) {
    const axis = index % 3
    const value = positions[index] ?? 0
    low[axis] = Math.min(low[axis] ?? 0, value)
    high[axis] = Math.max(high[axis] ?? 0, value)
  }
  const span = count === 0 ? 0 : size(subtract(high, low))
  const tiny = Math.max(span * 1e-6, Number.MIN_VALUE)
  const cells = new Map<number, Array<number>>()
  const points: Array<Vec3> = []
  const ids = new Int32Array(count)
  for (let index = 0; index < count; index++) {
    const point: Vec3 = [positions[index * 3] ?? 0, positions[index * 3 + 1] ?? 0, positions[index * 3 + 2] ?? 0]
    const [x, y, z] = [Math.floor(point[0] / tiny), Math.floor(point[1] / tiny), Math.floor(point[2] / tiny)]
    let found = -1
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          for (const id of cells.get(hash(x + dx, y + dy, z + dz)) ?? []) {
            const other = points[id] ?? point
            if (Math.hypot(other[0] - point[0], other[1] - point[1], other[2] - point[2]) <= tiny) {
              found = id
              break
            }
          }
        }
      }
    }
    if (found < 0) {
      found = points.length
      points.push(point)
      const key = hash(x, y, z)
      const list = cells.get(key)
      if (list === undefined) cells.set(key, [found])
      else list.push(found)
    }
    ids[index] = found
  }
  return { ids, points, span, tiny }
}

/** The smallest k past 0 in `direction` where a + b k + c k² comes to 0, or Infinity. */
const firstRoot = (a: number, b: number, c: number, direction: number) => {
  const roots: Array<number> = []
  if (Math.abs(c) < 1e-18 * Math.max(Math.abs(a), Math.abs(b), 1e-300)) {
    if (b !== 0) roots.push(-a / b)
  } else {
    const discriminant = b * b - 4 * a * c
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant)
      // The stable pair: no difference of two near numbers.
      const q = -0.5 * (b + (b >= 0 ? root : -root))
      if (q !== 0) roots.push(q / c, a / q)
      else roots.push(0)
    }
  }
  return roots.reduce((best, root) => {
    const along = root * direction
    return along > 0 && along < best ? along : best
  }, Infinity)
}

// Two closed walls can overlap even when none of their boundary triangles cross.
// Group triangles by the original connected surface, so its face and back count
// together. With crossings ruled out, each connected boundary is wholly inside
// or wholly outside another wall. Sample one point on each side of each part.
const containedWall = (solid: Int32Array, count: number, at: (id: number) => Vec3) => {
  const parent = Int32Array.from({ length: count }, (_, index) => index)
  const root = (id: number) => {
    let p = id % count
    while (parent[p] !== p) {
      const next = parent[p] ?? p
      parent[p] = parent[next] ?? next
      p = next
    }
    return p
  }
  for (let i = 0; i < solid.length; i += 3) {
    const a = root(solid[i] ?? 0)
    parent[root(solid[i + 1] ?? 0)] = a
    parent[root(solid[i + 2] ?? 0)] = a
  }
  const roots = new Set<number>()
  for (let i = 0; i < solid.length; i += 3) roots.add(root(solid[i] ?? 0))
  if (roots.size < 2) return undefined

  // Skip whole components whose bounds exclude the sample. This keeps a
  // collection of separate parts from testing every point against every face.
  const bounds = () => ({
    low: [Infinity, Infinity, Infinity],
    high: [-Infinity, -Infinity, -Infinity],
    triangles: Array<number>(),
  })
  const walls = new Map<number, ReturnType<typeof bounds>>()
  for (let i = 0; i < solid.length; i += 3) {
    const part = root(solid[i] ?? 0)
    const wall = walls.get(part) ?? bounds()
    wall.triangles.push(i)
    for (let corner = 0; corner < 3; corner++) {
      at(solid[i + corner] ?? 0).forEach((value, axis) => {
        wall.low[axis] = Math.min(wall.low[axis] ?? Infinity, value)
        wall.high[axis] = Math.max(wall.high[axis] ?? -Infinity, value)
      })
    }
    walls.set(part, wall)
  }

  // Sum signed solid angles. On the hollow side of a shell its two skins
  // cancel. In the material itself the magnitude is one full sphere (4π).
  for (const part of roots) {
    for (const sample of [part, part + count]) {
      const point = at(sample)
      for (const [other, wall] of walls) {
        if (
          other === part ||
          point.some((v, axis) => v < (wall.low[axis] ?? Infinity) || v > (wall.high[axis] ?? -Infinity))
        ) {
          continue
        }
        let angle = 0
        for (const i of wall.triangles) {
          const a = subtract(at(solid[i] ?? 0), point)
          const b = subtract(at(solid[i + 1] ?? 0), point)
          const c = subtract(at(solid[i + 2] ?? 0), point)
          const [x, y, z] = [size(a), size(b), size(c)]
          angle += 2 * Math.atan2(dot(a, cross(b, c)), x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y)
        }
        if (Math.abs(angle) > 2 * Math.PI) return point
      }
    }
  }
  return undefined
}

/**
 * The first pair of triangles, among those that share no point, that pass through each other,
 * found cell by cell on a grid about the size of a triangle: each pair is tested once, in the
 * first cell both reach. `corners` holds three point indices a triangle, `at` three coordinates a
 * point.
 */
const firstCrossing = (corners: Int32Array, at: Float32Array): readonly [number, number] | undefined => {
  const count = corners.length / 3
  if (count === 0) return undefined
  const boxes = new Float64Array(count * 6)
  let extent = 0
  for (let triangle = 0; triangle < count; triangle++) {
    for (let axis = 0; axis < 3; axis++) {
      const values = [0, 1, 2].map((corner) => at[(corners[triangle * 3 + corner] ?? 0) * 3 + axis] ?? 0)
      boxes[triangle * 6 + axis] = Math.min(...values)
      boxes[triangle * 6 + 3 + axis] = Math.max(...values)
    }
    extent += Math.max(
      (boxes[triangle * 6 + 3] ?? 0) - (boxes[triangle * 6] ?? 0),
      (boxes[triangle * 6 + 4] ?? 0) - (boxes[triangle * 6 + 1] ?? 0),
      (boxes[triangle * 6 + 5] ?? 0) - (boxes[triangle * 6 + 2] ?? 0),
    )
  }
  const step = extent > 0 ? extent / count : 1
  // Grid indices are local to the mesh. A large translation along a flat
  // axis can otherwise overflow the integer cell index or even make x++ stall.
  const cell = (triangle: number, axis: number, high: 0 | 3) =>
    Math.floor(((boxes[triangle * 6 + high + axis] ?? 0) - (boxes[axis] ?? 0)) / step)
  const overlap = (one: number, other: number) => {
    for (let axis = 0; axis < 3; axis++) {
      if ((boxes[one * 6 + axis] ?? 0) > (boxes[other * 6 + 3 + axis] ?? 0)) return false
      if ((boxes[other * 6 + axis] ?? 0) > (boxes[one * 6 + 3 + axis] ?? 0)) return false
    }
    return true
  }
  const apart = (one: number, other: number) => {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) if (corners[one * 3 + i] === corners[other * 3 + j]) return false
    }
    return true
  }
  // Whether all three corners of one triangle lie on one side of the other's plane: then they
  // can't meet, as for the face and the back of a wall, which most pairs are.
  const aside = (one: number, a: number, b: number, c: number) => {
    const [p = 0, q = 0, r = 0] = [corners[one * 3], corners[one * 3 + 1], corners[one * 3 + 2]]
    const [px, py, pz] = [at[p * 3] ?? 0, at[p * 3 + 1] ?? 0, at[p * 3 + 2] ?? 0]
    const [ux, uy, uz] = [(at[q * 3] ?? 0) - px, (at[q * 3 + 1] ?? 0) - py, (at[q * 3 + 2] ?? 0) - pz]
    const [vx, vy, vz] = [(at[r * 3] ?? 0) - px, (at[r * 3 + 1] ?? 0) - py, (at[r * 3 + 2] ?? 0) - pz]
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const side = (point: number) =>
      nx * ((at[point * 3] ?? 0) - px) + ny * ((at[point * 3 + 1] ?? 0) - py) + nz * ((at[point * 3 + 2] ?? 0) - pz)
    const [da, db, dc] = [side(a), side(b), side(c)]
    return (da > 0 && db > 0 && dc > 0) || (da < 0 && db < 0 && dc < 0)
  }
  // Whether two triangles in one plane overlap, more than touching: seen along the axis their
  // normal leans on most, an edge of each crosses, or a corner of one is inside the other.
  const flat = (one: number, other: number) => {
    const [p = 0, q = 0, r = 0] = [corners[one * 3], corners[one * 3 + 1], corners[one * 3 + 2]]
    const coordinate = (id: number, axis: number) => at[id * 3 + axis] ?? 0
    const u: Vec3 = [
      coordinate(q, 0) - coordinate(p, 0),
      coordinate(q, 1) - coordinate(p, 1),
      coordinate(q, 2) - coordinate(p, 2),
    ]
    const v: Vec3 = [
      coordinate(r, 0) - coordinate(p, 0),
      coordinate(r, 1) - coordinate(p, 1),
      coordinate(r, 2) - coordinate(p, 2),
    ]
    const n = cross(u, v).map(Math.abs)
    const drop = (n[0] ?? 0) >= (n[1] ?? 0) && (n[0] ?? 0) >= (n[2] ?? 0) ? 0 : (n[1] ?? 0) >= (n[2] ?? 0) ? 1 : 2
    const [i, j] = drop === 0 ? [1, 2] : drop === 1 ? [2, 0] : [0, 1]
    const project = (triangle: number) =>
      [0, 1, 2].map((corner) => {
        const id = corners[triangle * 3 + corner] ?? 0
        return [coordinate(id, i), coordinate(id, j)] as const
      })
    const [mine, theirs] = [project(one), project(other)]
    const turn = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) =>
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    const scale = Math.max(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0) * 1e-9
    const inside = (point: readonly [number, number], triangle: ReadonlyArray<readonly [number, number]>) => {
      const [a = point, b = point, c = point] = triangle
      const turns = [turn(a, b, point), turn(b, c, point), turn(c, a, point)]
      return turns.every((value) => value > scale) || turns.every((value) => value < -scale)
    }
    if (mine.some((point) => inside(point, theirs)) || theirs.some((point) => inside(point, mine))) return true
    for (let e = 0; e < 3; e++) {
      const [a = mine[0], b = mine[0]] = [mine[e], mine[(e + 1) % 3]]
      for (let k = 0; k < 3; k++) {
        const [c = theirs[0], d = theirs[0]] = [theirs[k], theirs[(k + 1) % 3]]
        if (a === undefined || b === undefined || c === undefined || d === undefined) continue
        const [t1, t2, t3, t4] = [turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b)]
        if (t1 * t2 < -scale * scale && t3 * t4 < -scale * scale) return true
      }
    }
    return false
  }
  // Whether one triangle lies in the other's plane, all its corners within a hair of it.
  const level = (one: number, other: number) => {
    const [p = 0, q = 0, r = 0] = [corners[one * 3], corners[one * 3 + 1], corners[one * 3 + 2]]
    const coordinate = (id: number, axis: number) => at[id * 3 + axis] ?? 0
    const u: Vec3 = [
      coordinate(q, 0) - coordinate(p, 0),
      coordinate(q, 1) - coordinate(p, 1),
      coordinate(q, 2) - coordinate(p, 2),
    ]
    const v: Vec3 = [
      coordinate(r, 0) - coordinate(p, 0),
      coordinate(r, 1) - coordinate(p, 1),
      coordinate(r, 2) - coordinate(p, 2),
    ]
    const n = cross(u, v)
    const reach = size(n) * Math.max(size(u), size(v)) * 1e-7
    return [0, 1, 2].every((corner) => {
      const id = corners[other * 3 + corner] ?? 0
      const offset: Vec3 = [
        coordinate(id, 0) - coordinate(p, 0),
        coordinate(id, 1) - coordinate(p, 1),
        coordinate(id, 2) - coordinate(p, 2),
      ]
      return Math.abs(dot(n, offset)) <= reach
    })
  }
  // Where a triangle's plane meets the other's, the stretch of that line it covers, as Möller's
  // test of two triangles takes it: from the corners on the plane and the edges that cross it.
  const stretch = (triangle: number, distances: ReadonlyArray<number>, line: Vec3, hair: number) => {
    let [low, high] = [Infinity, -Infinity]
    const along = (corner: number) => {
      const id = corners[triangle * 3 + corner] ?? 0
      return line[0] * (at[id * 3] ?? 0) + line[1] * (at[id * 3 + 1] ?? 0) + line[2] * (at[id * 3 + 2] ?? 0)
    }
    for (let corner = 0; corner < 3; corner++) {
      const [d, next] = [distances[corner] ?? 0, distances[(corner + 1) % 3] ?? 0]
      if (Math.abs(d) <= hair) {
        const here = along(corner)
        low = Math.min(low, here)
        high = Math.max(high, here)
      }
      if ((d > hair && next < -hair) || (d < -hair && next > hair)) {
        const [from, to] = [along(corner), along((corner + 1) % 3)]
        const crossing = from + ((to - from) * d) / (d - next)
        low = Math.min(low, crossing)
        high = Math.max(high, crossing)
      }
    }
    return [low, high] as const
  }
  const plane = (triangle: number) => {
    const [p = 0, q = 0, r = 0] = [corners[triangle * 3], corners[triangle * 3 + 1], corners[triangle * 3 + 2]]
    const coordinate = (id: number): Vec3 => [at[id * 3] ?? 0, at[id * 3 + 1] ?? 0, at[id * 3 + 2] ?? 0]
    const [a, b, c] = [coordinate(p), coordinate(q), coordinate(r)]
    const normal = unit(cross(subtract(b, a), subtract(c, a)))
    const reach = Math.max(size(subtract(b, a)), size(subtract(c, a)), size(subtract(c, b)))
    return { normal, a, reach, points: [a, b, c] }
  }
  const meet = (one: number, other: number) => {
    const [a = 0, b = 0, c = 0] = [corners[one * 3], corners[one * 3 + 1], corners[one * 3 + 2]]
    const [d = 0, e = 0, f = 0] = [corners[other * 3], corners[other * 3 + 1], corners[other * 3 + 2]]
    if (aside(other, a, b, c) || aside(one, d, e, f)) return false
    if (level(one, other)) return flat(one, other)
    const [mine, theirs] = [plane(one), plane(other)]
    const hair = 1e-7 * Math.max(mine.reach, theirs.reach)
    const toTheirs = mine.points.map((point) => dot(theirs.normal, subtract(point, theirs.a)))
    const toMine = theirs.points.map((point) => dot(mine.normal, subtract(point, mine.a)))
    if (toTheirs.every((value) => value > hair) || toTheirs.every((value) => value < -hair)) return false
    if (toMine.every((value) => value > hair) || toMine.every((value) => value < -hair)) return false
    const line = unit(cross(mine.normal, theirs.normal))
    const [lowMine, highMine] = stretch(one, toTheirs, line, hair)
    const [lowTheirs, highTheirs] = stretch(other, toMine, line, hair)
    // They cross where both cover more than a hair of the line together.
    return Math.min(highMine, highTheirs) - Math.max(lowMine, lowTheirs) > 1e-6 * Math.max(mine.reach, theirs.reach)
  }
  // A triangle that reaches past a thousand cells, a long sliver, is tested against every other.
  const grid = new Map<number, Array<number>>()
  const large: Array<number> = []
  const first = new Int32Array(count * 3)
  for (let triangle = 0; triangle < count; triangle++) {
    const [x0, y0, z0] = [cell(triangle, 0, 0), cell(triangle, 1, 0), cell(triangle, 2, 0)]
    const [x1, y1, z1] = [cell(triangle, 0, 3), cell(triangle, 1, 3), cell(triangle, 2, 3)]
    first[triangle * 3] = x0
    first[triangle * 3 + 1] = y0
    first[triangle * 3 + 2] = z0
    if (
      Math.max(x1, y1, z1) > 2 ** 31 - 1 ||
      Math.min(x0, y0, z0) < -(2 ** 31) ||
      (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 1000
    ) {
      large.push(triangle)
      continue
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const key = hash(x, y, z)
          const list = grid.get(key)
          if (list === undefined) grid.set(key, [triangle, x, y, z])
          else list.push(triangle, x, y, z)
        }
      }
    }
  }
  for (const list of grid.values()) {
    for (let i = 0; i < list.length; i += 4) {
      const [one = 0, x = 0, y = 0, z = 0] = [list[i], list[i + 1], list[i + 2], list[i + 3]]
      const [ox = 0, oy = 0, oz = 0] = [first[one * 3], first[one * 3 + 1], first[one * 3 + 2]]
      for (let j = i + 4; j < list.length; j += 4) {
        // Only in the cell both list, and the first cell both reach.
        if (list[j + 1] !== x || list[j + 2] !== y || list[j + 3] !== z) continue
        const other = list[j] ?? 0
        if (x !== Math.max(ox, first[other * 3] ?? 0)) continue
        if (y !== Math.max(oy, first[other * 3 + 1] ?? 0)) continue
        if (z !== Math.max(oz, first[other * 3 + 2] ?? 0)) continue
        if (!overlap(one, other) || !apart(one, other)) continue
        if (meet(one, other)) return [Math.min(one, other), Math.max(one, other)]
      }
    }
  }
  const isLarge = new Uint8Array(count)
  for (const triangle of large) isLarge[triangle] = 1
  for (const one of large) {
    for (let other = 0; other < count; other++) {
      if (other === one || (isLarge[other] === 1 && other < one)) continue
      if (!overlap(one, other) || !apart(one, other)) continue
      if (meet(one, other)) return [Math.min(one, other), Math.max(one, other)]
    }
  }
  return undefined
}

/**
 * The surface `mesh` given a wall `thickness` thick, or what keeps it from having one, said as
 * what to change.
 */
export const thicken = (mesh: Mesh, options: Options): { readonly mesh: Mesh } | { readonly problem: Problem } => {
  const { thickness } = options
  const side = options.side ?? "back"
  if (!Number.isFinite(thickness) || thickness <= 0) {
    return {
      problem: {
        reason: "thickness",
        message: `the thickness must be a positive number, in the mesh's own units, not ${thickness}.`,
      },
    }
  }
  const scene = mesh.scene
  if (
    scene !== undefined &&
    (scene.skin !== undefined ||
      scene.parts.some((part) => part.morph !== undefined) ||
      Object.keys(scene.clips).length > 0)
  ) {
    return {
      problem: {
        reason: "moves",
        message:
          "a model that moves, by its skeleton, its morph targets or its clips, can't take a wall: its triangles move after the wall is made. Pose it in its file and export it still, or thicken a mesh made in code.",
      },
    }
  }
  const vertexCount = mesh.positions.length / 3
  const triangleCount = mesh.triangles.length / 3
  for (const index of mesh.triangles) {
    if (index >= vertexCount) {
      return {
        problem: { reason: "mesh", message: `a triangle names vertex ${index}, and the mesh has ${vertexCount}.` },
      }
    }
  }
  // Each triangle's run: which surface it's made of, the last one being nothing of its own.
  const listed = mesh.surfaces ?? []
  const taken = listed.reduce((sum, { triangles }) => sum + triangles, 0)
  if (taken > triangleCount) {
    return {
      problem: {
        reason: "mesh",
        message: `its surfaces count ${taken} triangles and it has ${triangleCount}: give the surfaces as many triangles as the mesh has.`,
      },
    }
  }
  const runs: ReadonlyArray<Surface> =
    taken < triangleCount ? [...listed, { triangles: triangleCount - taken }] : listed
  const runOf = new Int32Array(triangleCount)
  {
    let next = 0
    runs.forEach(({ triangles }, run) => {
      for (let index = 0; index < triangles; index++) runOf[next++] = run
    })
  }

  const { ids, points, span, tiny } = weld(mesh.positions)
  const pointCount = points.length
  const pointAt = (id: number): Vec3 => points[id] ?? [0, 0, 0]
  // A triangle of three points; one whose corners weld into fewer has no surface and is left out.
  const kept: Array<number> = []
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const [a = 0, b = 0, c = 0] = [0, 1, 2].map((corner) => ids[mesh.triangles[triangle * 3 + corner] ?? 0] ?? 0)
    if (a !== b && b !== c && c !== a) kept.push(triangle)
  }
  const welded = (triangle: number, corner: number) => ids[mesh.triangles[triangle * 3 + corner] ?? 0] ?? 0

  // Edges, each way it's run: a surface's edge runs once each way between its two triangles, and
  // an open edge once.
  const runsOf = new Map<number, number>()
  const between = new Map<number, number>()
  const key = (from: number, to: number) => from * pointCount + to
  for (const triangle of kept) {
    for (let corner = 0; corner < 3; corner++) {
      const [from, to] = [welded(triangle, corner), welded(triangle, (corner + 1) % 3)]
      const directed = key(from, to)
      const undirected = key(Math.min(from, to), Math.max(from, to))
      const shared = (between.get(undirected) ?? 0) + 1
      between.set(undirected, shared)
      if (shared > 2) {
        return {
          problem: {
            reason: "edge",
            at: pointAt(from),
            message: `the edge from ${write(pointAt(from))} to ${write(pointAt(to))} joins more than two triangles, so it has no one inside and outside. Give each edge at most two triangles: build the parts that meet there as meshes of their own.`,
          },
        }
      }
      if (runsOf.has(directed)) {
        return {
          problem: {
            reason: "facing",
            at: pointAt(from),
            message: `two triangles that share the edge from ${write(pointAt(from))} to ${write(pointAt(to))} face opposite ways, so the surface has no one front. Turn the corners of one so both face the same side.`,
          },
        }
      }
      runsOf.set(directed, triangle * 3 + corner)
    }
  }

  // Walk around each welded point, starting at its outgoing boundary edge
  // when there is one. A single fan reaches every incident corner before
  // hitting the other boundary or returning to its start. Edge counts alone
  // cannot detect two sheets (or two closed shells) touching at one point.
  const open: Array<{ readonly from: number; readonly to: number; readonly corner: number }> = []
  const incident = new Uint32Array(pointCount)
  const startAt = new Int32Array(pointCount).fill(-1)
  for (const [directed, corner] of runsOf) {
    const [from, to] = [Math.floor(directed / pointCount), directed % pointCount]
    incident[from] = (incident[from] ?? 0) + 1
    if (!runsOf.has(key(to, from))) {
      open.push({ from, to, corner })
      startAt[from] = corner
    } else if (startAt[from] === -1) startAt[from] = corner
  }
  for (const [id, start] of startAt.entries()) {
    if (start < 0) continue
    let corner: number | undefined = start
    let seen = 0
    do {
      seen++
      const previous = welded(Math.floor(corner / 3), (corner + 2) % 3)
      corner = runsOf.get(key(id, previous))
    } while (corner !== undefined && corner !== start)
    if (seen !== incident[id]) {
      const at = pointAt(id)
      return {
        problem: {
          reason: "edge",
          at,
          message: `parts of the surface meet only at a point near ${write(at)}. Join them along an edge or separate them before giving them a wall.`,
        },
      }
    }
  }

  // Each triangle's facing, and round each point the planes of its triangles, each weighted by the
  // angle it makes there, so neither depends on how the surface is cut into triangles: the normal
  // equations of the point one from every plane round it.
  const facings = new Map<number, Vec3>()
  const equations = new Float64Array(pointCount * 9)
  const sums = new Float64Array(pointCount * 3)
  for (const triangle of kept) {
    const [a, b, c] = [pointAt(welded(triangle, 0)), pointAt(welded(triangle, 1)), pointAt(welded(triangle, 2))]
    const facing = unit(cross(subtract(b, a), subtract(c, a)))
    facings.set(triangle, facing)
    const corners = [a, b, c]
    for (let corner = 0; corner < 3; corner++) {
      const here = corners[corner] ?? a
      const into = unit(subtract(corners[(corner + 1) % 3] ?? a, here))
      const out = unit(subtract(corners[(corner + 2) % 3] ?? a, here))
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(into, out))))
      const id = welded(triangle, corner)
      for (let row = 0; row < 3; row++) {
        sums[id * 3 + row] = (sums[id * 3 + row] ?? 0) + angle * (facing[row] ?? 0)
        for (let column = 0; column < 3; column++) {
          const at = id * 9 + row * 3 + column
          equations[at] = (equations[at] ?? 0) + angle * (facing[row] ?? 0) * (facing[column] ?? 0)
        }
      }
    }
  }
  // How far each point moves for a wall one thick: to the point one from the plane of every
  // triangle round it, by least squares. Where the surface is smooth that's along its normal; at a
  // crease, further, so the wall is as thick on either side of it, as Blender's Solidify keeps it
  // with even thickness. A ridge of a thousandth of the weight keeps a nearly flat point from
  // sliding along the surface on rounding errors.
  const offsets: Array<Vec3> = Array.from({ length: pointCount }, (_, id) => {
    const m = Array.from(equations.subarray(id * 9, id * 9 + 9))
    const trace = (m[0] ?? 0) + (m[4] ?? 0) + (m[8] ?? 0)
    if (trace === 0) return [0, 0, 0]
    const ridge = 1e-3 * trace
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m.map((value, index) =>
      index % 4 === 0 ? value + ridge : value,
    )
    const [x = 0, y = 0, z = 0] = [sums[id * 3], sums[id * 3 + 1], sums[id * 3 + 2]]
    const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    const solved: Vec3 = [
      ((e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e) * z) / determinant,
      ((f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f) * z) / determinant,
      ((d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d) * z) / determinant,
    ]
    // On average one from its planes, undoing the ridge's shrink: on a flat, exactly one.
    const reach = dot(solved, [x, y, z]) / trace
    return reach > 0 ? times(solved, 1 / reach) : solved
  })
  const offsetAt = (id: number): Vec3 => offsets[id] ?? [0, 0, 0]
  // A point can't move behind all its triangles where some face nearly the other way.
  for (const triangle of kept) {
    for (let corner = 0; corner < 3; corner++) {
      const id = welded(triangle, corner)
      if (dot(unit(offsetAt(id)), facings.get(triangle) ?? [0, 0, 0]) < 0.1) {
        return {
          problem: {
            reason: "fold",
            at: pointAt(id),
            message: `the surface folds back on itself at ${write(pointAt(id))}: its triangles there face nearly opposite ways, so no wall square to both can be made. Open the fold to less than 170°, or end the surface there and thicken each side as a mesh of its own.`,
          },
        }
      }
    }
  }

  // Open edges, joined into loops in the order they run: the rim goes round each.
  open.sort((one, other) => one.corner - other.corner)
  const leaving = new Map<number, Array<number>>()
  open.forEach(({ from }, edge) => {
    const list = leaving.get(from)
    if (list === undefined) leaving.set(from, [edge])
    else list.push(edge)
  })
  const used = new Uint8Array(open.length)
  const loops: Array<Array<number>> = []
  for (let start = 0; start < open.length; start++) {
    if (used[start] === 1) continue
    const loop: Array<number> = []
    let edge = start
    while (edge >= 0 && used[edge] !== 1) {
      used[edge] = 1
      loop.push(edge)
      const next = (leaving.get(open[edge]?.to ?? -1) ?? []).find((candidate) => used[candidate] !== 1)
      edge = next ?? -1
    }
    loops.push(loop)
  }

  // Where the surface sits in its wall: its face the front of it, the back of it, or its middle.
  const front = side === "back" ? 0 : side === "front" ? thickness : thickness / 2
  const back = front - thickness

  // A wall too thick for how tight the surface curves turns a shell inside out: a triangle pushed
  // that far faces the other way. Each triangle says how thick a wall it takes.
  let limit = Infinity
  let tightest = -1
  for (const triangle of kept) {
    const facing = facings.get(triangle) ?? [0, 0, 0]
    const [a, b, c] = [pointAt(welded(triangle, 0)), pointAt(welded(triangle, 1)), pointAt(welded(triangle, 2))]
    const [da, db, dc] = [offsetAt(welded(triangle, 0)), offsetAt(welded(triangle, 1)), offsetAt(welded(triangle, 2))]
    const [e1, e2] = [subtract(b, a), subtract(c, a)]
    const [f1, f2] = [subtract(db, da), subtract(dc, da)]
    // How much the triangle still faces the way it did, pushed k along its points' offsets.
    const constant = dot(facing, cross(e1, e2))
    if (constant <= tiny * tiny) continue
    const linear = dot(facing, plus(cross(e1, f2), cross(f1, e2)))
    const square = dot(facing, cross(f1, f2))
    for (const [shift, direction] of [
      [front, 1],
      [back, -1],
    ] as const) {
      if (shift === 0) continue
      const reach = firstRoot(constant, linear, square, direction)
      // The wall it takes: the thickness whose push on this side reaches that far.
      const takes = (reach * thickness) / Math.abs(shift)
      if (takes < limit) {
        limit = takes
        tightest = triangle
      }
    }
  }
  if (thickness >= limit && tightest >= 0) {
    const where = times(
      plus(plus(pointAt(welded(tightest, 0)), pointAt(welded(tightest, 1))), pointAt(welded(tightest, 2))),
      1 / 3,
    )
    const onto = side === "back" ? `side: "front"` : side === "front" ? `side: "back"` : `side: "front" or "back"`
    // At an open edge, it's the opening that's too small for the wall: a hole left where a
    // surface was meant to close to a point.
    const opening = loops.find((loop) => loop.some((edge) => Math.floor((open[edge]?.corner ?? -3) / 3) === tightest))
    const round = (opening ?? []).reduce(
      (sum, edge) => sum + size(subtract(pointAt(open[edge]?.to ?? 0), pointAt(open[edge]?.from ?? 0))),
      0,
    )
    if (opening !== undefined && round < 2 * Math.PI * thickness) {
      return {
        problem: {
          reason: "opening",
          at: where,
          fits: limit,
          message: `a wall ${amount(thickness)} thick turns inside out near ${write(where)}, where an open edge runs round tighter than that: it fits ${amount(limit)} there at most. Close the opening to a single point, as a loft's last section of no size does, widen it, or make the wall thinner than that.`,
        },
      }
    }
    return {
      problem: {
        reason: "curve",
        at: where,
        fits: limit,
        message: `a wall ${amount(thickness)} thick turns inside out near ${write(where)}, where the surface curves tighter than that on the side the wall goes: it fits ${amount(limit)} there at most. Make it thinner than that, put the wall on the other side with ${onto}, or ease the curve there.`,
      },
    }
  }

  // Quantize each welded point once. The face, back, rim and intersection
  // checks all use exactly the coordinates that will reach the renderer.
  const solidPoints = new Float32Array(pointCount * 6)
  for (let id = 0; id < pointCount; id++) {
    const [point, offset] = [pointAt(id), offsetAt(id)]
    for (let axis = 0; axis < 3; axis++) {
      solidPoints[id * 3 + axis] = (point[axis] ?? 0) + (offset[axis] ?? 0) * front
      solidPoints[(pointCount + id) * 3 + axis] = (point[axis] ?? 0) + (offset[axis] ?? 0) * back
    }
  }
  const solidAt = (id: number): Vec3 => [
    solidPoints[id * 3] ?? 0,
    solidPoints[id * 3 + 1] ?? 0,
    solidPoints[id * 3 + 2] ?? 0,
  ]
  const precision = (id: number) => ({
    problem: {
      reason: "thickness" as const,
      at: pointAt(id),
      message: `a wall of thickness ${amount(thickness)} near ${write(pointAt(id))} cannot be stored as a solid in Float32 positions. Build the mesh closer to the origin and place it afterward, or change its thickness.`,
    },
  })
  for (const triangle of kept) {
    const facing = facings.get(triangle) ?? [0, 0, 0]
    const ids = [welded(triangle, 0), welded(triangle, 1), welded(triangle, 2)] as const
    for (const id of ids) {
      const separation = dot(subtract(solidAt(id), solidAt(id + pointCount)), facing)
      if (!Number.isFinite(separation) || separation <= 0) return precision(id)
    }
    // Rounding can also flatten or flip a triangle without merging the
    // two skins. Both skins must retain the original winding before reversal.
    for (const base of [0, pointCount]) {
      const a = solidAt(base + ids[0])
      const b = solidAt(base + ids[1])
      const c = solidAt(base + ids[2])
      if (dot(cross(subtract(b, a), subtract(c, a)), facing) <= 0) return precision(ids[0])
    }
  }
  for (const { from, to } of open) {
    const a = solidAt(from)
    const b = solidAt(to)
    const c = solidAt(to + pointCount)
    const d = solidAt(from + pointCount)
    if (size(cross(subtract(b, a), subtract(c, a))) === 0 || size(cross(subtract(c, a), subtract(d, a))) === 0) {
      return precision(from)
    }
  }

  // The mesh: the surface as it was, then its copy behind, then the rim.
  const hasColors = mesh.colors !== undefined
  const hasAlphas = mesh.alphas !== undefined
  const hasTangents = mesh.tangents !== undefined
  const positions = new Float32Array((2 * vertexCount + 4 * open.length) * 3)
  const normals: Array<number> = []
  const uvs: Array<number> = []
  const colors: Array<number> = []
  const alphas: Array<number> = []
  const tangents: Array<number> = []
  // Each vertex's point of the solid: a point of the surface on the face, the same past the count
  // of them on the back.
  const solidOf: Array<number> = []
  const copy = (
    vertex: number,
    point: number,
    normal: Vec3,
    uv: readonly [number, number],
    tangent?: readonly [number, number, number, number],
  ) => {
    const index = solidOf.push(point) - 1
    positions.set(solidAt(point), index * 3)
    normals.push(normal[0], normal[1], normal[2])
    uvs.push(uv[0], uv[1])
    if (hasColors) {
      colors.push(
        mesh.colors?.[vertex * 3] ?? 1,
        mesh.colors?.[vertex * 3 + 1] ?? 1,
        mesh.colors?.[vertex * 3 + 2] ?? 1,
      )
    }
    if (hasAlphas) alphas.push(mesh.alphas?.[vertex] ?? 1)
    if (hasTangents) tangents.push(...(tangent ?? [1, 0, 0, 1]))
    return index
  }
  const normalOf = (vertex: number): Vec3 => [
    mesh.normals[vertex * 3] ?? 0,
    mesh.normals[vertex * 3 + 1] ?? 0,
    mesh.normals[vertex * 3 + 2] ?? 0,
  ]
  const uvOf = (vertex: number) => [mesh.uvs?.[vertex * 2] ?? 0, mesh.uvs?.[vertex * 2 + 1] ?? 0] as const
  const tangentOf = (vertex: number, flip: boolean) => {
    const t = (k: number) => mesh.tangents?.[vertex * 4 + k] ?? 0
    return [t(0), t(1), t(2), flip ? -t(3) : t(3)] as const
  }
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    copy(vertex, ids[vertex] ?? 0, normalOf(vertex), uvOf(vertex), hasTangents ? tangentOf(vertex, false) : undefined)
  }
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    copy(
      vertex,
      pointCount + (ids[vertex] ?? 0),
      times(normalOf(vertex), -1),
      uvOf(vertex),
      hasTangents ? tangentOf(vertex, true) : undefined,
    )
  }

  // Triangles run by run: each surface's front, its back, then its rim, so whatever each was made of
  // its wall is made of.
  const byRun = runs.map(() => ({ front: [] as Array<number>, back: [] as Array<number>, rim: [] as Array<number> }))
  for (const triangle of kept) {
    const [a = 0, b = 0, c = 0] = [0, 1, 2].map((corner) => mesh.triangles[triangle * 3 + corner] ?? 0)
    const run = byRun[runOf[triangle] ?? 0]
    run?.front.push(a, b, c)
    run?.back.push(vertexCount + a, vertexCount + c, vertexCount + b)
  }

  // Which way a rim faces at an open edge: away from its triangle, along the surface.
  const outwardOf = (edge: number) => {
    const { from, to, corner } = open[edge] ?? { from: 0, to: 0, corner: 0 }
    const facing = facings.get(Math.floor(corner / 3)) ?? [0, 0, 0]
    return unit(cross(subtract(pointAt(to), pointAt(from)), facing))
  }
  const sharp = Math.cos(Math.PI / 6)
  for (const loop of loops) {
    const lengths = loop.map((edge) => size(subtract(pointAt(open[edge]?.to ?? 0), pointAt(open[edge]?.from ?? 0))))
    const perimeter = lengths.reduce((sum, length) => sum + length, 0) || 1
    const outward = loop.map(outwardOf)
    const closed = loop.length > 1 && open[loop.at(-1) ?? 0]?.to === open[loop[0] ?? 0]?.from
    let along = 0
    loop.forEach((edge, at) => {
      const { from, to, corner } = open[edge] ?? { from: 0, to: 0, corner: 0 }
      const triangle = Math.floor(corner / 3)
      const vertexFrom = mesh.triangles[corner] ?? 0
      const vertexTo = mesh.triangles[triangle * 3 + (((corner % 3) + 1) % 3)] ?? 0
      const mine = outward[at] ?? [0, 0, 0]
      // A rim shades smooth round a gentle turn and keeps a corner sharper than 30°.
      const smooth = (neighbour: number | undefined) => {
        const other = neighbour === undefined ? undefined : outward[neighbour]
        return other !== undefined && dot(other, mine) >= sharp ? unit(plus(other, mine)) : mine
      }
      const previous = at > 0 ? at - 1 : closed ? loop.length - 1 : undefined
      const next = at < loop.length - 1 ? at + 1 : closed ? 0 : undefined
      const [startNormal, endNormal] = [smooth(previous), smooth(next)]
      const [u0, u1] = [along / perimeter, (along + (lengths[at] ?? 0)) / perimeter]
      along += lengths[at] ?? 0
      const direction = unit(subtract(pointAt(to), pointAt(from)))
      const corners = [
        [from, vertexFrom, startNormal, u0],
        [to, vertexTo, endNormal, u1],
      ] as const
      const made = corners.map(([id, vertex, normal, u]) => {
        const offset = offsets[id] ?? [0, 0, 0]
        const across = unit(times(offset, back - front))
        // `u` along the rim, `v` across it from the front to the back.
        const handed = dot(cross(normal, direction), across) >= 0 ? 1 : -1
        const tangent = [direction[0], direction[1], direction[2], handed] as const
        return [
          copy(vertex, id, normal, [u, 0], tangent),
          copy(vertex, pointCount + id, normal, [u, 1], tangent),
        ] as const
      })
      const [[a = 0, d = 0] = [], [b = 0, c = 0] = []] = made
      const run = byRun[runOf[triangle] ?? 0]
      // Turned to face out from the surface, as the builder turns a face by its outward normal.
      const facing = cross(subtract(pointAt(to), pointAt(from)), times(offsets[from] ?? [0, 0, 0], back - front))
      if (dot(facing, mine) >= 0) run?.rim.push(a, b, c, a, c, d)
      else run?.rim.push(a, c, b, a, d, c)
    })
  }

  // Nothing the wall made may pass through anything else it made: two parts of the surface closer
  // than the wall is thick meet inside it.
  // The output and the intersection test use the same triangle order, with
  // either the full vertex indices or their welded point indices.
  const indexCount = byRun.reduce((sum, run) => sum + run.front.length + run.back.length + run.rim.length, 0)
  const triangles = new Uint32Array(indexCount)
  const solid = new Int32Array(indexCount)
  let cursor = 0
  for (const run of byRun) {
    for (const kind of ["front", "back", "rim"] as const) {
      triangles.set(run[kind], cursor)
      for (const vertex of run[kind]) solid[cursor++] = solidOf[vertex] ?? 0
    }
  }
  const surfacePoints = new Float32Array(pointCount * 3)
  points.forEach((at, id) => surfacePoints.set(at, id * 3))
  const surfaceTriangles = new Int32Array(kept.length * 3)
  kept.forEach((triangle, at) => {
    for (let corner = 0; corner < 3; corner++) surfaceTriangles[at * 3 + corner] = welded(triangle, corner)
  })
  const through = span > 0 ? firstCrossing(surfaceTriangles, surfacePoints) : undefined
  if (through !== undefined) {
    const middle = (at: number) =>
      times(
        plus(
          plus(pointAt(surfaceTriangles[at * 3] ?? 0), pointAt(surfaceTriangles[at * 3 + 1] ?? 0)),
          pointAt(surfaceTriangles[at * 3 + 2] ?? 0),
        ),
        1 / 3,
      )
    const where = times(plus(middle(through[0]), middle(through[1])), 0.5)
    return {
      problem: {
        reason: "crossing",
        at: where,
        message: `the surface passes through itself near ${write(where)}, so it has no one inside and outside there. Move its parts apart, or make them meshes of their own, before giving it a wall.`,
      },
    }
  }
  const met = span > 0 ? firstCrossing(solid, solidPoints) : undefined
  const middle = (triangle: number) => {
    const [a = 0, b = 0, c = 0] = [solid[triangle * 3], solid[triangle * 3 + 1], solid[triangle * 3 + 2]]
    return times(plus(plus(solidAt(a), solidAt(b)), solidAt(c)), 1 / 3)
  }
  const overlapAt =
    met === undefined ? containedWall(solid, pointCount, solidAt) : times(plus(middle(met[0]), middle(met[1])), 0.5)
  if (overlapAt !== undefined) {
    const where = overlapAt
    return {
      problem: {
        reason: "gap",
        at: where,
        message: `the wall runs into another part of itself near ${write(where)}: two parts of the surface there are closer together than the wall is thick, ${amount(thickness)}. Make the wall thinner than the gap between them, move them apart, or put the wall on the side away from the other part.`,
      },
    }
  }

  // Each surface's runs, renamed where the back or the rim is named. A piece that keeps the name
  // of the one before it in the same surface follows on in the same run.
  const names = options.names ?? {}
  const surfaces: Array<Surface> = []
  runs.forEach((surface, run) => {
    const { front: f = [], back: b = [], rim: r = [] } = byRun[run] ?? {}
    let named: string | undefined | null = null
    let any = false
    for (const [list, name] of [
      [f, undefined],
      [b, names.back],
      [r, names.rim],
    ] as const) {
      if (list.length === 0) continue
      const last = surfaces.at(-1)
      if (last !== undefined && any && named === name) {
        surfaces[surfaces.length - 1] = { ...last, triangles: last.triangles + list.length / 3 }
      } else {
        surfaces.push({ ...surface, ...(name === undefined ? {} : { name }), triangles: list.length / 3 })
      }
      named = name
      any = true
    }
    // A surface left with no triangles keeps its name, for a thing's `materials` to name.
    if (!any && Object.keys(surface).length > 1) surfaces.push({ ...surface, triangles: 0 })
  })
  // Surfaces that say nothing but how many triangles they take are no surfaces at all at the end.
  while (surfaces.length > 0 && Object.keys(surfaces.at(-1) ?? {}).length === 1) surfaces.pop()

  return {
    mesh: {
      positions,
      normals: Float32Array.from(normals),
      uvs: Float32Array.from(uvs),
      ...(hasColors ? { colors: Float32Array.from(colors) } : {}),
      ...(hasAlphas ? { alphas: Float32Array.from(alphas) } : {}),
      ...(hasTangents ? { tangents: Float32Array.from(tangents) } : {}),
      triangles,
      ...(surfaces.length > 0 ? { surfaces } : {}),
    },
  }
}
