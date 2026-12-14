// The triangles of one mesh, in its own coordinates, with a bounding volume hierarchy over them:
// three-mesh-bvh builds and walks it. One index serves every copy of the mesh, wherever it's
// placed, so a frame's surfaces only place indexes, and a mesh is indexed once while it lives.
import type { Mesh, Vec3 } from "@corte/core/Space"
import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Ray, Triangle, Vector3 } from "three"
import { CENTER, INTERSECTED, MeshBVH, NOT_INTERSECTED, type ExtendedTriangle, type HitPointInfo } from "three-mesh-bvh"
import type { Intersection } from "three"
import * as M from "../engine/math.ts"

/** What a query reads of a mesh: its points, its normals and its triangles. */
export type Geometry = Pick<Mesh, "positions" | "normals" | "triangles" | "uvs">

/** A mesh's triangles, ready for rays and for the nearest point. */
export interface Index {
  readonly mesh: Geometry
  readonly bvh: MeshBVH
  /** Its corners, in its own coordinates. */
  readonly low: Vec3
  readonly high: Vec3
}

const make = (mesh: Geometry): Index => {
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3))
  geometry.setIndex(new BufferAttribute(mesh.triangles, 1))
  // Indirect: the mesh's own triangles stay as they are, and a hit names the triangle by its
  // place in them.
  const bvh = new MeshBVH(geometry, { indirect: true, strategy: CENTER })
  const low: [number, number, number] = [Infinity, Infinity, Infinity]
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  const { positions } = mesh
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3
    const value = positions[i] ?? 0
    if (value < (low[axis] ?? 0)) low[axis] = value
    if (value > (high[axis] ?? 0)) high[axis] = value
  }
  return { mesh, bvh, low, high }
}

// A mesh is a value: the same object holds the same triangles, so it's indexed once.
const byMesh = new WeakMap<Geometry, Index>()

export const indexOf = (mesh: Geometry): Index => {
  let index = byMesh.get(mesh)
  if (index === undefined) {
    index = make(mesh)
    byMesh.set(mesh, index)
  }
  return index
}

/** A mesh made for one frame only: its moved points are indexed with it, and kept by nothing. */
export const indexOnce = make

/** Where a ray or a point meets one placed mesh: the point in the mesh's own coordinates. */
export interface Meeting {
  readonly triangle: number
  readonly point: Vec3
  /** Along the ray, in the world's units; to the point, for the nearest. */
  readonly distance: number
}

const ray = new Ray()

/**
 * Where a ray of the world meets a mesh placed by `matrix` (its inverse given too), both sides of
 * every triangle: the first meeting, or all of them. Distances are the world's, measured along
 * the ray, between `near` and `far`.
 */
export const cast = (
  index: Index,
  matrix: M.Affine,
  inverse: M.Affine | undefined,
  origin: Vec3,
  direction: Vec3,
  near: number,
  far: number,
  all: boolean,
): ReadonlyArray<Meeting> => {
  if (inverse === undefined) return castPlaced(index, matrix, origin, direction, near, far, all)
  // An affine placement keeps a line a line and its points in order: a meeting's distance along
  // the ray in the mesh's units is the world's, scaled by how long the ray's unit is there.
  const [ox, oy, oz] = M.point(inverse, origin)
  const local = M.direction(inverse, direction)
  const stretch = Math.hypot(local[0], local[1], local[2])
  if (!(stretch > 0) || !Number.isFinite(stretch)) return []
  ray.origin.set(ox, oy, oz)
  ray.direction.set(local[0] / stretch, local[1] / stretch, local[2] / stretch)
  const meetings = (hit: Intersection): Meeting => ({
    triangle: hit.faceIndex ?? 0,
    point: [hit.point.x, hit.point.y, hit.point.z],
    distance: hit.distance / stretch,
  })
  if (!all) {
    const hit = index.bvh.raycastFirst(ray, DoubleSide, near * stretch, far * stretch)
    return hit === null ? [] : [meetings(hit)]
  }
  return index.bvh.raycast(ray, DoubleSide, near * stretch, far * stretch).map(meetings)
}

const triangle = new Triangle()
const closest = new Vector3()
const local = new Vector3()
const nearestLocal: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 }

/**
 * How much a placement scales every direction alike when it only turns, mirrors and scales
 * evenly, so a distance in the mesh is that much in the world; undefined when it squashes or shears.
 */
export const evenScale = (m: M.Affine): number | undefined => {
  const e = (i: number) => m[i] ?? 0
  const columns = [0, 1, 2].map((c) => [e(c), e(c + 4), e(c + 8)] as const)
  const [x, y, z] = columns.map(([a, b, c]) => a * a + b * b + c * c)
  const square = x ?? 0
  const tolerance = square * 1e-12
  const dot = (i: number, j: number) => {
    const a = columns[i] ?? [0, 0, 0]
    const b = columns[j] ?? [0, 0, 0]
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  }
  if (!(square > 0) || Math.abs((y ?? 0) - square) > tolerance || Math.abs((z ?? 0) - square) > tolerance) {
    return undefined
  }
  if (Math.abs(dot(0, 1)) > tolerance || Math.abs(dot(1, 2)) > tolerance || Math.abs(dot(0, 2)) > tolerance) {
    return undefined
  }
  return Math.sqrt(square)
}

/**
 * The point of a mesh placed by `matrix` nearest a point of the world, measured in the world, so
 * a part its groups squash or shear is measured as it's drawn: nothing at `within` or farther.
 * `even` is how much `matrix` scales, when it scales every direction alike.
 */
export const nearest = (
  index: Index,
  matrix: M.Affine,
  inverse: M.Affine | undefined,
  even: number | undefined,
  at: Vec3,
  within: number,
): Meeting | undefined => {
  const [px, py, pz] = at
  if (even !== undefined && inverse !== undefined) {
    // Turned and evenly scaled, the nearest point in the mesh's own measure is the world's.
    const [lx, ly, lz] = M.point(inverse, at)
    local.set(lx, ly, lz)
    const found = index.bvh.closestPointToPoint(local, nearestLocal, 0, within / even)
    if (found === null) {
      return undefined
    }
    const distance = found.distance * even
    if (!(distance < within)) {
      return undefined
    }
    return { triangle: found.faceIndex ?? 0, point: [found.point.x, found.point.y, found.point.z], distance }
  }
  local.set(px, py, pz)
  let best = within * within
  let found: Meeting | undefined
  visitPlaced(
    index,
    matrix,
    (box) => {
      box.clampPoint(local, closest)
      return closest.distanceToSquared(local)
    },
    (score) => score < best,
    (source, which) => {
      if (inverse === undefined && !hasArea()) return
      triangle.closestPointToPoint(local, closest)
      const distance = closest.distanceToSquared(local)
      if (distance >= best) return
      const point =
        inverse === undefined ? unplace(source, closest) : M.point(inverse, [closest.x, closest.y, closest.z])
      if (point === undefined) return
      best = distance
      found = { triangle: which, point, distance: Math.sqrt(distance) }
    },
  )
  return found
}

// A singular placement has no inverse for the ray. Visit candidate triangles in the world
// instead, sharing the mesh's existing tree with nearest-point queries and all other copies.
const castPlaced = (
  index: Index,
  matrix: M.Affine,
  origin: Vec3,
  direction: Vec3,
  near: number,
  far: number,
  all: boolean,
) => {
  ray.origin.set(...origin)
  ray.direction.set(...direction)
  const hits: Array<Meeting> = []
  let limit = far
  visitPlaced(
    index,
    matrix,
    (box) => {
      if (box.containsPoint(ray.origin)) return 0
      return ray.intersectBox(box, closest) === null ? Infinity : ray.origin.distanceTo(closest)
    },
    (score) => Number.isFinite(score) && score <= limit,
    (source, which) => {
      if (!hasArea()) return
      if (!ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, closest)) return
      const distance = ray.origin.distanceTo(closest)
      if (distance < near || distance > limit) return
      const point = unplace(source, closest)
      if (point === undefined) return
      const meeting = { triangle: which, point, distance }
      if (all) hits.push(meeting)
      else if (!hits[0] || distance < limit || which < hits[0].triangle) {
        hits[0] = meeting
        limit = distance
      }
    },
  )
  return hits
}

// A rotated line can enclose a few bits of area after rounding. Measure relative
// to the triangle's own edges so small, intact surfaces still count.
const hasArea = () => {
  const { a, b, c } = triangle
  const span = Math.max(a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a))
  return triangle.getArea() > 8 * Number.EPSILON * span
}

const original = new Vector3()
// The weights on the placed triangle also locate the point on the original, even when
// the front and back of a box land on the same plane.
const unplace = (source: Triangle, point: Vector3): Vec3 | undefined => {
  const value = triangle.getInterpolation(point, source.a, source.b, source.c, original)
  return value === null ? undefined : [value.x, value.y, value.z]
}

const bounds = new Box3()
const visitPlaced = (
  index: Index,
  matrix: M.Affine,
  score: (box: Box3) => number,
  accepts: (score: number) => boolean,
  visit: (source: Triangle, which: number) => void,
) => {
  const e = (i: number) => matrix[i] ?? 0
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11] = [
    e(0),
    e(1),
    e(2),
    e(3),
    e(4),
    e(5),
    e(6),
    e(7),
    e(8),
    e(9),
    e(10),
    e(11),
  ]
  // The least distance to a box of the mesh, placed: the box round its placed corners holds it.
  // Its centre and half sizes, placed, give that box without visiting the corners.
  const boxScore = (box: Box3) => {
    const cx = (box.min.x + box.max.x) / 2
    const cy = (box.min.y + box.max.y) / 2
    const cz = (box.min.z + box.max.z) / 2
    const hx = (box.max.x - box.min.x) / 2
    const hy = (box.max.y - box.min.y) / 2
    const hz = (box.max.z - box.min.z) / 2
    const wx = m0 * cx + m1 * cy + m2 * cz + m3
    const wy = m4 * cx + m5 * cy + m6 * cz + m7
    const wz = m8 * cx + m9 * cy + m10 * cz + m11
    const rx = Math.abs(m0) * hx + Math.abs(m1) * hy + Math.abs(m2) * hz
    const ry = Math.abs(m4) * hx + Math.abs(m5) * hy + Math.abs(m6) * hz
    const rz = Math.abs(m8) * hx + Math.abs(m9) * hy + Math.abs(m10) * hz
    bounds.min.set(wx - rx, wy - ry, wz - rz)
    bounds.max.set(wx + rx, wy + ry, wz + rz)
    return score(bounds)
  }
  const place = (from: Vector3, to: Vector3) =>
    to.set(
      m0 * from.x + m1 * from.y + m2 * from.z + m3,
      m4 * from.x + m5 * from.y + m6 * from.z + m7,
      m8 * from.x + m9 * from.y + m10 * from.z + m11,
    )
  index.bvh.shapecast({
    boundsTraverseOrder: boxScore,
    intersectsBounds: (_box: Box3, _leaf: boolean, value: number | undefined) =>
      accepts(value ?? 0) ? INTERSECTED : NOT_INTERSECTED,
    intersectsTriangle: (source: ExtendedTriangle, which: number) => {
      place(source.a, triangle.a)
      place(source.b, triangle.b)
      place(source.c, triangle.c)
      visit(source, which)
      return false
    },
  })
}
