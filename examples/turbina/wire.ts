import { Space } from "corte"
import { Effect, FileSystem, Path, Schema } from "effect"
import type { Vec3 } from "./world.ts"

// Spot's triangles, as lines: read once from her file, then placed and projected each frame the
// way the 3D source places her, with `Space.placement`, so the drawing lies exactly on her.

/**
 * Spot's mesh, as a shot passes it to her view: props cross the runtime as JSON, so as numbers, her
 * vertices' positions three by three and her triangles' corners three by three.
 */
export const Wire = Schema.Struct({ positions: Schema.Array(Schema.Finite), triangles: Schema.Array(Schema.Int) })
export type Wire = typeof Wire.Type

/** Spot's mesh, fitted as the source fits it. */
export const load = (url: URL, size: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* fs.readFileString(yield* path.fromFileUrl(url))
    const mesh = Space.fit(yield* Space.obj(text), { size })
    return { positions: Array.from(mesh.positions), triangles: Array.from(mesh.triangles) } satisfies Wire
  })

/** Path data, and how many triangles it draws. */
export interface Drawing {
  readonly d: string
  readonly count: number
}

/**
 * The edges of the triangles that face `camera`, of a cow placed in a group at `group` and turned
 * inside it by `inner`, as path data in `box`. `below` keeps only what's above that line in the box,
 * for a reveal that sweeps down.
 */
export const draw = (
  wire: Wire,
  camera: Space.Camera,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  group: Space.Placement,
  inner: Space.Placement,
  below = Infinity,
): Drawing => {
  const count = wire.positions.length / 3
  const toWorld = Space.placement([group, inner])
  const world: Array<Vec3> = []
  const screen: Array<{ readonly x: number; readonly y: number } | undefined> = []
  for (let index = 0; index < count; index++) {
    const local: Vec3 = [
      wire.positions[index * 3] ?? 0,
      wire.positions[index * 3 + 1] ?? 0,
      wire.positions[index * 3 + 2] ?? 0,
    ]
    const point = toWorld(local)
    world.push(point)
    screen.push(Space.project(camera, box, point))
  }
  const eye = camera.position
  const parts: Array<string> = []
  let drawn = 0
  for (let index = 0; index + 2 < wire.triangles.length; index += 3) {
    const [a, b, c] = [wire.triangles[index] ?? 0, wire.triangles[index + 1] ?? 0, wire.triangles[index + 2] ?? 0]
    const [pa, pb, pc] = [world[a], world[b], world[c]]
    const [sa, sb, sc] = [screen[a], screen[b], screen[c]]
    if (
      pa === undefined ||
      pb === undefined ||
      pc === undefined ||
      sa === undefined ||
      sb === undefined ||
      sc === undefined
    ) {
      continue
    }
    // Facing the camera: the normal points back toward the eye.
    const [ux, uy, uz] = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
    const [vx, vy, vz] = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const
    const toEye = [eye[0] - pa[0], eye[1] - pa[1], eye[2] - pa[2]] as const
    if (normal[0] * toEye[0] + normal[1] * toEye[1] + normal[2] * toEye[2] <= 0) continue
    if (Math.min(sa.y, sb.y, sc.y) > below) continue
    drawn++
    parts.push(
      `M${sa.x.toFixed(1)} ${sa.y.toFixed(1)}L${sb.x.toFixed(1)} ${sb.y.toFixed(1)}L${sc.x.toFixed(1)} ${sc.y.toFixed(1)}Z`,
    )
  }
  return { d: parts.join(""), count: drawn }
}
