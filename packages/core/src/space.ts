import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Base64 from "effect/encoding/Base64"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "./internal/ffmpeg.ts"
import {
  InvalidGltfError,
  InvalidObjError,
  MeshUnreadableError,
  SpaceError,
  TextureDecodeError,
  TextureSizeError,
  TextureUnreadableError,
  UnknownMeshFormatError,
} from "./internal/space-errors.ts"
import * as Gpu from "./internal/space-gpu.ts"
import * as M from "./internal/space-math.ts"
import * as Pixels from "./pixels.ts"
import { Color } from "./scene.ts"

// 3D as a source of pixels: meshes made in TypeScript, a world of them described per frame as
// data, drawn on the GPU by a renderer corte ships for each platform, light, shadows and all.
// Inside a layer it's drawn at the layer's resolution, and the layer's filters apply to it.

// Meshes: vertex positions and normals, three numbers each, and three vertex indices a triangle,
// wound counterclockwise seen from outside.

/**
 * A triangle mesh, centered on its own origin unless it says otherwise.
 *
 * @category meshes
 */
export interface Mesh {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
  /** Colors of its own, three numbers from 0 to 1 a vertex, which a thing's `color` tints. */
  readonly colors?: Float32Array
  /**
   * Texture coordinates, two numbers a vertex: `u` across a texture from its left edge, `v` down
   * from its top, 0 to 1 across the whole of it and repeated past that. A thing with a `texture`
   * is painted by them. Every mesh Space makes has them; files have them when they say.
   */
  readonly uvs?: Float32Array
  /**
   * Draws both sides of every triangle: for meshes made elsewhere, whose triangles may face
   * either way or leave holes to look through. Imported meshes are, and so are planes.
   */
  readonly doubleSided?: boolean
  /** A skeleton its vertices follow, as a model's character walks: read from glTF files. */
  readonly skin?: Skin
  /**
   * The picture it's painted with, encoded as its file held it, a PNG or a JPEG: a glTF's base
   * color texture. A thing with no `texture` of its own shows it.
   */
  readonly image?: Uint8Array
  /**
   * Where the mesh goes once its skin has bent it, a 3 by 4 matrix row by row: how `Space.fit`
   * sizes a skinned mesh without moving the vertices its skeleton expects.
   */
  readonly placed?: ReadonlyArray<number>
}

/**
 * A point or a direction in the world: x, y up, and z toward the viewer of the default camera.
 *
 * @category worlds
 */
export type Vec3 = readonly [number, number, number]

/**
 * A bone: its parent's index, or -1 at the root, and how it sits on its parent at rest.
 *
 * @category skeletons
 */
export interface Bone {
  readonly name: string
  readonly parent: number
  readonly translation: Vec3
  /** A quaternion: x, y, z, w. */
  readonly rotation: readonly [number, number, number, number]
  readonly scale: Vec3
}

/**
 * How one part of one bone moves through an animation: its keys' times, in seconds, and values.
 *
 * @category skeletons
 */
export interface Track {
  readonly bone: number
  readonly path: "translation" | "rotation" | "scale"
  readonly times: Float32Array
  readonly values: Float32Array
  readonly interpolation: "LINEAR" | "STEP" | "CUBICSPLINE"
}

/**
 * An animation of a skeleton: what each bone does, for `duration` seconds.
 *
 * @category skeletons
 */
export interface Clip {
  readonly duration: number
  readonly tracks: ReadonlyArray<Track>
}

/**
 * A skeleton and how a mesh hangs on it: four joints and four weights a vertex, each joint a bone
 * and the inverse of where that bone was when the mesh was bound to it, sixteen numbers a joint,
 * column by column. Its animations are clips, by name.
 *
 * @category skeletons
 */
export interface Skin {
  readonly joints: Float32Array
  readonly weights: Float32Array
  readonly bones: ReadonlyArray<Bone>
  readonly jointBones: ReadonlyArray<number>
  readonly inverseBind: Float32Array
  readonly clips: Readonly<Record<string, Clip>>
}

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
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
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    if (outward !== undefined && dot(facing, outward) < 0) triangles.push(a, c, b)
    else triangles.push(a, b, c)
  }
  const build = (): Mesh => ({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    triangles: Uint32Array.from(triangles),
  })
  return { vertex, point, triangle, build, positions, normals, triangles }
}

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
 * @category meshes
 */
export const box = ({
  width = 1,
  height = 1,
  depth = 1,
  radius = 0,
  segments = 4,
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
 * `repeat` times across and down, tiled.
 *
 * @category meshes
 */
export const plane = ({
  width = 1,
  height = 1,
  repeat = [1, 1],
}: { readonly width?: number; readonly height?: number; readonly repeat?: readonly [number, number] } = {}): Mesh => {
  const mesh = builder()
  const [x, y] = [width / 2, height / 2]
  const [across, down] = repeat
  const normal: Vec3 = [0, 0, 1]
  const a = mesh.vertex([-x, -y, 0], normal, [0, down])
  const b = mesh.vertex([x, -y, 0], normal, [across, down])
  const c = mesh.vertex([x, y, 0], normal, [across, 0])
  const d = mesh.vertex([-x, y, 0], normal, [0, 0])
  mesh.triangle(a, b, c, normal)
  mesh.triangle(a, c, d, normal)
  return { ...mesh.build(), doubleSided: true }
}

/**
 * A solid of revolution: `profile` is its outline as `[radius, height]` points from bottom to top,
 * turned around the y axis in `segments` steps, smooth all round. Start and end at radius 0 to
 * close it; repeat a point to keep a sharp edge there, as the rim of a cup has. Chess pieces,
 * vases, bottles, columns. A texture wraps round it once, its top at the top.
 *
 * @category meshes
 */
export const lathe = ({
  profile,
  segments = 32,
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
 * @category meshes
 */
export const sphere = ({
  radius = 0.5,
  segments = 32,
  rings = 16,
}: { readonly radius?: number; readonly segments?: number; readonly rings?: number } = {}): Mesh =>
  lathe({
    segments,
    profile: Array.from({ length: rings + 1 }, (_, ring) => {
      const angle = (ring / rings) * Math.PI
      return [radius * Math.sin(angle), -radius * Math.cos(angle)] as const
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
  segments = 32,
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

/** The triangles of a simple polygon, counterclockwise, by clipping its ears one at a time. */
const triangulate = (
  shape: ReadonlyArray<readonly [number, number]>,
): ReadonlyArray<readonly [number, number, number]> => {
  const at = (index: number) => shape[index] ?? [0, 0]
  const area = (a: number, b: number, c: number) => {
    const [ax, ay] = at(a)
    const [bx, by] = at(b)
    const [cx, cy] = at(c)
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  }
  const inside = (point: number, a: number, b: number, c: number) =>
    area(a, b, point) >= 0 && area(b, c, point) >= 0 && area(c, a, point) >= 0
  const remaining = shape.map((_, index) => index)
  const result: Array<readonly [number, number, number]> = []
  let guard = remaining.length * remaining.length
  while (remaining.length > 3 && guard-- > 0) {
    for (let index = 0; index < remaining.length; index++) {
      const a = remaining[(index + remaining.length - 1) % remaining.length] ?? 0
      const b = remaining[index] ?? 0
      const c = remaining[(index + 1) % remaining.length] ?? 0
      if (area(a, b, c) <= 0) continue
      if (remaining.some((other) => other !== a && other !== b && other !== c && inside(other, a, b, c))) continue
      result.push([a, b, c])
      remaining.splice(index, 1)
      break
    }
  }
  const [a = 0, b = 0, c = 0] = remaining
  if (remaining.length === 3) result.push([a, b, c])
  return result
}

/**
 * A flat shape made solid: `shape` is a simple polygon in the x-y plane, as `[x, y]` points,
 * pushed `depth` along z and centered there. Arrows, logos, a slab cut to any outline. A texture
 * covers its front and back once, and runs round its sides.
 *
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

/**
 * A part of a combined mesh: a mesh placed, turned, sized and colored as a thing is.
 *
 * @category meshes
 */
export interface Part {
  readonly mesh: Mesh
  readonly position?: Vec3
  /** Turns in degrees around x, then y, then z. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** Its color, which its own colors are tinted by: white by default. */
  readonly color?: string
}

/**
 * Meshes put together into one, each part placed and colored: a character built from boxes, a
 * tree from a trunk and a crown. One mesh draws as one thing, so a crowd of a thousand built from
 * one costs a thousand things, not a thousand times its parts. Texture coordinates come along.
 *
 * @category meshes
 */
export const combine = (parts: ReadonlyArray<Part>): Mesh => {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const colors: Array<number> = []
  const uvs: Array<number> = []
  const triangles: Array<number> = []
  let doubleSided = false
  for (const part of parts) {
    const matrix = M.affine(part)
    const { normal, mirrored } = M.normalsOf(matrix)
    const m = (index: number) => matrix[index] ?? 0
    const k = (index: number) => normal[index] ?? 0
    const tint = M.channels(part.color ?? "#FFFFFF")
    const { mesh } = part
    const base = positions.length / 3
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const [x, y, z] = [mesh.positions[index] ?? 0, mesh.positions[index + 1] ?? 0, mesh.positions[index + 2] ?? 0]
      positions.push(
        m(0) * x + m(1) * y + m(2) * z + m(3),
        m(4) * x + m(5) * y + m(6) * z + m(7),
        m(8) * x + m(9) * y + m(10) * z + m(11),
      )
      const [nx, ny, nz] = [mesh.normals[index] ?? 0, mesh.normals[index + 1] ?? 0, mesh.normals[index + 2] ?? 0]
      normals.push(
        ...normalize([
          k(0) * nx + k(1) * ny + k(2) * nz,
          k(3) * nx + k(4) * ny + k(5) * nz,
          k(6) * nx + k(7) * ny + k(8) * nz,
        ]),
      )
      for (let channel = 0; channel < 3; channel++) {
        colors.push((tint[channel] ?? 1) * (mesh.colors?.[index + channel] ?? 1))
      }
      const vertex = index / 3
      uvs.push(mesh.uvs?.[vertex * 2] ?? 0, mesh.uvs?.[vertex * 2 + 1] ?? 0)
    }
    for (let index = 0; index + 2 < mesh.triangles.length; index += 3) {
      const [a, b, c] = [
        base + (mesh.triangles[index] ?? 0),
        base + (mesh.triangles[index + 1] ?? 0),
        base + (mesh.triangles[index + 2] ?? 0),
      ]
      // A mirrored part's triangles turn the other way: turn them back.
      if (mirrored) triangles.push(a, c, b)
      else triangles.push(a, b, c)
    }
    doubleSided ||= mesh.doubleSided === true
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    uvs: Float32Array.from(uvs),
    triangles: Uint32Array.from(triangles),
    ...(doubleSided ? { doubleSided } : {}),
  }
}

// Meshes made elsewhere: OBJ and glTF files, read once when their source gets ready.

export {
  InvalidGltfError,
  InvalidObjError,
  MeshUnreadableError,
  SpaceError,
  TextureDecodeError,
  TextureSizeError,
  TextureUnreadableError,
  UnknownMeshFormatError,
} from "./internal/space-errors.ts"
export { FfmpegUnavailableError } from "./internal/ffmpeg.ts"

const spaceError = (reason: SpaceError["reason"]) => new SpaceError({ reason })

/**
 * Runs a parser. It returns what's wrong with its input as a `Result`; a throw is input it didn't
 * expect, such as a buffer cut short under a `DataView`, and says what wasn't read.
 */
const parse = <A>(
  format: "obj" | "gltf",
  run: () => Result.Result<A, InvalidObjError | InvalidGltfError>,
): Effect.Effect<A, SpaceError> =>
  Effect.try({
    try: run,
    catch: (cause) => {
      const issue = `It couldn't be read: ${Predicate.isError(cause) ? cause.message : String(cause)}`
      return spaceError(format === "obj" ? new InvalidObjError({ issue }) : new InvalidGltfError({ issue }))
    },
  }).pipe(
    Effect.flatMap((parsed) =>
      Result.isSuccess(parsed) ? Effect.succeed(parsed.success) : Effect.fail(spaceError(parsed.failure)),
    ),
  )

/** Normals for every point, each the sum of the faces around it, so the surface shades smooth. */
const smoothNormals = (positions: ArrayLike<number>, triangles: ArrayLike<number>): Float32Array => {
  const normals = new Float32Array(positions.length)
  const point = (index: number): Vec3 => [
    positions[index * 3] ?? 0,
    positions[index * 3 + 1] ?? 0,
    positions[index * 3 + 2] ?? 0,
  ]
  for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
    const corners = [triangles[triangle] ?? 0, triangles[triangle + 1] ?? 0, triangles[triangle + 2] ?? 0]
    const [a = 0, b = 0, c = 0] = corners
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    for (const index of corners) {
      for (let axis = 0; axis < 3; axis++) {
        normals[index * 3 + axis] = (normals[index * 3 + axis] ?? 0) + (facing[axis] ?? 0)
      }
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const [x, y, z] = normalize([normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0])
    normals.set([x, y, z], index)
  }
  return normals
}

/**
 * A mesh from the text of an OBJ file: its vertices, with colors when they have them
 * (`v x y z r g b`), its faces, split into triangles, its texture coordinates, and its normals,
 * or smooth ones when it has none. Materials are left out.
 *
 * @category mesh files
 */
export const obj = (text: string): Effect.Effect<Mesh, SpaceError> => parse("obj", () => fromObj(text))

const fromObj = (text: string): Result.Result<Mesh, InvalidObjError> =>
  Result.gen(function* () {
    const points: Array<number> = []
    const shades: Array<number> = []
    const given: Array<number> = []
    const coordinates: Array<number> = []
    const corners: Array<{
      readonly point: number
      readonly uv: number | undefined
      readonly normal: number | undefined
    }> = []
    let colored = false
    const resolve = (field: string | undefined, count: number): Result.Result<number | undefined, InvalidObjError> => {
      const index = Number.parseInt(field ?? "", 10)
      if (!Number.isInteger(index) || index === 0) return Result.succeed(undefined)
      const resolved = index > 0 ? index - 1 : count + index
      return resolved < 0 || resolved >= count
        ? Result.fail(new InvalidObjError({ issue: `A face names vertex ${index}, and there are ${count}` }))
        : Result.succeed(resolved)
    }
    for (const [number, raw] of text.split("\n").entries()) {
      const [tag, ...fields] = raw.trim().split(/\s+/)
      const values = fields.map(Number)
      if (tag === "v") {
        const [x, y, z, r, g, b] = values
        if (![x, y, z].every(Number.isFinite)) {
          return yield* Result.fail(
            new InvalidObjError({ issue: `Line ${number + 1} has a vertex without three numbers` }),
          )
        }
        points.push(x ?? 0, y ?? 0, z ?? 0)
        const shade = [r, g, b].every((value) => value !== undefined && Number.isFinite(value))
        colored ||= shade
        shades.push(...(shade ? [r ?? 1, g ?? 1, b ?? 1] : [1, 1, 1]))
      } else if (tag === "vn") {
        given.push(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0)
      } else if (tag === "vt") {
        // OBJ counts v up from the bottom; textures here count it down from the top.
        coordinates.push(values[0] ?? 0, 1 - (values[1] ?? 0))
      } else if (tag === "f") {
        const refs: Array<(typeof corners)[number]> = []
        for (const field of fields) {
          const [point, uv, normal] = field.split("/")
          const resolved = yield* resolve(point, points.length / 3)
          if (resolved === undefined) {
            return yield* Result.fail(
              new InvalidObjError({ issue: `Line ${number + 1} has a face corner without a vertex` }),
            )
          }
          refs.push({
            point: resolved,
            uv: uv === undefined || uv === "" ? undefined : yield* resolve(uv, coordinates.length / 2),
            normal: normal === undefined || normal === "" ? undefined : yield* resolve(normal, given.length / 3),
          })
        }
        const [first] = refs
        // A face of any number of corners, as a fan of triangles from its first.
        for (let corner = 1; first !== undefined && corner + 1 < refs.length; corner++) {
          const [b, c] = [refs[corner], refs[corner + 1]]
          if (b !== undefined && c !== undefined) corners.push(first, b, c)
        }
      }
    }
    if (corners.length === 0) return yield* Result.fail(new InvalidObjError({ issue: "The OBJ has no faces" }))
    const smooth = smoothNormals(
      points,
      corners.map(({ point }) => point),
    )
    const positions = new Float32Array(corners.length * 3)
    const normals = new Float32Array(corners.length * 3)
    const colors = new Float32Array(corners.length * 3)
    const uvs = new Float32Array(corners.length * 2)
    const textured = corners.some(({ uv }) => uv !== undefined)
    corners.forEach(({ point, uv, normal }, index) => {
      if (uv !== undefined) uvs.set([coordinates[uv * 2] ?? 0, coordinates[uv * 2 + 1] ?? 0], index * 2)
      for (let axis = 0; axis < 3; axis++) {
        positions[index * 3 + axis] = points[point * 3 + axis] ?? 0
        colors[index * 3 + axis] = shades[point * 3 + axis] ?? 1
      }
      const [x, y, z] =
        normal === undefined
          ? [smooth[point * 3] ?? 0, smooth[point * 3 + 1] ?? 0, smooth[point * 3 + 2] ?? 0]
          : normalize([given[normal * 3] ?? 0, given[normal * 3 + 1] ?? 0, given[normal * 3 + 2] ?? 0])
      normals.set([x, y, z], index * 3)
    })
    return {
      positions,
      normals,
      triangles: Uint32Array.from({ length: corners.length }, (_, index) => index),
      doubleSided: true,
      ...(colored ? { colors } : {}),
      ...(textured ? { uvs } : {}),
    } satisfies Mesh
  })

// glTF: the parts of the JSON a mesh is read from, decoded with a Schema, and its binary buffers.
const Indices = Schema.Array(Schema.Int)
const Numbers = Schema.Array(Schema.Finite)
const GltfDocument = Schema.Struct({
  scene: Schema.optionalKey(Schema.Int),
  scenes: Schema.optionalKey(Schema.Array(Schema.Struct({ nodes: Schema.optionalKey(Indices) }))),
  nodes: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        mesh: Schema.optionalKey(Schema.Int),
        skin: Schema.optionalKey(Schema.Int),
        children: Schema.optionalKey(Indices),
        matrix: Schema.optionalKey(Numbers),
        translation: Schema.optionalKey(Numbers),
        rotation: Schema.optionalKey(Numbers),
        scale: Schema.optionalKey(Numbers),
      }),
    ),
  ),
  meshes: Schema.Array(
    Schema.Struct({
      primitives: Schema.Array(
        Schema.Struct({
          attributes: Schema.Record(Schema.String, Schema.Int),
          indices: Schema.optionalKey(Schema.Int),
          material: Schema.optionalKey(Schema.Int),
          mode: Schema.optionalKey(Schema.Int),
        }),
      ),
    }),
  ),
  accessors: Schema.Array(
    Schema.Struct({
      bufferView: Schema.optionalKey(Schema.Int),
      byteOffset: Schema.optionalKey(Schema.Int),
      componentType: Schema.Int,
      normalized: Schema.optionalKey(Schema.Boolean),
      count: Schema.Int,
      type: Schema.Literals(["SCALAR", "VEC2", "VEC3", "VEC4", "MAT2", "MAT3", "MAT4"]),
      sparse: Schema.optionalKey(Schema.Unknown),
    }),
  ),
  bufferViews: Schema.Array(
    Schema.Struct({
      buffer: Schema.Int,
      byteOffset: Schema.optionalKey(Schema.Int),
      byteLength: Schema.Int,
      byteStride: Schema.optionalKey(Schema.Int),
    }),
  ),
  buffers: Schema.Array(Schema.Struct({ uri: Schema.optionalKey(Schema.String), byteLength: Schema.Int })),
  materials: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        pbrMetallicRoughness: Schema.optionalKey(
          Schema.Struct({
            baseColorFactor: Schema.optionalKey(Numbers),
            baseColorTexture: Schema.optionalKey(Schema.Struct({ index: Schema.Int })),
          }),
        ),
      }),
    ),
  ),
  textures: Schema.optionalKey(Schema.Array(Schema.Struct({ source: Schema.optionalKey(Schema.Int) }))),
  images: Schema.optionalKey(
    Schema.Array(Schema.Struct({ bufferView: Schema.optionalKey(Schema.Int), uri: Schema.optionalKey(Schema.String) })),
  ),
  skins: Schema.optionalKey(
    Schema.Array(Schema.Struct({ joints: Indices, inverseBindMatrices: Schema.optionalKey(Schema.Int) })),
  ),
  animations: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        channels: Schema.Array(
          Schema.Struct({
            sampler: Schema.Int,
            target: Schema.Struct({ node: Schema.optionalKey(Schema.Int), path: Schema.String }),
          }),
        ),
        samplers: Schema.Array(
          Schema.Struct({
            input: Schema.Int,
            output: Schema.Int,
            interpolation: Schema.optionalKey(Schema.Literals(["LINEAR", "STEP", "CUBICSPLINE"])),
          }),
        ),
      }),
    ),
  ),
})
type GltfDocument = typeof GltfDocument.Type

const decodeGltf = Schema.decodeUnknownEffect(Schema.fromJsonString(GltfDocument))
const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 } as const
// glTF's component types: how many bytes each takes, and the largest it holds, for normalized ones.
const componentBytes = new Map([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4],
])
const componentMaxima = new Map([
  [5120, 127],
  [5121, 255],
  [5122, 32_767],
  [5123, 65_535],
  [5125, 4_294_967_295],
])

/** A column-major 4 by 4 matrix, as glTF writes them. */
type Matrix4 = ReadonlyArray<number>
const identity4: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const multiply4 = (a: Matrix4, b: Matrix4): Matrix4 =>
  Array.from({ length: 16 }, (_, index) => {
    const [column, row] = [Math.floor(index / 4), index % 4]
    let sum = 0
    for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0)
    return sum
  })

/** A node's matrix, or its translation, rotation (a quaternion) and scale, as one matrix. */
const nodeMatrix = (node: NonNullable<GltfDocument["nodes"]>[number]): Matrix4 => {
  if (node.matrix !== undefined && node.matrix.length === 16) return node.matrix
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? []
  const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? []
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? []
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ]
}

/**
 * Every mesh of a glTF document's scene, placed by its nodes, colored by its materials, as one
 * mesh. Meshes with a skin keep their vertices where the skin expects them, and bring the
 * skeleton, every node a bone, and the document's animations as its clips.
 */
/** An accessor's items, read from its buffer. */
interface Accessor {
  readonly count: number
  readonly size: number
  readonly value: (item: number, component: number) => number
}

const fromGltf = (
  document: GltfDocument,
  buffers: ReadonlyArray<Uint8Array>,
): Result.Result<Mesh, InvalidGltfError> => {
  const read = (index: number | undefined): Result.Result<Accessor, InvalidGltfError> => {
    const accessor = index === undefined ? undefined : document.accessors[index]
    if (accessor === undefined) {
      return Result.fail(new InvalidGltfError({ issue: `The glTF names accessor ${index}, which it doesn't have` }))
    }
    if (accessor.sparse !== undefined) {
      return Result.fail(new InvalidGltfError({ issue: "Sparse glTF accessors aren't read" }))
    }
    const view = accessor.bufferView === undefined ? undefined : document.bufferViews[accessor.bufferView]
    const buffer = view === undefined ? undefined : buffers[view.buffer]
    if (view === undefined || buffer === undefined) {
      return Result.fail(new InvalidGltfError({ issue: `Accessor ${index} has no buffer to read` }))
    }
    const size = components[accessor.type]
    const bytes = componentBytes.get(accessor.componentType)
    if (bytes === undefined) {
      return Result.fail(
        new InvalidGltfError({ issue: `Accessor ${index} has component type ${accessor.componentType}` }),
      )
    }
    const stride = view.byteStride ?? size * bytes
    const start = buffer.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    if (start - buffer.byteOffset + stride * (accessor.count - 1) + size * bytes > buffer.byteLength) {
      return Result.fail(new InvalidGltfError({ issue: `Accessor ${index} reads past the end of its buffer` }))
    }
    const data = new DataView(buffer.buffer, start)
    const maximum = componentMaxima.get(accessor.componentType) ?? 1
    const value = (item: number, component: number): number => {
      const at = item * stride + component * bytes
      const raw =
        accessor.componentType === 5126
          ? data.getFloat32(at, true)
          : accessor.componentType === 5125
            ? data.getUint32(at, true)
            : accessor.componentType === 5123
              ? data.getUint16(at, true)
              : accessor.componentType === 5122
                ? data.getInt16(at, true)
                : accessor.componentType === 5121
                  ? data.getUint8(at)
                  : data.getInt8(at)
      return accessor.normalized === true ? Math.max(-1, raw / maximum) : raw
    }
    return Result.succeed({ count: accessor.count, size, value })
  }
  const positions: Array<number> = []
  const normals: Array<number> = []
  const colors: Array<number> = []
  const uvs: Array<number> = []
  let textured = false
  const triangles: Array<number> = []
  const joints: Array<number> = []
  const weights: Array<number> = []
  // Every skin's joints, one after another: where each skin's start.
  const skinStarts: Array<number> = []
  let jointCount = 0
  for (const skin of document.skins ?? []) {
    skinStarts.push(jointCount)
    jointCount += skin.joints.length
  }
  let skinned = false
  const place = (meshIndex: number, placement: Matrix4, skin: number | undefined) =>
    Result.gen(function* () {
      const mesh = document.meshes[meshIndex]
      if (mesh === undefined) {
        return yield* Result.fail(
          new InvalidGltfError({ issue: `A node names mesh ${meshIndex}, which the glTF doesn't have` }),
        )
      }
      for (const primitive of mesh.primitives) {
        // Only triangles: points and lines draw nothing here.
        if (primitive.mode !== undefined && primitive.mode !== 4) continue
        const position = yield* read(primitive.attributes["POSITION"])
        // A skinned primitive's vertices stay where its skin expects them: its node doesn't move them.
        const bound =
          skin !== undefined &&
          primitive.attributes["JOINTS_0"] !== undefined &&
          primitive.attributes["WEIGHTS_0"] !== undefined
        const matrix = bound ? identity4 : placement
        const m = (index: number) => matrix[index] ?? 0
        if (bound) {
          skinned = true
          const own = yield* read(primitive.attributes["JOINTS_0"])
          const share = yield* read(primitive.attributes["WEIGHTS_0"])
          const start = skinStarts[skin] ?? 0
          for (let item = 0; item < position.count; item++) {
            const values = [0, 1, 2, 3].map((k) => share.value(item, k))
            const total = values.reduce((sum, value) => sum + value, 0) || 1
            for (let k = 0; k < 4; k++) {
              joints.push(start + own.value(item, k))
              weights.push((values[k] ?? 0) / total)
            }
          }
        } else {
          for (let item = 0; item < position.count; item++) {
            joints.push(0, 0, 0, 0)
            weights.push(0, 0, 0, 0)
          }
        }
        const base = positions.length / 3
        const local: Array<number> = []
        for (let item = 0; item < position.count; item++) {
          const [x, y, z] = [position.value(item, 0), position.value(item, 1), position.value(item, 2)]
          local.push(x, y, z)
          positions.push(
            m(0) * x + m(4) * y + m(8) * z + m(12),
            m(1) * x + m(5) * y + m(9) * z + m(13),
            m(2) * x + m(6) * y + m(10) * z + m(14),
          )
        }
        const indices = primitive.indices === undefined ? undefined : yield* read(primitive.indices)
        const corners =
          indices === undefined
            ? Array.from({ length: position.count }, (_, index) => index)
            : Array.from({ length: indices.count }, (_, index) => indices.value(index, 0))
        const given =
          primitive.attributes["NORMAL"] === undefined ? undefined : yield* read(primitive.attributes["NORMAL"])
        const own = given === undefined ? smoothNormals(local, corners) : undefined
        for (let item = 0; item < position.count; item++) {
          const [x, y, z] =
            given === undefined
              ? [own?.[item * 3] ?? 0, own?.[item * 3 + 1] ?? 0, own?.[item * 3 + 2] ?? 0]
              : [given.value(item, 0), given.value(item, 1), given.value(item, 2)]
          normals.push(
            ...normalize([
              m(0) * x + m(4) * y + m(8) * z,
              m(1) * x + m(5) * y + m(9) * z,
              m(2) * x + m(6) * y + m(10) * z,
            ]),
          )
        }
        const material = primitive.material === undefined ? undefined : document.materials?.[primitive.material]
        const [r = 1, g = 1, b = 1] = material?.pbrMetallicRoughness?.baseColorFactor ?? []
        const shade =
          primitive.attributes["COLOR_0"] === undefined ? undefined : yield* read(primitive.attributes["COLOR_0"])
        for (let item = 0; item < position.count; item++) {
          colors.push(
            r * (shade?.value(item, 0) ?? 1),
            g * (shade?.value(item, 1) ?? 1),
            b * (shade?.value(item, 2) ?? 1),
          )
        }
        const coordinates =
          primitive.attributes["TEXCOORD_0"] === undefined ? undefined : yield* read(primitive.attributes["TEXCOORD_0"])
        textured ||= coordinates !== undefined
        for (let item = 0; item < position.count; item++) {
          uvs.push(coordinates?.value(item, 0) ?? 0, coordinates?.value(item, 1) ?? 0)
        }
        for (const corner of corners) {
          if (corner < 0 || corner >= position.count) {
            return yield* Result.fail(
              new InvalidGltfError({
                issue: `A glTF triangle names vertex ${corner}, and there are ${position.count}`,
              }),
            )
          }
          triangles.push(base + corner)
        }
      }
    })
  const visit = (index: number, parent: Matrix4, depth: number): Result.Result<void, InvalidGltfError> =>
    Result.gen(function* () {
      const node = document.nodes?.[index]
      if (node === undefined || depth > 64) {
        return yield* Result.fail(new InvalidGltfError({ issue: `The glTF's nodes name node ${index}, or loop` }))
      }
      const matrix = multiply4(parent, nodeMatrix(node))
      if (node.mesh !== undefined) yield* place(node.mesh, matrix, node.skin)
      for (const child of node.children ?? []) yield* visit(child, matrix, depth + 1)
    })
  return Result.gen(function* () {
    const roots = document.scenes?.[document.scene ?? 0]?.nodes
    if (roots !== undefined) for (const root of roots) yield* visit(root, identity4, 0)
    else for (const index of document.meshes.keys()) yield* place(index, identity4, undefined)
    if (triangles.length === 0) return yield* Result.fail(new InvalidGltfError({ issue: "The glTF has no triangles" }))
    const image = textured ? imageOf(document, buffers) : undefined
    const skin = skinned
      ? yield* skinOf(document, read, Float32Array.from(joints), Float32Array.from(weights))
      : undefined
    const mesh: Mesh = {
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      colors: Float32Array.from(colors),
      triangles: Uint32Array.from(triangles),
      doubleSided: true,
      ...(textured ? { uvs: Float32Array.from(uvs) } : {}),
      ...(image === undefined ? {} : { image }),
      ...(skin === undefined ? {} : { skin }),
    }
    return mesh
  })
}

/** The bytes of the first base color texture a glTF's materials use: in a buffer, or a data URI. */
const imageOf = (document: GltfDocument, buffers: ReadonlyArray<Uint8Array>): Uint8Array | undefined => {
  for (const material of document.materials ?? []) {
    const texture = material.pbrMetallicRoughness?.baseColorTexture?.index
    const source = texture === undefined ? undefined : document.textures?.[texture]?.source
    const image = source === undefined ? undefined : document.images?.[source]
    if (image === undefined) continue
    if (image.bufferView !== undefined) {
      const view = document.bufferViews[image.bufferView]
      const buffer = view === undefined ? undefined : buffers[view.buffer]
      if (view !== undefined && buffer !== undefined) {
        return buffer.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
      }
    }
    const embedded = image.uri === undefined ? null : /^data:[^,]*;base64,(.*)$/.exec(image.uri)
    if (embedded !== null) {
      const decoded = Base64.decode(embedded[1] ?? "")
      if (decoded._tag === "Success") return decoded.success
    }
  }
  return undefined
}

/** A glTF document's skeleton, every node a bone, its skins' joints in a row, and its animations. */
const skinOf = (
  document: GltfDocument,
  read: (index: number | undefined) => Result.Result<Accessor, InvalidGltfError>,
  joints: Float32Array,
  weights: Float32Array,
): Result.Result<Skin, InvalidGltfError> =>
  Result.gen(function* () {
    const nodes = document.nodes ?? []
    const parents = nodes.map(() => -1)
    nodes.forEach((node, index) => {
      for (const child of node.children ?? []) parents[child] = index
    })
    const bones = nodes.map((node, index): Bone => {
      if (node.matrix !== undefined && node.matrix.length === 16) {
        // A matrix, split into a move, a turn and a size, so its animations can replace each.
        const m = (k: number) => node.matrix?.[k] ?? 0
        const scale: Vec3 = [Math.hypot(m(0), m(1), m(2)), Math.hypot(m(4), m(5), m(6)), Math.hypot(m(8), m(9), m(10))]
        const r = (column: number, row: number) => m(column * 4 + row) / (scale[column] || 1)
        const trace = r(0, 0) + r(1, 1) + r(2, 2)
        const w = Math.sqrt(Math.max(0, 1 + trace)) / 2
        const quaternion =
          w > 1e-6
            ? ([
                (r(1, 2) - r(2, 1)) / (4 * w),
                (r(2, 0) - r(0, 2)) / (4 * w),
                (r(0, 1) - r(1, 0)) / (4 * w),
                w,
              ] as const)
            : ([0, 0, 0, 1] as const)
        return {
          name: node.name ?? `node ${index}`,
          parent: parents[index] ?? -1,
          translation: [m(12), m(13), m(14)],
          rotation: quaternion,
          scale,
        }
      }
      const [tx = 0, ty = 0, tz = 0] = node.translation ?? []
      const [x = 0, y = 0, z = 0, w = 1] = node.rotation ?? []
      const [sx = 1, sy = 1, sz = 1] = node.scale ?? []
      return {
        name: node.name ?? `node ${index}`,
        parent: parents[index] ?? -1,
        translation: [tx, ty, tz],
        rotation: [x, y, z, w],
        scale: [sx, sy, sz],
      }
    })
    const jointBones: Array<number> = []
    const inverseBind: Array<number> = []
    for (const skin of document.skins ?? []) {
      const matrices = skin.inverseBindMatrices === undefined ? undefined : yield* read(skin.inverseBindMatrices)
      skin.joints.forEach((bone, joint) => {
        jointBones.push(bone)
        for (let k = 0; k < 16; k++) {
          inverseBind.push(matrices === undefined ? (identity4[k] ?? 0) : matrices.value(joint, k))
        }
      })
    }
    const clips: Record<string, Clip> = {}
    for (const [index, animation] of (document.animations ?? []).entries()) {
      const tracks: Array<Track> = []
      let duration = 0
      for (const channel of animation.channels) {
        const sampler = animation.samplers[channel.sampler]
        const path = channel.target.path
        if (
          sampler === undefined ||
          channel.target.node === undefined ||
          (path !== "translation" && path !== "rotation" && path !== "scale")
        ) {
          continue
        }
        const input = yield* read(sampler.input)
        const output = yield* read(sampler.output)
        const times = Float32Array.from({ length: input.count }, (_, item) => input.value(item, 0))
        const values = Float32Array.from({ length: output.count * output.size }, (_, at) =>
          output.value(Math.floor(at / output.size), at % output.size),
        )
        duration = Math.max(duration, times.at(-1) ?? 0)
        tracks.push({
          bone: channel.target.node,
          path,
          times,
          values,
          interpolation: sampler.interpolation ?? "LINEAR",
        })
      }
      clips[animation.name ?? `clip ${index}`] = { duration, tracks }
    }
    const skin: Skin = { joints, weights, bones, jointBones, inverseBind: Float32Array.from(inverseBind), clips }
    return skin
  })

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length))

/**
 * A mesh from a binary glTF file, a GLB: its JSON and its one binary buffer, in one file.
 *
 * @category mesh files
 */
export const glb = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "glTF") {
    return yield* spaceError(new InvalidGltfError({ issue: "This isn't a GLB: it doesn't start with glTF" }))
  }
  const jsonLength = view.getUint32(12, true)
  if (ascii(bytes, 16, 4) !== "JSON" || 20 + jsonLength > bytes.length) {
    return yield* spaceError(new InvalidGltfError({ issue: "The GLB's first chunk isn't its JSON" }))
  }
  const json = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))
  const binaryAt = 20 + jsonLength
  const binary =
    binaryAt + 8 <= bytes.length && ascii(bytes, binaryAt + 4, 3) === "BIN"
      ? bytes.subarray(binaryAt + 8, binaryAt + 8 + view.getUint32(binaryAt, true))
      : new Uint8Array()
  const document = yield* decodeGltf(json).pipe(
    Effect.mapError(({ message }) =>
      spaceError(new InvalidGltfError({ issue: `The GLB's JSON isn't glTF: ${message}` })),
    ),
  )
  return yield* parse("gltf", () =>
    fromGltf(
      document,
      document.buffers.map(() => binary),
    ),
  )
})

const notEmbedded = (uri: string) =>
  Effect.fail(spaceError(new InvalidGltfError({ issue: `The glTF's buffer "${uri}" isn't embedded` })))

/**
 * A mesh from a glTF file's JSON. Its buffers are embedded as data URIs, or `buffer` reads the
 * ones it names by URI, such as a `.bin` beside it, and may fail with errors of its own.
 *
 * @category mesh files
 */
export const gltf = Effect.fnUntraced(function* <E = never, R = never>(
  json: string,
  buffer?: (uri: string) => Effect.Effect<Uint8Array, E, R>,
) {
  const document = yield* decodeGltf(json).pipe(
    Effect.mapError(({ message }) => spaceError(new InvalidGltfError({ issue: `This JSON isn't glTF: ${message}` }))),
  )
  const buffers = yield* Effect.forEach(document.buffers, ({ uri }): Effect.Effect<Uint8Array, SpaceError | E, R> => {
    if (uri === undefined) return Effect.succeed(new Uint8Array())
    const embedded = /^data:[^,]*;base64,(.*)$/.exec(uri)
    if (embedded === null) return buffer === undefined ? notEmbedded(uri) : buffer(uri)
    const decoded = Base64.decode(embedded[1] ?? "")
    return decoded._tag === "Success"
      ? Effect.succeed(decoded.success)
      : Effect.fail(spaceError(new InvalidGltfError({ issue: "An embedded glTF buffer isn't base64" })))
  })
  return yield* parse("gltf", () => fromGltf(document, buffers))
})

/**
 * A mesh made `size` units across its longest side, centered on the y axis, and standing on the
 * ground at y = 0: models come in any size, and this is the one to place them by.
 *
 * @category meshes
 */
export const fit = (mesh: Mesh, { size = 1 }: { readonly size?: number } = {}): Mesh => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < mesh.positions.length; index++) {
    const axis = index % 3
    low[axis] = Math.min(low[axis] ?? 0, mesh.positions[index] ?? 0)
    high[axis] = Math.max(high[axis] ?? 0, mesh.positions[index] ?? 0)
  }
  const extent = Math.max(...[0, 1, 2].map((axis) => (high[axis] ?? 0) - (low[axis] ?? 0)))
  const factor = extent > 0 ? size / extent : 1
  const shift = [((low[0] ?? 0) + (high[0] ?? 0)) / 2, low[1] ?? 0, ((low[2] ?? 0) + (high[2] ?? 0)) / 2]
  // A skinned mesh's vertices are where its skeleton expects them: it's moved after it's bent.
  if (mesh.skin !== undefined) {
    const [x = 0, y = 0, z = 0] = shift
    return { ...mesh, placed: [factor, 0, 0, -x * factor, 0, factor, 0, -y * factor, 0, 0, factor, -z * factor] }
  }
  return { ...mesh, positions: mesh.positions.map((value, index) => (value - (shift[index % 3] ?? 0)) * factor) }
}

/**
 * A mesh in a file, read when its source gets ready: OBJ, glTF or GLB, by its extension.
 *
 * @category mesh files
 */
export interface MeshFile {
  readonly kind: "file"
  readonly path: string | URL
  /** Fits it to this size, as `Space.fit` does. */
  readonly size?: number
}

/**
 * A mesh from an `.obj`, `.gltf` or `.glb` file, made `size` across when it says.
 *
 * @category mesh files
 */
export const file = (path: string | URL, options: { readonly size?: number } = {}): MeshFile => ({
  kind: "file",
  path,
  ...options,
})

/**
 * Text as a solid, made when its source gets ready: the outlines of a font's glyphs, filled and
 * walled.
 *
 * @category meshes
 */
export interface TextShape {
  readonly kind: "text"
  readonly text: string
  readonly font: string | URL
  readonly depth?: number
  readonly spacing?: number
}

/**
 * `text` in 3D, from the outlines of a font file: filled front and back, walled round, `depth`
 * deep, 0.2 by default. A unit an em, its baseline at y = 0, centered across; `spacing` adds that
 * much between letters, in ems. Titles that stand in the world, cast shadows and shine.
 *
 * @category meshes
 */
export const text = (
  text: string,
  options: { readonly font: string | URL; readonly depth?: number; readonly spacing?: number },
): TextShape => ({ kind: "text", text, ...options })

const shapeText = Effect.fnUntraced(function* (source: string, shape: TextShape) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const location =
    typeof shape.font === "string"
      ? path.resolve(shape.font)
      : yield* path
          .fromFileUrl(shape.font)
          .pipe(Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: String(shape.font), cause }))))
  const font = yield* fs
    .readFile(location)
    .pipe(Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: location, cause }))))
  return yield* Gpu.textMesh(source, font, shape.text, shape.depth ?? 0.2, shape.spacing ?? 0)
})

/** Reads a mesh file, and the buffers a glTF names beside it. */
const load = Effect.fnUntraced(function* (reference: MeshFile) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const location =
    typeof reference.path === "string"
      ? path.resolve(reference.path)
      : yield* path
          .fromFileUrl(reference.path)
          .pipe(
            Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: String(reference.path), cause }))),
          )
  const readFile = (file: string) =>
    fs.readFile(file).pipe(Effect.mapError((cause) => spaceError(new MeshUnreadableError({ path: file, cause }))))
  const extension = path.extname(location).toLowerCase()
  const bytes = yield* readFile(location)
  const mesh =
    extension === ".obj"
      ? yield* obj(new TextDecoder().decode(bytes))
      : extension === ".glb"
        ? yield* glb(bytes)
        : extension === ".gltf"
          ? yield* gltf(new TextDecoder().decode(bytes), (uri) =>
              readFile(path.join(path.dirname(location), decodeURIComponent(uri))),
            )
          : yield* spaceError(new UnknownMeshFormatError({ path: location }))
  return reference.size === undefined ? mesh : fit(mesh, { size: reference.size })
})

// Textures: pictures painted over meshes by their texture coordinates.

/**
 * A picture to paint meshes with: straight RGBA, `width` by `height`, row by row from the top.
 * Make one in code, or read one from a file with `Space.image`. Its clear parts are holes.
 *
 * @category textures
 */
export interface Texture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
  /** `smooth` blends neighboring texels, the default; `pixelated` keeps them square, for pixel art. */
  readonly sampling?: "smooth" | "pixelated"
}

/**
 * A picture in a file, read when its source gets ready: PNG, JPEG, WebP or GIF, decoded with
 * FFmpeg.
 *
 * @category textures
 */
export interface ImageFile {
  readonly kind: "image"
  readonly path: string | URL
  readonly sampling?: "smooth" | "pixelated"
}

/**
 * A texture from an image file, `pixelated` to keep its pixels square.
 *
 * @category textures
 */
export const image = (path: string | URL, options: { readonly sampling?: "smooth" | "pixelated" } = {}): ImageFile => ({
  kind: "image",
  path,
  ...options,
})

const Probe = Schema.fromJsonString(
  Schema.Struct({ streams: Schema.NonEmptyArray(Schema.Struct({ width: Schema.Int, height: Schema.Int })) }),
)
const decodeProbe = Schema.decodeUnknownEffect(Probe)
const toJson = Schema.decodeUnknownSync(Schema.Json)

/** Reads an image file into a texture: its size from ffprobe, its pixels from FFmpeg as raw RGBA. */
const decodeImage = Effect.fnUntraced(function* (reference: ImageFile) {
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const file =
    typeof reference.path === "string"
      ? path.resolve(reference.path)
      : yield* path
          .fromFileUrl(reference.path)
          .pipe(
            Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: String(reference.path), cause }))),
          )
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    spaceError(new FfmpegUnavailableError({ tool, cause }))
  const probed = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(
      Effect.mapError(unavailable("ffprobe")),
      Effect.flatMap((json) =>
        decodeProbe(json).pipe(
          Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: file, cause }))),
        ),
      ),
    )
  const [{ width, height }] = probed.streams
  const bytes = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-i",
          file,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-",
        ]),
      )
      const [chunks, exitCode] = yield* Effect.all([Stream.runCollect(handle.stdout), handle.exitCode], {
        concurrency: 2,
      }).pipe(Effect.mapError(unavailable("ffmpeg")))
      if (exitCode !== 0) return yield* spaceError(new TextureDecodeError({ path: file, exitCode }))
      const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
      let offset = 0
      for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.length
      }
      return joined
    }),
  ).pipe(Effect.mapError((cause) => (Schema.is(SpaceError)(cause) ? cause : unavailable("ffmpeg")(cause))))
  if (bytes.length !== width * height * 4) {
    return yield* spaceError(new TextureSizeError({ path: file, bytes: bytes.length, expected: width * height * 4 }))
  }
  const texture: Texture = {
    width,
    height,
    rgba: bytes,
    ...(reference.sampling === undefined ? {} : { sampling: reference.sampling }),
  }
  return texture
})

// The world: a camera, a light and the things in it, as data a frame holds.

const Vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * Where the camera is, what it looks at, and how it projects: `orthographic`, showing `height`
 * world units from the bottom of the picture to the top, so far things are as big as near ones,
 * or `perspective`, with a vertical field of view of `fov` degrees.
 *
 * @category worlds
 */
export const Camera = Schema.Struct({
  position: Vector,
  /** What it looks at: the origin by default. */
  target: Schema.optionalKey(Vector),
  /** Which way is up in the picture: +y by default. */
  up: Schema.optionalKey(Vector),
  projection: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("orthographic"), height: Positive }),
    Schema.Struct({
      kind: Schema.Literal("perspective"),
      fov: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 179 })),
    }),
  ]),
  /**
   * Depth of field: what's `distance` in front of the camera is sharp, the target's distance by
   * default, and the rest blurs the farther it is from there. `blur` is how wide the blur of
   * something infinitely far away is, as a share of the picture's height: 0.01 is a soft
   * background, 0.03 a portrait's. Things nearer than the focus blur faster.
   */
  focus: Schema.optionalKey(Schema.Struct({ distance: Schema.optionalKey(Positive), blur: Positive })),
})
export type Camera = typeof Camera.Type

/**
 * Light from one direction, the way the sun's comes, plus `ambient` light from everywhere: from
 * the `sky` above and the `ground` below, which can each be colored.
 *
 * @category worlds
 */
export const Light = Schema.Struct({
  /** Where the light comes from, as a direction from the world toward it. */
  direction: Vector,
  /** The share of light every surface gets whichever way it faces: 0.3 by default. */
  ambient: Schema.optionalKey(Share),
  /** The sunlight's color: white by default. */
  color: Schema.optionalKey(Color),
  /** The color of the ambient light that comes from above: white by default. */
  sky: Schema.optionalKey(Color),
  /** The color of the ambient light that comes from below: the sky's by default. */
  ground: Schema.optionalKey(Color),
  /**
   * Things cast shadows where they block the sunlight. `softness` is how far a shadow's edge
   * spreads, in world units: 0.05 by default, 0 for a hard edge.
   */
  shadow: Schema.optionalKey(Schema.Struct({ softness: Schema.optionalKey(NonNegative) })),
})
export type Light = typeof Light.Type

const placed = {
  position: Schema.optionalKey(Vector),
  /** Turns in degrees around x, then y, then z. */
  rotation: Schema.optionalKey(Vector),
  /** One factor for every axis, or one each. */
  scale: Schema.optionalKey(Schema.Union([Schema.Finite, Vector])),
}

/**
 * What a thing is made of. Without a material it's matte, as chalk or clay; with one it shines,
 * and reflects the sky around it, sharp when smooth and soft when rough.
 *
 * @category worlds
 */
export const Material = Schema.Struct({
  /** How rough its surface is, from 0, a mirror, to 1, chalk: 0.5 by default. */
  roughness: Schema.optionalKey(Share),
  /** How much of a metal it is, from 0 to 1: metal reflects in its own color. 0 by default. */
  metalness: Schema.optionalKey(Share),
  /** How much it glows in its own color, lit or not: 0 by default. Above 1 it blooms, with `bloom`. */
  emission: Schema.optionalKey(NonNegative),
  /**
   * How much of what's behind it it hides, from 0 to 1: below 1 it's glass, drawn over what's
   * behind it, more opaque seen at a glancing angle, as glass and water are. 1 by default.
   */
  opacity: Schema.optionalKey(Share),
  /** Toon shading: light in this many bands instead of smoothly, and hard highlights. */
  toon: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))),
  /**
   * Shows its color and texture as they are, whatever the light: no sun, lamps, shading,
   * reflections or darker corners, though fog still veils it with distance. A screen showing a
   * scene, a sign, a sprite, a backdrop. `emission` still makes it glow on top.
   */
  unlit: Schema.optionalKey(Schema.Boolean),
})
export type Material = typeof Material.Type

/**
 * One thing in the world: a mesh by name, placed, turned, sized and colored.
 *
 * @category worlds
 */
export const Thing = Schema.Struct({
  mesh: Schema.NonEmptyString,
  ...placed,
  color: Color,
  /**
   * A texture by name, painted over the mesh by its texture coordinates and tinted by `color`:
   * one the source holds, or one of the frame's own, an `h.texture` inside the `h.pixels`.
   */
  texture: Schema.optionalKey(Schema.NonEmptyString),
  /** Whether it casts a shadow when the lights cast them: true by default. A floor needn't. */
  shadow: Schema.optionalKey(Schema.Boolean),
  material: Schema.optionalKey(Material),
  /**
   * For a mesh with a skin: the clip its skeleton plays, by name, and how far into it, in
   * seconds; it loops. Without it the mesh stands as it was bound.
   */
  animation: Schema.optionalKey(Schema.Struct({ clip: Schema.NonEmptyString, time: Schema.Finite })),
})
/**
 * One thing in a world drawn by a source whose meshes are `Names`: `Space.Thing<"cow" | "floor">`
 * names one of them, and any other name doesn't compile. Without `Names`, any name.
 */
export type Thing<Names extends string = string> = Omit<typeof Thing.Type, "mesh"> & { readonly mesh: Names }

/**
 * Things placed together: moved, turned and sized as one, each inside it placed relative to it.
 * A character whose arms swing from its shoulders is a group of a body and two arms, each arm a
 * group turned at the shoulder.
 *
 * @category worlds
 */
export interface Group<Names extends string = string> {
  readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
  readonly position?: Vec3
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
}

export const Group: Schema.Codec<Group> = Schema.Struct({
  things: Schema.Array(Schema.Union([Thing, Schema.suspend((): Schema.Codec<Group> => Group)])),
  ...placed,
})

/**
 * A light that shines every way from a point, as a bulb does, as far as `range`.
 *
 * @category worlds
 */
export const PointLight = Schema.Struct({
  kind: Schema.Literal("point"),
  position: Vector,
  color: Color,
  /** How bright it is: 1 by default, as bright as its color. */
  intensity: Schema.optionalKey(NonNegative),
  /** How far it reaches, fading to nothing there. */
  range: Positive,
})

/**
 * A light that shines from a point toward `target` in a cone `angle` degrees wide, as a stage
 * light does, its edge as soft as `softness`; it casts shadows when `shadow` says.
 *
 * @category worlds
 */
export const SpotLight = Schema.Struct({
  kind: Schema.Literal("spot"),
  position: Vector,
  /** What it points at: the origin by default. */
  target: Schema.optionalKey(Vector),
  color: Color,
  intensity: Schema.optionalKey(NonNegative),
  range: Positive,
  angle: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 170 })),
  /** The share of the cone its edge fades over: 0.2 by default. */
  softness: Schema.optionalKey(Share),
  shadow: Schema.optionalKey(Schema.Boolean),
})

/**
 * What a 3D source draws each frame.
 *
 * @category worlds
 */
export const World = Schema.Struct({
  camera: Camera,
  light: Schema.optionalKey(Light),
  things: Schema.Array(Schema.Union([Thing, Group])),
  /** Paints what no thing covers; clear by default. */
  background: Schema.optionalKey(Color),
  /** Draws each pixel from this many samples a side and averages them, for smooth edges: 1 by default. */
  samples: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  /**
   * Things fade into `color` with distance from the camera: not at all up to `near`, wholly past
   * `far`. Make the background the same color and the world goes on into a haze.
   */
  fog: Schema.optionalKey(
    Schema.Struct({
      color: Color,
      near: NonNegative,
      far: Positive,
      /** Fog that lies low: whole up to `base`, thinning above it, the faster the greater `falloff`. */
      height: Schema.optionalKey(Schema.Struct({ base: Schema.Finite, falloff: Positive })),
    }).check(Schema.makeFilter((fog) => fog.far > fog.near || "Fog's far must be beyond its near")),
  ),
  /**
   * Ambient occlusion: surfaces darken where other things crowd them, within `radius` world
   * units: in corners, under arms, where a thing stands on the ground. `strength` is how much,
   * 1 by default.
   */
  occlusion: Schema.optionalKey(Schema.Struct({ radius: Positive, strength: Schema.optionalKey(Share) })),
  /** Lamps besides the sun: points and spots, each its own color. */
  lights: Schema.optionalKey(Schema.Array(Schema.Union([PointLight, SpotLight]))),
  /**
   * A sky drawn where nothing covers: `zenith` overhead, `horizon` at the horizon, `ground` below
   * it, and the sun, where the light comes from, `size` degrees across with a `glow` round it. It
   * lights things from everywhere instead of the light's `sky` and `ground`, and shines in them.
   */
  sky: Schema.optionalKey(
    Schema.Struct({
      zenith: Schema.optionalKey(Color),
      horizon: Schema.optionalKey(Color),
      ground: Schema.optionalKey(Color),
      sun: Schema.optionalKey(
        Schema.Struct({ size: Schema.optionalKey(Positive), glow: Schema.optionalKey(NonNegative) }),
      ),
    }),
  ),
  /** What's brighter than `threshold` glows, `radius` pixels round, by `strength`. */
  bloom: Schema.optionalKey(
    Schema.Struct({
      strength: Schema.optionalKey(NonNegative),
      threshold: Schema.optionalKey(NonNegative),
      radius: Schema.optionalKey(Positive),
    }),
  ),
  /**
   * Lines `width` pixels wide where things end, where depth jumps by more than a share `depth`
   * of itself, and where surfaces turn by more than `normal`: a drawn look, with `toon` materials.
   */
  outline: Schema.optionalKey(
    Schema.Struct({
      color: Schema.optionalKey(Color),
      width: Schema.optionalKey(Positive),
      depth: Schema.optionalKey(Positive),
      normal: Schema.optionalKey(Positive),
    }),
  ),
  /** Rays of sunlight through the gaps between things, as strong as `strength`, fading by `decay`. */
  rays: Schema.optionalKey(
    Schema.Struct({ strength: Schema.optionalKey(NonNegative), decay: Schema.optionalKey(Share) }),
  ),
})
/**
 * A world for a source whose meshes are `Names`, as its `with` takes it: `Space.World<"cow">`.
 * Without `Names`, a world of any meshes, which a source whose meshes have names doesn't take.
 */
export type World<Names extends string = string> = Omit<typeof World.Type, "things"> & {
  readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
}

/**
 * A world seen at several moments, averaged into one picture: what moves blurs along its path.
 *
 * @category motion blur
 */
export const Exposures = Schema.Struct({ exposures: Schema.NonEmptyArray(World) })
/** A world for a source whose meshes are `Names`, seen at several moments. */
export interface Exposures<Names extends string = string> {
  readonly exposures: readonly [World<Names>, ...Array<World<Names>>]
}

/**
 * The names of a 3D source's meshes, for a world or a thing built apart from its `with`:
 * `const cow: Space.Thing<Space.MeshName<typeof Farm>> = { mesh: "cow", color: "#FFFFFF" }`.
 * `Space.Thing<"cow">` fits every source with a `cow`; a plain `Space.Thing` names any mesh, which
 * a source with names refuses. Meshes made in a loop go in a record typed by its keys,
 * `Record<"c" | "o", Space.Mesh>`: a `Record<string, Space.Mesh>` spread into `meshes` loses its
 * names. `never` for a source that doesn't draw worlds.
 *
 * @category type-level
 */
export type MeshName<S> =
  S extends Pixels.Source<World<infer Names> | Exposures<infer Names>, infer _R, infer _E> ? Names : never

/**
 * Motion blur: the world as a camera sees it with its shutter open for `open` of a frame, half by
 * default. `world` is asked for the world at `samples` moments, 8 by default, each as an offset in
 * frames from the frame's own moment, from `-open / 2` to `open / 2`; the source averages them.
 *
 * ```ts
 * import { Space, Video } from "corte"
 *
 * const Fan = Space.source("Fan", { meshes: { blade: Space.box({ width: 3, height: 0.2, depth: 0.4 }) } })
 *
 * // The blade at any moment, in frames: 30 degrees a frame is fast enough to blur.
 * const worldAt = (frame: number): Space.World<Space.MeshName<typeof Fan>> => ({
 *   camera: { position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } },
 *   things: [{ mesh: "blade", color: "#FF6443", rotation: [0, 0, frame * 30] }],
 * })
 *
 * const Spinning = Video.view({
 *   name: "Spinning",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.pixels
 *       .source(Fan.with(Space.shutter({ samples: 8 }, (offset) => worldAt(h.reads.time.frame + offset))))
 *       .geometry({ x: 0, y: 0, width: 1920, height: 1080 }),
 * })
 * ```
 *
 * @category motion blur
 */
export const shutter = <Names extends string = string>(
  { samples = 8, open = 0.5 }: { readonly samples?: number; readonly open?: number },
  world: (offset: number) => World<Names>,
): Exposures<Names> => {
  const count = Math.max(1, Math.round(samples))
  const at = (index: number) => world(open * ((index + 0.5) / count - 0.5))
  return { exposures: [at(0), ...Array.from({ length: count - 1 }, (_, index) => at(index + 1))] }
}

/**
 * Where something is in its group: moved, turned and sized, as a thing or a group is.
 *
 * @category worlds
 */
export interface Placement {
  readonly position?: Vec3
  /** Turns in degrees around x, then y, then z. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
}

/**
 * Where a thing's own points land in the world, placed as the source places it: by the thing,
 * then by each group round it. `placements` go from the outermost group in to the thing, as the
 * world nests them; pass the things and groups themselves. Points of a mesh in, points of the
 * world out, to project or to measure: lines drawn over a model's edges, a label on its nose.
 *
 * ```ts
 * import { Space } from "corte"
 *
 * const camera: Space.Camera = { position: [0, 2, 10], projection: { kind: "perspective", fov: 35 } }
 * const cow: Space.Thing = { mesh: "cow", color: "#FFFFFF", position: [1, 0, 0], rotation: [0, 90, 0] }
 * const herd: Space.Group = { position: [-3, 0, 0], things: [cow] }
 *
 * // Where the cow's nose, a point of its mesh, lands in a 1920 by 1080 picture: to put a label on it.
 * const toWorld = Space.placement([herd, cow])
 * const nose = Space.project(camera, { x: 0, y: 0, width: 1920, height: 1080 }, toWorld([0, 1.1, -0.8]))
 * ```
 *
 * @category projection
 */
export const placement = (placements: ReadonlyArray<Placement>): ((point: Vec3) => Vec3) => {
  const matrix = placements.reduce<M.Affine>((outer, inner) => M.compose(outer, M.affine(inner)), M.identity)
  const m = (index: number) => matrix[index] ?? 0
  return ([x, y, z]) => [
    m(0) * x + m(1) * y + m(2) * z + m(3),
    m(4) * x + m(5) * y + m(6) * z + m(7),
    m(8) * x + m(9) * y + m(10) * z + m(11),
  ]
}

/**
 * Where a point of the world lands in a box the world is drawn in: its x and y in the box's own
 * coordinates, and its depth, the distance in front of the camera. Nothing for a point behind a
 * perspective camera. Labels, captions and 2D shapes follow 3D things with it.
 *
 * @category projection
 */
export const project = (
  camera: Camera,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  point: readonly [number, number, number],
): { readonly x: number; readonly y: number; readonly depth: number } | undefined => {
  const view = M.viewOf(camera)
  const relative = subtract(point, view.eye)
  const [vx, vy, vz] = [dot(relative, view.right), dot(relative, view.up), dot(relative, view.forward)]
  if (view.perspective && vz <= 1e-6) return undefined
  const factor = view.perspective ? (view.scale * box.height) / vz : view.scale * box.height
  return { x: box.x + box.width / 2 + vx * factor, y: box.y + box.height / 2 - vy * factor, depth: vz }
}

/**
 * A source of pixels that draws a 3D world of these meshes, by name: made in TypeScript, or read
 * from files with `Space.file` when the composition's assets load, and textures to paint them
 * with, made in code or read with `Space.image`. Declare it in the composition's
 * `assets.sources` and show a world with `h.pixels.source(Table.with(world)).geometry(box)`; give it
 * `Space.shutter`'s exposures instead for motion blur.
 *
 * ```ts
 * import { Space, Video } from "corte"
 *
 * const Table = Space.source("Table", {
 *   meshes: {
 *     top: Space.box({ width: 4, height: 0.2, depth: 4 }),
 *     cow: Space.file(new URL("./spot.obj", import.meta.url), { size: 1 }),
 *   },
 *   textures: { wood: Space.image(new URL("./wood.jpg", import.meta.url)) },
 * })
 *
 * // A cow turning on a wooden table.
 * const Still = Video.view({
 *   name: "Still",
 *   reads: { time: Video.Time },
 *   view: (h) =>
 *     h.pixels
 *       .source(
 *         Table.with({
 *           camera: { position: [0, 4, 8], projection: { kind: "perspective", fov: 35 } },
 *           things: [
 *             { mesh: "top", color: "#FFFFFF", texture: "wood" },
 *             { mesh: "cow", color: "#FFFFFF", position: [0, 0.1, 0], rotation: [0, h.reads.time.frame * 2, 0] },
 *           ],
 *         }),
 *       )
 *       .geometry({ x: 0, y: 0, width: 1920, height: 1080 }),
 * })
 * ```
 *
 * @category sources
 */
export const source = <const Names extends string>(
  name: string,
  {
    meshes,
    textures = {},
  }: {
    readonly meshes: Readonly<Record<Names, Mesh | MeshFile | TextShape>>
    readonly textures?: Readonly<Record<string, Texture | ImageFile>>
  },
): Pixels.Source<World<Names> | Exposures<Names>, Pixels.Gpu> => {
  const Params = Schema.Union([World, Exposures])
  const encode = Schema.encodeSync(Params)
  const decode = Schema.decodeUnknownEffect(Params)
  return {
    name,
    with: (value) => ({ source: name, params: toJson(encode(value)) }),
    prepare: Effect.gen(function* () {
      const loaded: Record<string, Mesh> = {}
      const parts: Readonly<Record<string, Mesh | MeshFile | TextShape>> = meshes
      for (const [key, mesh] of Object.entries(parts)) {
        const failed = (cause: SpaceError | Pixels.SourceError) =>
          Schema.is(Pixels.SourceError)(cause)
            ? cause
            : new Pixels.SourceError({ source: name, reason: new Pixels.PartUnreadableError({ part: key, cause }) })
        loaded[key] = !("kind" in mesh)
          ? mesh
          : mesh.kind === "file"
            ? yield* load(mesh).pipe(Effect.mapError(failed))
            : yield* shapeText(name, mesh).pipe(Effect.mapError(failed))
      }
      const pictures: Record<string, Texture> = {}
      for (const [key, texture] of Object.entries(textures)) {
        pictures[key] =
          "kind" in texture
            ? yield* decodeImage(texture).pipe(
                Effect.mapError(
                  (cause) =>
                    new Pixels.SourceError({
                      source: name,
                      reason: new Pixels.PartUnreadableError({ part: key, cause }),
                    }),
                ),
              )
            : texture
      }
      // A mesh's own picture, from its file, decoded as images are.
      const own: Record<string, Texture> = {}
      for (const [key, mesh] of Object.entries(loaded)) {
        if (mesh.image === undefined) continue
        const bytes = mesh.image
        own[key] = yield* Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem
            const path = yield* Path.Path
            const file = yield* fs.makeTempDirectoryScoped({ prefix: "corte-texture-" }).pipe(
              Effect.map((directory) => path.join(directory, "image")),
              Effect.tap((file) => fs.writeFile(file, bytes)),
              Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: `${key}'s texture`, cause }))),
            )
            return yield* decodeImage({ kind: "image", path: file })
          }),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new Pixels.SourceError({
                source: name,
                reason: new Pixels.PartUnreadableError({ part: `${key}'s texture`, cause }),
              }),
          ),
        )
      }
      const draw = yield* Gpu.stage(name, loaded, pictures, own)
      return {
        fill: (canvas, input, inputs = new Map()) =>
          decode(input).pipe(
            Effect.mapError(
              ({ message }) =>
                new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: message }) }),
            ),
            Effect.flatMap((shot) => draw(canvas, shot, inputs)),
          ),
      }
    }),
  }
}
