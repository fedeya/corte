import earcut from "earcut"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { Opaque as Color } from "./internal/color.ts"
import { FfmpegUnavailableError } from "./internal/ffmpeg.ts"
import { nativeSpaceBinders } from "./internal/gpu.ts"
import * as Sources from "./internal/sources.ts"
import {
  PartUnreadableError,
  InvalidPanoramaError,
  InvalidSurfacesError,
  InvalidTangentsError,
  MeshUnreadableError,
  SpaceError,
  TextureDecodeError,
  TextureRangeError,
  TextureSizeError,
  TextureUnreadableError,
} from "./internal/space-errors.ts"
import { load } from "./internal/mesh-files.ts"
import * as Gpu from "./internal/space-gpu.ts"
import * as M from "./internal/space-math.ts"
import { materialOver, runsOf, surfaceOf } from "./internal/space-surfaces.ts"
import * as Pixels from "./pixels.ts"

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
  /**
   * Colors of its own, three numbers from 0 to 1 a vertex, which a thing's `color` tints: linear
   * light, as glTF's are, so 0.5 is half the light, not a color named `#808080`, which is 0.22.
   */
  readonly colors?: Float32Array
  /**
   * Texture coordinates, two numbers a vertex: `u` across a texture from its left edge, `v` down
   * from its top, 0 to 1 across the whole of it and repeated past that. A thing with a `texture`
   * is painted by them. Every mesh Space makes has them; files have them when they say.
   */
  readonly uvs?: Float32Array
  /**
   * Tangents, four numbers a vertex, as glTF's `TANGENT` holds them: the direction its texture's
   * `u` grows along the surface, and 1 or -1, the side `v` grows to, crossed from the normal to
   * the tangent. A normal map tilts the surface's light by them. Read from glTF files that hold
   * them; without them, Space makes them from the texture coordinates as MikkTSpace does, the
   * tangents Blender and other bakers make normal maps against, so a mesh needs them only when
   * its normal map was baked against others.
   */
  readonly tangents?: Float32Array
  /**
   * Draws both sides of every triangle unless a material says otherwise: for meshes made
   * elsewhere, whose triangles may face either way or leave holes to look through. OBJ files' are,
   * and so are planes and open sweeps; a glTF file's parts say it in their own materials, as the
   * file's do, and a thing's `material` or `materials` say it over all of them.
   */
  readonly doubleSided?: boolean
  /**
   * What its triangles are made of, run by run: the first surface is its first `triangles`
   * triangles, the next the ones after them, and so on; triangles past the last surface have
   * nothing of their own. A glTF file's are read from its materials, a car's lacquered body apart
   * from its rubber tires, and `combine` keeps each part's.
   */
  readonly surfaces?: ReadonlyArray<Surface>
  /** A skeleton its vertices follow, as a model's character walks: read from glTF files. */
  readonly skin?: Skin
  /**
   * Where the mesh goes once its skin has bent it, a 3 by 4 matrix row by row: how a file's `size`
   * fits a skinned mesh without moving the vertices its skeleton expects.
   */
  readonly placed?: ReadonlyArray<number>
}

/**
 * A run of a mesh's triangles and what they're made of, as a glTF model's parts are: its body,
 * its tires, its glass. A thing's `material` goes over every surface's, field by field, and its
 * `materials` over the surfaces of one `name`. Its pictures are encoded as its file held them, a
 * PNG or a JPEG, and laid by the mesh's texture coordinates; without them they go unread.
 *
 * @category meshes
 */
export interface Surface {
  /** How many triangles it takes, after the ones the surfaces before it took. */
  readonly triangles: number
  /** What its file calls what it's made of, as `materials` names it: `"Tires"`, `"Paint"`. */
  readonly name?: string
  readonly material?: Material
  /**
   * The picture it's painted with, as a glTF material's base color texture holds it: a car's
   * body shows its own and its tires theirs. A thing with no `texture` of its own shows it.
   */
  readonly image?: Uint8Array
  /**
   * The color it glows in, as three numbers of linear light, as a glTF material's
   * `emissiveFactor` says: in place of its own color, as much as its material's `emission` says,
   * 1 when it says nothing. Its `glowMap`, when it has one, scales it pixel by pixel.
   */
  readonly glow?: Vec3
  /**
   * The colors it glows in pixel by pixel, as a glTF material's `emissiveTexture` holds them,
   * times `glow`, white without one: a helmet's lit visor, a dashboard's dials. Black doesn't
   * glow. It glows as much as its material's `emission` says, 1 when it says nothing.
   */
  readonly glowMap?: Uint8Array
  /**
   * How much clear coat it has pixel by pixel, as a glTF material's `clearcoatTexture` holds it:
   * its red, times its material's `coat.strength`. A thing whose `material` or `materials` say a
   * coat's `strength` sets it all over, and the picture's goes unread.
   */
  readonly coatMap?: Uint8Array
  /**
   * Its coat's roughness pixel by pixel, as a glTF material's `clearcoatRoughnessTexture` holds
   * it: its green, times its material's `coat.roughness`. A thing whose `material` or `materials`
   * say a coat's `roughness` sets it all over, and the picture's goes unread.
   */
  readonly coatRoughnessMap?: Uint8Array
  /**
   * What its picture's alpha does, as a glTF material's `alphaMode` says, a thing's own `texture`
   * included. `{ cutoff }`, from 0 to 1, cuts it out where its alpha is below it, as `"MASK"` and
   * its `alphaCutoff` do: a leaf's outline, a fence's gaps. `"blend"` lets light through where its
   * alpha is below 1, drawn over what's behind it as glass is, even at an `opacity` of 1, as
   * `"BLEND"` does: a window's painted frame and its pane in one picture, a decal's soft edge.
   * `"opaque"` reads no alpha at all, as `"OPAQUE"` does, so a picture whose alpha holds something
   * else makes no holes. `{ cutoff: 0.5 }` by default.
   */
  readonly alpha?: "opaque" | "blend" | { readonly cutoff: number }
  /**
   * Its roughness and metalness pixel by pixel, as a glTF material's metallic-roughness texture
   * holds them: a picture encoded as a PNG or a JPEG, painted by the mesh's texture coordinates,
   * whose green is the roughness and blue the metalness, times the material's own when it says
   * them. Rust on a bumper, worn paint. A thing whose `material` or `materials` say a roughness or
   * a metalness sets that one all over, and the picture's goes unread.
   */
  readonly finish?: Uint8Array
  /**
   * Its normal map, as a glTF material's `normalTexture` holds it: a picture encoded as a PNG or a
   * JPEG, laid by the mesh's texture coordinates, whose every pixel is a direction that tilts the
   * surface's light there, as `Thing.normalMap` says. Its material's `normalScale` says how much;
   * a thing with a `normalMap` of its own lays that one instead.
   */
  readonly normalMap?: Uint8Array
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

/** `vector`, square to the unit `axis`, turned `angle` radians round it. */
const turn = (vector: Vec3, axis: Vec3, angle: number): Vec3 =>
  plus(times(vector, Math.cos(angle)), times(cross(axis, vector), Math.sin(angle)))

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

/** `vector` reflected in the plane square to `across`. */
const reflect = (vector: Vec3, across: Vec3) =>
  subtract(vector, times(across, (2 * dot(across, vector)) / dot(across, across)))

/**
 * `profile` swept along `points`, sized by `widths`. The profile runs clockwise seen with the path
 * coming toward you, x to its right and y up: the way a texture's u runs round it seen from
 * outside, so the texture shows the right way round, with v along the path from its start.
 */
const sweepAlong = (
  profile: ReadonlyArray<readonly [number, number]>,
  options: {
    readonly points: ReadonlyArray<Vec3>
    readonly widths: (along: number) => number
    readonly up: Vec3 | undefined
    readonly repeat: readonly [number, number]
    readonly ends: Ends
  },
): Mesh => {
  const mesh = builder()
  const loop = options.ends.closed === true
  // The path, less any point that repeats the one before; a loop's last point needn't repeat its
  // first.
  const path: Array<Vec3> = []
  const apart = (a: Vec3, b: Vec3) => Math.hypot(...subtract(a, b)) > 1e-9
  for (const point of options.points) {
    const previous = path.at(-1)
    if (previous === undefined || apart(point, previous)) path.push(point)
  }
  const [first, last] = [path[0], path.at(-1)]
  if (loop && path.length > 1 && first !== undefined && last !== undefined && !apart(first, last)) {
    path.pop()
  }
  // A loop of two points has no way round: it's a straight piece, capped.
  const closed = loop && path.length > 2
  const capped = loop ? !closed : (options.ends.caps ?? true)
  const count = path.length
  const sides = profile.length
  if (count < 2 || sides < 3) return mesh.build()
  const pointAt = (index: number): Vec3 => path[index % count] ?? still

  // Where the path goes from each point to the next, and how far it has come at each point.
  const spans = closed ? count : count - 1
  const directions = Array.from({ length: spans }, (_, index) =>
    normalize(subtract(pointAt(index + 1), pointAt(index))),
  )
  const along = [0]
  for (let index = 0; index < spans; index++) {
    along.push((along[index] ?? 0) + Math.hypot(...subtract(pointAt(index + 1), pointAt(index))))
  }
  const total = along[spans] ?? 1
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
    const tangent = Math.hypot(...sum) > 1e-6 ? normalize(sum) : squareTo(into)
    return { tangent, bend: normalize(subtract(out, into)), stretch: 1 / Math.max(0.5, dot(tangent, out)) }
  })
  const tangentAt = (index: number): Vec3 => joints[index % count]?.tangent ?? ahead

  // The frame's top at the start: `up`, or +y, or +z where the path starts along it, made square
  // to the path; then carried point to point by two reflections (Wang, Jüttler, Zheng and Liu's
  // rotation-minimizing frames), which turn it no more than the path turns.
  const start = tangentAt(0)
  const hints: ReadonlyArray<Vec3> = [...(options.up === undefined ? [] : [normalize(options.up)]), [0, 1, 0], ahead]
  const square = hints
    .map((hint) => subtract(hint, times(start, dot(hint, start))))
    .find((hint) => Math.hypot(...hint) > 1e-6)
  const carried: Array<Vec3> = [normalize(square ?? [0, 1, 0])]
  for (let index = 0; index < spans; index++) {
    const [up = start, tangent, next] = [carried[index], tangentAt(index), tangentAt(index + 1)]
    const step = subtract(pointAt(index + 1), pointAt(index))
    const rest = subtract(next, reflect(tangent, step))
    const moved = dot(rest, rest) > 1e-12 ? reflect(reflect(up, step), rest) : reflect(up, step)
    carried.push(normalize(subtract(moved, times(next, dot(moved, next)))))
  }
  // Round a loop the frame comes back turned by however much the path twists; that turn is undone
  // a little at a time along the way, so the ends meet.
  const [home = start, back = home] = [carried[0], carried[count]]
  const twist = closed ? Math.atan2(dot(cross(home, back), start), dot(home, back)) : 0
  const ups = carried.map((up, index) => turn(up, tangentAt(index), (-twist * (along[index] ?? 0)) / total))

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

  // A ring of the profile at each point, and one more to close a loop, each with a copy of its
  // first vertex at its end: the seam, where the texture's edges meet.
  const rings = closed ? count + 1 : count
  const grid = Array.from({ length: rings }, (_, ring) => {
    const { up, right, joint } = frameAt(ring)
    const [bend, stretch] = [joint?.bend ?? still, joint?.stretch ?? 1]
    const width = widths[ring % count] ?? 0
    return Array.from({ length: sides + 1 }, (_, side) => {
      const [x = 0, y = 0] = profile[side % sides] ?? []
      const offset = plus(times(right, x), times(up, y))
      const mitered = plus(offset, times(bend, (stretch - 1) * dot(offset, bend)))
      const uv = [((round[side] ?? 0) / perimeter) * across, ((along[ring] ?? 0) / total) * down] as const
      return mesh.vertex(plus(pointAt(ring), times(mitered, width)), still, uv)
    })
  })

  // Each quad adds the cross of its diagonals to its four corners, so a vertex weighs the quads
  // round it alike and a straight tube's normals point straight out. A quad of no size, where a
  // profile point repeats, adds nothing and draws nothing: that's a sharp edge.
  const normals = mesh.normals
  const normalAt = (index: number): Vec3 => [
    normals[index * 3] ?? 0,
    normals[index * 3 + 1] ?? 0,
    normals[index * 3 + 2] ?? 0,
  ]
  const setNormal = (index: number, normal: Vec3) => normals.splice(index * 3, 3, ...normal)
  const face = (a: number, b: number, c: number) => {
    const [ab, ac] = [subtract(mesh.point(b), mesh.point(a)), subtract(mesh.point(c), mesh.point(a))]
    if (Math.hypot(...cross(ab, ac)) > 1e-9 * Math.hypot(...ab) * Math.hypot(...ac)) mesh.triangle(a, b, c)
  }
  for (let ring = 0; ring + 1 < rings; ring++) {
    for (let side = 0; side < sides; side++) {
      const [a = 0, b = 0, c = 0, d = 0] = [
        grid[ring]?.[side],
        grid[ring]?.[side + 1],
        grid[ring + 1]?.[side + 1],
        grid[ring + 1]?.[side],
      ]
      const normal = cross(subtract(mesh.point(d), mesh.point(b)), subtract(mesh.point(c), mesh.point(a)))
      for (const corner of [a, b, c, d]) setNormal(corner, plus(normalAt(corner), normal))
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
  if (closed) for (let side = 0; side <= sides; side++) share(grid[0]?.[side] ?? 0, grid[count]?.[side] ?? 0)
  // A vertex no quad of any size touches, as where the path is 0 wide twice running, faces the
  // way its profile does there.
  const facing = profile.map(([x, y], index) => {
    const [px = x, py = y] = profile[(index + sides - 1) % sides] ?? []
    const [nx = x, ny = y] = profile[(index + 1) % sides] ?? []
    const length = Math.hypot(nx - px, ny - py)
    return length > 0 ? ([(py - ny) / length, (nx - px) / length] as const) : ([0, 1] as const)
  })
  grid.forEach((vertices, ring) => {
    const { up, right } = frameAt(ring)
    vertices.forEach((vertex, side) => {
      const [x = 0, y = 1] = facing[side % sides] ?? []
      const normal = normalize(normalAt(vertex))
      setNormal(vertex, dot(normal, normal) > 0.5 ? normal : plus(times(right, x), times(up, y)))
    })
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
    const cap = outline.map((side) => {
      const [x = 0, y = 0] = profile[side] ?? []
      const u = mirrored ? (right - x) / wide : (x - left) / wide
      return mesh.vertex(mesh.point(grid[ring]?.[side] ?? 0), outward, [u, (top - y) / tall])
    })
    for (const [a, b, c] of pieces) mesh.triangle(cap[a] ?? 0, cap[b] ?? 0, cap[c] ?? 0, outward)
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
 * @category meshes
 */
export const tube = ({
  points,
  radius = 0.1,
  segments = 32,
  up,
  repeat = [1, 1],
  ...ends
}: {
  readonly points: ReadonlyArray<Vec3>
  /** One radius for all of it, or one for how far along it is, 0 to 1 by length: 0.1 by default. */
  readonly radius?: number | ((along: number) => number)
  /** How many steps round: 32 by default. */
  readonly segments?: number
  /** Where its top faces where it starts: +y, or +z where it starts upright. */
  readonly up?: Vec3
  /** How many times its texture shows round it and along it. */
  readonly repeat?: readonly [number, number]
} & Ends): Mesh => {
  const sides = Math.max(3, Math.round(segments))
  // Clockwise from the bottom, so the texture's middle runs along the top.
  const circle = Array.from({ length: sides }, (_, side) => {
    const angle = -Math.PI / 2 - (side / sides) * Math.PI * 2
    return [Math.cos(angle), Math.sin(angle)] as const
  })
  return sweepAlong(circle, { points, widths: widthsOf(radius), up, repeat, ends })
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
  points,
  shape,
  scale = 1,
  up,
  repeat = [1, 1],
  ...ends
}: {
  readonly points: ReadonlyArray<Vec3>
  readonly shape: ReadonlyArray<readonly [number, number]>
  /** One scale for all of it, or one for how far along it is, 0 to 1 by length: 1 by default. */
  readonly scale?: number | ((along: number) => number)
  /** Where the shape's +y faces where it starts: +y, or +z where it starts upright. */
  readonly up?: Vec3
  /** How many times its texture shows round it and along it. */
  readonly repeat?: readonly [number, number]
} & Ends): Mesh => sweepAlong(creased(clockwise(shape)), { points, widths: widthsOf(scale), up, repeat, ends })

/**
 * A part of a combined mesh: a mesh placed, turned, sized and colored as a thing is.
 *
 * @category meshes
 */
export interface Part {
  readonly mesh: Mesh
  readonly position?: Vec3
  /** Turns in degrees round x, then y, then z, as a thing's `rotation` turns. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** Its color, which its own colors are tinted by: white by default. */
  readonly color?: string
  /**
   * What it's made of, over what its mesh's surfaces are made of, field by field. A coat's
   * strength or roughness it says is the coat's, as a thing's is, which its surfaces' coat maps
   * no longer scale.
   */
  readonly material?: Material
  /**
   * The name of every surface it brings, over the names they had, as a thing's `materials` reach
   * it: `"Tires"`. However its mesh changes, the name stays on its triangles.
   */
  readonly name?: string
}

/**
 * Meshes put together into one, each part placed, colored and made of its own material: a
 * character built from boxes, a tree from a trunk and a crown, a car's lacquered body on rubber
 * wheels. One mesh draws as one thing, so a crowd of a thousand built from one costs a thousand
 * things, not a thousand times its parts, though a part of its own material is drawn apart.
 * Texture coordinates and its meshes' surfaces come along, their pictures and normal maps
 * included, and tangents when every part has its own. A part's surfaces that don't fit its mesh
 * come along as they are, so the source that draws the combination refuses it, counting the
 * combination's triangles, rather than drawing it with that part's surfaces dropped.
 *
 * @category meshes
 */
export const combine = (parts: ReadonlyArray<Part>): Mesh => {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const colors: Array<number> = []
  const uvs: Array<number> = []
  const tangents: Array<number> = []
  const triangles: Array<number> = []
  const surfaces: Array<Surface> = []
  // Drawn on both sides when every part's mesh is; otherwise each surface of one that is says so
  // in its material, unless its material says its own.
  const doubleSided = parts.length > 0 && parts.every(({ mesh }) => mesh.doubleSided === true)
  // Tangents come along when every part has its own; otherwise they're made for the whole.
  const ownTangents = parts.length > 0 && parts.every(({ mesh }) => mesh.tangents !== undefined)
  // Whether a part's surfaces don't fit its mesh: then they're kept, whatever they say.
  let broken = false
  for (const part of parts) {
    // Its mesh's surfaces, each under the part's own material and named by it. Surfaces that don't
    // fit their mesh come as they are, which drawing the combination refuses as it refuses the part.
    const runs = runsOf(part.mesh)
    broken ||= Result.isFailure(runs)
    const own = Result.isSuccess(runs) ? runs.success.map(surfaceOf) : (part.mesh.surfaces ?? [])
    const sides = part.mesh.doubleSided === true
    // A coat the part says is the coat, as a thing's is: not scaled by its surfaces' coat maps.
    const coat = part.material?.coat
    for (const { material: inner, ...whole } of own) {
      const { coatMap, coatRoughnessMap, ...surface } = whole
      const maps = {
        ...(coatMap === undefined || coat?.strength !== undefined ? {} : { coatMap }),
        ...(coatRoughnessMap === undefined || coat?.roughness !== undefined ? {} : { coatRoughnessMap }),
      }
      const said = materialOver(part.material, inner)
      const material = said?.doubleSided !== undefined || sides === doubleSided ? said : { ...said, doubleSided: sides }
      surfaces.push({
        ...surface,
        ...maps,
        ...(part.name === undefined ? {} : { name: part.name }),
        ...(material === undefined ? {} : { material }),
      })
    }
    const matrix = M.affine(part)
    const { normal, mirrored } = M.normalsOf(matrix)
    const m = (index: number) => matrix[index] ?? 0
    const k = (index: number) => normal[index] ?? 0
    const tint = M.linear(part.color ?? "#FFFFFF")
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
      if (ownTangents) {
        // A tangent lies along the surface, so it turns as its points do; mirrored, `v` goes the other way.
        const t = (k: number) => mesh.tangents?.[vertex * 4 + k] ?? 0
        tangents.push(
          ...normalize([
            m(0) * t(0) + m(1) * t(1) + m(2) * t(2),
            m(4) * t(0) + m(5) * t(1) + m(6) * t(2),
            m(8) * t(0) + m(9) * t(1) + m(10) * t(2),
          ]),
          mirrored ? -t(3) : t(3),
        )
      }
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
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    uvs: Float32Array.from(uvs),
    ...(ownTangents ? { tangents: Float32Array.from(tangents) } : {}),
    triangles: Uint32Array.from(triangles),
    ...(doubleSided ? { doubleSided } : {}),
    ...(broken || surfaces.some((surface) => Object.keys(surface).length > 1) ? { surfaces } : {}),
  }
}

// Meshes made elsewhere: OBJ and glTF files, read once when their source gets ready.

export {
  PartUnreadableError,
  InvalidPartError,
  GpuFailedError,
  InvalidGltfError,
  InvalidObjError,
  InvalidPanoramaError,
  InvalidSurfacesError,
  InvalidTangentsError,
  MeshUnreadableError,
  SpaceError,
  TextureDecodeError,
  TextureRangeError,
  TextureSizeError,
  TextureUnreadableError,
  UnknownMeshFormatError,
} from "./internal/space-errors.ts"
export { FfmpegUnavailableError } from "./internal/ffmpeg.ts"

const spaceError = (reason: SpaceError["reason"]) => new SpaceError({ reason })

/** The pictures a surface holds, and what an error that one can't be read calls it. */
const surfacePictures = [
  ["image", "texture"],
  ["finish", "finish"],
  ["normalMap", "normal map"],
  ["glowMap", "glow map"],
  ["coatMap", "coat map"],
  ["coatRoughnessMap", "coat roughness map"],
] as const satisfies ReadonlyArray<readonly [keyof Surface, string]>

/**
 * What's wrong with a mesh's surfaces, if anything: their count, a material that isn't one, a
 * glow that isn't a color, an alpha that isn't one, or a picture with no texture coordinates to be
 * laid by.
 */
const surfacesIssue = (mesh: Mesh): string | undefined => {
  const runs = runsOf(mesh)
  if (Result.isFailure(runs)) return runs.failure
  for (const [index, surface] of (mesh.surfaces ?? []).entries()) {
    const { material, glow, alpha } = surface
    if (material !== undefined) {
      const decoded = Schema.decodeResult(Material)(material)
      if (Result.isFailure(decoded)) return `Surface ${index}'s material is wrong: ${decoded.failure.message}`
    }
    if (glow !== undefined && (glow.length !== 3 || !glow.every((value) => Number.isFinite(value) && value >= 0))) {
      return `Surface ${index} glows in [${glow.join(", ")}]: it needs three numbers of linear light, 0 or more`
    }
    if (
      alpha !== undefined &&
      alpha !== "opaque" &&
      alpha !== "blend" &&
      !(typeof alpha === "object" && alpha !== null && alpha.cutoff >= 0 && alpha.cutoff <= 1)
    ) {
      return `Surface ${index}'s alpha is ${JSON.stringify(alpha)}: it needs "opaque", "blend", or { cutoff } from 0 to 1, below which it's cut out`
    }
    if (mesh.uvs === undefined) {
      for (const [field, what] of surfacePictures) {
        if (surface[field] !== undefined) {
          return `Surface ${index} has a ${what}, and its mesh has no uvs to lay it by`
        }
      }
    }
  }
  return undefined
}

/**
 * What's wrong with a mesh's tangents, if anything: four numbers a vertex, a direction and a side
 * of 1 or -1.
 */
const tangentsIssue = ({ tangents, positions, normals }: Mesh): string | undefined => {
  if (tangents === undefined) return undefined
  const vertices = positions.length / 3
  if (tangents.length !== vertices * 4) {
    return `Its tangents are ${tangents.length} numbers; its ${vertices} vertices need four each, x, y, z and a side of 1 or -1`
  }
  for (let vertex = 0; vertex < vertices; vertex++) {
    const t = (k: number) => tangents[vertex * 4 + k] ?? 0
    const n = (k: number) => normals[vertex * 3 + k] ?? 0
    if (!M.laysBy([t(0), t(1), t(2), t(3)], [n(0), n(1), n(2)])) {
      return `Vertex ${vertex}'s tangent is [${[0, 1, 2, 3].map(t).join(", ")}]: it needs a direction along the surface, the way its texture's u grows, not along its normal, and a side of 1 or -1. Leave tangents out to have them made`
    }
  }
  return undefined
}

/**
 * A mesh in a file, read when its source gets ready: OBJ, glTF or GLB, by its extension.
 *
 * @category mesh files
 */
export interface MeshFile {
  readonly kind: "file"
  readonly path: string | URL
  /**
   * Its longest side this many units, centered on the y axis and standing on the ground at y = 0:
   * models come in any size, and this is the one to place them by.
   */
  readonly size?: number | undefined
}

/**
 * A mesh from an `.obj`, `.gltf` or `.glb` file, made `size` across when it says.
 *
 * @category mesh files
 */
export const file = (path: string | URL, options: { readonly size?: number | undefined } = {}): MeshFile => ({
  kind: "file",
  path,
  ...options,
})

/**
 * A mesh file read into a mesh, for a film's own code to work with: to draw its triangles over it, or
 * a label on a point of it, where `Space.placement` puts it. Sized as `Space.file`'s `size` asks, the
 * way a source draws it, so its points land on what the source draws.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Effect } from "effect"
 *
 * const cow = Space.file(new URL("./spot.obj", import.meta.url), { size: 1.75 })
 *
 * // Her triangles, to draw over her where the source draws her.
 * export const triangles = Effect.map(Space.read(cow), (mesh) => mesh.triangles.length / 3)
 * ```
 *
 * @category mesh files
 */
export const read = (file: MeshFile): Effect.Effect<Mesh, SpaceError, FileSystem.FileSystem | Path.Path> => load(file)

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
 * FFmpeg; or, for one of a source's `panoramas`, also a Radiance HDR (`.hdr`) or an OpenEXR
 * (`.exr`), whose light brighter than white lights a world as it was taken. A texture refuses an
 * HDR or an EXR, which it would clip. `sampling` is a texture's: a panorama is always smooth.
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
  Schema.Struct({
    streams: Schema.NonEmptyArray(Schema.Struct({ width: Schema.Int, height: Schema.Int, codec_name: Schema.String })),
  }),
)
const decodeProbe = Schema.decodeUnknownEffect(Probe)
const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * An image file's first picture, as FFmpeg gives it in `format`, `bytes` a texel: its size and
 * codec from ffprobe, its pixels raw.
 */
const readImage = Effect.fnUntraced(function* (reference: ImageFile, format: "rgba" | "gbrpf32le", bytes: number) {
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
        "stream=width,height,codec_name",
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
  const [{ width, height, codec_name: codec }] = probed.streams
  const pixels = yield* Effect.scoped(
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
          format,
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
  if (pixels.length !== width * height * bytes) {
    return yield* spaceError(
      new TextureSizeError({ path: file, bytes: pixels.length, expected: width * height * bytes }),
    )
  }
  return { width, height, codec, pixels }
})

/** The codecs whose pictures hold light brighter than white, as it was: a panorama's, not a texture's. */
const highRange = new Set(["hdr", "exr"])

/** Reads an image file into a texture, its pixels as RGBA; an HDR or an EXR is refused, as it'd clip. */
const decodeImage = Effect.fnUntraced(function* (reference: ImageFile) {
  const { width, height, codec, pixels } = yield* readImage(reference, "rgba", 4)
  if (highRange.has(codec)) {
    return yield* spaceError(new TextureRangeError({ path: String(reference.path), codec }))
  }
  const texture: Texture = {
    width,
    height,
    rgba: pixels,
    ...(reference.sampling === undefined ? {} : { sampling: reference.sampling }),
  }
  return texture
})

/**
 * A picture of all round, for one of a source's `panoramas`, made in code: equirectangular, twice
 * as wide as it's high, of linear light, where 1 is white and more is brighter, three floats a
 * texel, red, green and blue, row by row from the top. Its middle column is what a camera on +z
 * looking at the origin sees past it, its left and right edges what's behind that camera, its top
 * row straight up. Read one from an HDR or an EXR file with `Space.image` instead. One that isn't
 * twice as wide as it's high, or whose `rgb` doesn't fill its size, fails its source as it gets
 * ready, with an `InvalidPanoramaError`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A dark studio with one long softbox overhead, four times as bright as white.
 * const [width, height] = [256, 128]
 * const rgb = new Float32Array(width * height * 3).fill(0.02)
 * for (let y = 0; y < 16; y++) rgb.fill(4, y * width * 3, (y + 1) * width * 3)
 * const studio: Space.Panorama = { width, height, rgb }
 *
 * export const Studio = Space.source("Studio", {
 *   meshes: { ball: Space.sphere() },
 *   panoramas: { studio },
 * })
 * ```
 *
 * @category textures
 */
export interface Panorama {
  readonly width: number
  readonly height: number
  readonly rgb: Float32Array
}

/** A texture's colors as linear light. */
const panoramaOf = ({ width, height, rgba }: Texture): Panorama => {
  const rgb = new Float32Array(width * height * 3)
  for (let texel = 0; texel < width * height; texel++) {
    for (let channel = 0; channel < 3; channel++) {
      rgb[texel * 3 + channel] = M.decoded((rgba[texel * 4 + channel] ?? 0) / 255)
    }
  }
  return { width, height, rgb }
}

/**
 * Reads an image file into a panorama of linear light: an HDR or EXR as it holds it, any other
 * picture's sRGB colors decoded. Its size and codec from ffprobe, its pixels from FFmpeg as
 * planar floats.
 */
const decodePanorama = Effect.fnUntraced(function* (reference: ImageFile) {
  const { width, height, codec, pixels } = yield* readImage(reference, "gbrpf32le", 12)
  const texels = width * height
  // Three planes, green, blue and red, each a float a texel, little-endian.
  const planes = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const linear = highRange.has(codec)
  const rgb = new Float32Array(texels * 3)
  for (let texel = 0; texel < texels; texel++) {
    const [g, b, r] = [0, 1, 2].map((plane) => planes.getFloat32((plane * texels + texel) * 4, true))
    ;[r, g, b].forEach((value = 0, channel) => {
      rgb[texel * 3 + channel] = linear ? value : M.decoded(Math.min(Math.max(value, 0), 1))
    })
  }
  const panorama: Panorama = { width, height, rgb }
  return panorama
})

/** What keeps a panorama from being all round, if anything. */
const panoramaIssue = ({ width, height, rgb }: Panorama): string | undefined =>
  !Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 1
    ? `A panorama's width and height are whole numbers of texels; this one is ${width} by ${height}`
    : width !== height * 2
      ? `A panorama is twice as wide as it's high, equirectangular, as HDRI sites give them; this one is ${width} by ${height}, so it would be drawn stretched`
      : rgb.length !== width * height * 3
        ? `A panorama ${width} by ${height} holds ${width * height * 3} floats, three a texel; this one holds ${rgb.length}`
        : undefined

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
   * background, 0.03 a portrait's. Things nearer than the focus blur faster. A blur of 0 is all
   * sharp, as no `focus` is, so a depth of field can ease down to none; one eased with an easing
   * that overshoots, such as `Easing.backOut` or a spring, goes below 0 on the way: hold it there with
   * `Math.max(0, blur)`.
   */
  focus: Schema.optionalKey(Schema.Struct({ distance: Schema.optionalKey(Positive), blur: NonNegative })),
})
export type Camera = typeof Camera.Type

/**
 * Light from one direction, the way the sun's comes, plus `ambient` light from everywhere: from
 * the `sky` above and the `ground` below, which can each be colored. A world without one has a
 * white sun from the upper left, in front, unless its sky is a panorama, which lights it alone.
 *
 * @category worlds
 */
export const Light = Schema.Struct({
  /** Where the light comes from, as a direction from the world toward it. */
  direction: Vector,
  /**
   * The share of light every surface gets whichever way it faces: 0.07 by default. It's light, so
   * a shadow on white shows brighter than its number: 0.07 as `#4B4B4B`, 0.2 as `#7C7C7C`. Under a
   * panorama sky there's none: the panorama lights at its own `strength`, and the sun at its whole,
   * so a world with a panorama sky refuses a light's `ambient`, `sky` or `ground`.
   */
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
  /**
   * Turns in degrees: first round x, then round y, then round z, each round the axes of the world
   * or of the group it's in, not its own turned ones. A positive turn is counterclockwise seen
   * from the axis's positive end, by the right hand: round x it carries +y toward +z, nodding a
   * thing's front down; round y +z toward +x, turning its front to the right of a camera on +z;
   * round z +x toward +y. Space is right-handed with +y up, and a mesh's front is its +z, so a
   * camera on +z looking at the origin sees things face it, +x to its right. `Space.along` and
   * `Space.between` work these out from directions and points. With a `target`, it turns it in
   * its own axes before it's faced there: `[90, 0, 0]` makes its +y the side that faces.
   */
  rotation: Schema.optionalKey(Vector),
  /** One factor for every axis, or one each. */
  scale: Schema.optionalKey(Schema.Union([Schema.Finite, Vector])),
  /**
   * A point of the world, not of its group, that its front, its +z, faces, as a camera's target
   * is: wherever its group moves and turns it, it looks there. Its `rotation` turns it in its own
   * axes first, and it keeps its group's size. A head that follows a fly, an arrow at its mark, a
   * car's nose along its track.
   */
  target: Schema.optionalKey(Vector),
  /**
   * With a `target`, which way its top, its +y, leans, as a direction of the world: +y by
   * default. Turn it to roll the thing round the way it faces: a car banking into a turn. Where it
   * lies along the way it faces, the thing turns the least it can from facing +z: facing straight
   * up, it lies on its back, its top to -z; straight down, on its face, its top to +z.
   */
  up: Schema.optionalKey(Vector),
}

/**
 * What a thing is made of. Without one, it's matte, as chalk or clay, unless its mesh's surfaces
 * say otherwise, as a glTF model's do. Given `roughness` or `metalness`, or below full `opacity`,
 * it shines, and reflects the sky around it, sharp when smooth and soft when rough; without them
 * it stays matte under its glow, toon bands or coat.
 *
 * @category worlds
 */
export const Material = Schema.Struct({
  /**
   * How rough its surface is, from 0, a mirror, to 1, chalk. Once it shines, 0.5 by default.
   */
  roughness: Schema.optionalKey(Share),
  /** How much of a metal it is, from 0 to 1: metal reflects in its own color. 0 by default. */
  metalness: Schema.optionalKey(Share),
  /**
   * A clear coat over it, as lacquer on a car's paint, varnish on wood or the gloss on a phone:
   * a smooth glint and a sharp reflection of the sky on top of whatever is under it, stronger at
   * a glancing angle, where it hides more of what's under it, its glow included. `roughness` is
   * the coat's own, 0.03 by default as in Blender; `strength`, from 0 to 1, how much coat there
   * is, 1 by default, and 0 as if there were none. Under a coat, a rough or matte surface still
   * looks rough or matte. An `unlit` thing has no coat.
   */
  coat: Schema.optionalKey(
    Schema.Struct({ roughness: Schema.optionalKey(Share), strength: Schema.optionalKey(Share) }),
  ),
  /**
   * How much it glows, lit or not: 0 by default, and 1 where its mesh's surface glows in a color
   * of its own, as a glTF model's lights do, at its `emissive_strength`. Above 1 it blooms, with
   * `bloom`. It glows in its own color, or in its surface's.
   */
  emission: Schema.optionalKey(NonNegative),
  /**
   * How much of what's behind it it hides, from 0 to 1: below 1 it's glass, drawn over what's
   * behind it, more opaque seen at a glancing angle, as glass and water are. 1 by default. A glTF
   * material that blends says its base color's alpha here.
   */
  opacity: Schema.optionalKey(Share),
  /**
   * Matte, as chalk or clay, whatever else says it shines: no glints and no reflections, its
   * roughness, metalness and finish unread. It's how a thing without a material is drawn, and
   * what takes a glTF model's part back to it: `materials: { Tires: { matte: true } }`. Its glow,
   * toon bands and coat stay, a coat a thing's `material` gives all of it included: take it off
   * with `coat: { strength: 0 }`. `false` takes back a `matte: true` under it, as `materials`
   * over a thing's `material`.
   */
  matte: Schema.optionalKey(Schema.Boolean),
  /** Toon shading: light in this many bands instead of smoothly, and hard highlights. */
  toon: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))),
  /**
   * Shows its color and texture as they are, whatever the light: no sun, lamps, shading,
   * reflections or darker corners, though fog still veils it with distance. A screen showing a
   * scene, a sign, a sprite, a backdrop. `emission` still makes it glow on top.
   */
  unlit: Schema.optionalKey(Schema.Boolean),
  /**
   * Draws both sides of its triangles, as a glTF material's `doubleSided` does: a leaf, a flag or
   * a sheet of paper seen from behind, or a model whose faces point the wrong way and show holes.
   * A side seen from behind is lit as a back side, its normals turned round, as glTF has it, so
   * a model whose triangles turn inward while its normals point out shows, but shaded from the
   * wrong side. `false` draws only the side they face, as a closed mesh needs, and skips the ones
   * turned away. As its mesh's `doubleSided` says by default: planes, open sweeps and OBJ files
   * both sides, other meshes one, and a glTF model's parts as their own materials say.
   */
  doubleSided: Schema.optionalKey(Schema.Boolean),
  /**
   * How much its normal map tilts its light, as a glTF normal map's `scale` and Blender's Normal
   * Map strength say: 1 by default, as the map was made; 0 flat, as if it had none; 2 twice as
   * deep. Below 0 it turns ridges into grooves. A glTF model's surfaces say their own, which this
   * goes over: `materials: { Visor: { normalScale: 0 } }` smooths a helmet's scratched visor. A
   * thing's own `normalMap` is as deep as the thing says, not as the file said for its own maps.
   */
  normalScale: Schema.optionalKey(Schema.Finite),
})
export type Material = typeof Material.Type

/**
 * One thing in the world: a mesh by name, placed, turned, sized and colored.
 *
 * Its mesh is sized by `scale` first, then turned by `rotation`, then moved to `position`. The
 * turns are degrees round x, then y, then z, each round the axes of the world or its group, and
 * each counterclockwise seen from the axis's positive end: round x, +y goes toward +z; round y, +z
 * toward +x; round z, +x toward +y. The world is right-handed, +y up; a mesh's front is its +z and
 * its top its +y, so a camera on +z looking at the origin sees an unturned thing face it, +x to
 * the camera's right, and `rotation: [0, 90, 0]` turns it to face +x.
 *
 * To face a point, give it a `target`, a point of the world, and it looks there wherever its group
 * carries it, its top toward `up`; `rotation` then turns it in its own axes first. To animate where
 * it looks, move the target. `Space.along(direction)` stands +y along a direction, and
 * `Space.between(a, b, width)` places a rod from `a` to `b`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A head on a body that turns as it walks: it follows the fly all the same.
 * export const walker = (heading: number, fly: Space.Vec3): Space.Group<"body" | "head"> => ({
 *   rotation: [0, heading, 0],
 *   things: [
 *     { mesh: "body", color: "#3C6E71" },
 *     { mesh: "head", position: [0, 1.6, 0], target: fly, color: "#F2C9A0" },
 *   ],
 * })
 *
 * // A cone, its tip along +y, pointing its tip at a mark: turned so its +y is its front, then faced.
 * export const pointer = (base: Space.Vec3, mark: Space.Vec3): Space.Thing<"cone"> => ({
 *   mesh: "cone",
 *   position: base,
 *   rotation: [90, 0, 0],
 *   target: mark,
 *   color: "#E8574A",
 * })
 * ```
 *
 * @category worlds
 */
export const Thing = Schema.Struct({
  mesh: Schema.NonEmptyString,
  ...placed,
  color: Color,
  /**
   * A texture by name, painted over the mesh by its texture coordinates and tinted by `color`:
   * one the source holds, or one of the frame's own, a named input of `h.pixels.source`.
   */
  texture: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * A normal map by name, laid over the mesh by its texture coordinates as `texture` is: one the
   * source holds in its `normalMaps`, or one of the frame's own, a named input of
   * `h.pixels.source`, for relief that moves, as ripples on water. It's the fine relief of a surface, its
   * weave, grain, scratches or brushing, as light falls on it, without the triangles to make it.
   * Each pixel is a direction, red across the picture, green up it and blue out of the surface, as
   * glTF, three.js and Blender's maps hold them: the flat blue of `#8080FF` leaves the surface as
   * it is. It shades the surface and its reflections, not its outline, its shadows or a clear coat
   * over it; `material.normalScale` says how much. It goes over the normal maps its mesh's surfaces
   * hold, as a glTF model's do, on every surface.
   */
  normalMap: Schema.optionalKey(Schema.NonEmptyString),
  /** Whether it casts a shadow when the lights cast them: true by default. A floor needn't. */
  shadow: Schema.optionalKey(Schema.Boolean),
  /**
   * What it's made of. A mesh whose surfaces say what they're made of, as a glTF model's do, is
   * drawn as they say; this goes over each of them, field by field: `{ metalness: 1 }` makes the
   * whole model metal and keeps each surface's roughness and coat.
   */
  material: Schema.optionalKey(Material),
  /**
   * What the surfaces of each name are made of, over what they say and over `material`, field by
   * field: `{ Tires: { matte: true } }` makes a car's tires rubber and leaves its paint alone.
   * What `material` says reaches them too unless this says it again: under a coat all over, the
   * tires' `coat: { strength: 0 }` takes it off. A name its mesh's surfaces don't have fails with
   * an `InvalidPartError` that lists the names they have. A glTF's names are its materials',
   * which `Space.read` lists before a frame is drawn; `combine` names a part's.
   *
   * ```ts
   * import { Space } from "corte-video"
   * import { Effect } from "effect"
   *
   * const car = Space.file(new URL("./car.glb", import.meta.url), { size: 4 })
   *
   * // Its parts' names, as `materials` takes them: "Paint", "Tires", "Glass".
   * export const parts = Effect.map(Space.read(car), (mesh) => new Set(mesh.surfaces?.flatMap(({ name }) => name ?? [])))
   * ```
   */
  materials: Schema.optionalKey(Schema.Record(Schema.String, Material)),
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
 * group turned at the shoulder. A group faces a `target` as a thing does: a head with its eyes,
 * following a fly.
 *
 * @category worlds
 */
export interface Group<Names extends string = string> {
  readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
  readonly position?: Vec3
  /** Turns in degrees round x, then y, then z, as a thing's `rotation` turns. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** A point of the world its +z faces, as a thing's `target` does. */
  readonly target?: Vec3
  /** With a `target`, which way its +y leans, as a thing's `up` does. */
  readonly up?: Vec3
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

const shown = {
  /**
   * Drawn where nothing covers: on by default. Turn it off to light the world with the sky and
   * show its `background` there instead, or nothing, to lay the world over a picture of your own.
   */
  shown: Schema.optionalKey(Schema.Boolean),
}

/** A sky from a panorama: its schema, for `Space.Sky`. */
const PanoramaSky = Schema.Struct({
  kind: Schema.Literal("panorama"),
  /** The name the source's `panoramas` give it. */
  panorama: Schema.NonEmptyString,
  /**
   * How bright it is, light and backdrop alike: 1 by default, as it was taken. Half dims both what
   * it lights and where it's drawn; to light at one strength and show another, hide it and lay a
   * picture of your own behind the world.
   */
  strength: Schema.optionalKey(NonNegative),
  /**
   * Turns it round, in degrees, as a thing's `rotation` does, its light, its reflections and where
   * it's drawn together: `[0, 90, 0]` brings what was to the right of a camera on +z in front of it.
   */
  rotation: Schema.optionalKey(Vector),
  /**
   * Blurs it where it's drawn, from 0, sharp, to 1, as a lens focused on what's near would: it
   * lights and shines in things as before.
   */
  blur: Schema.optionalKey(Share),
  ...shown,
})

/** A drawn sky: its schema, for `Space.Sky`. */
const GradientSky = Schema.Struct({
  kind: Schema.Literal("gradient"),
  /** The color overhead: `#5B8FE6` by default. */
  zenith: Schema.optionalKey(Color),
  /** The color at the horizon: `#D6E6FF` by default. */
  horizon: Schema.optionalKey(Color),
  /** The color below the horizon: `#9AA3AD` by default. */
  ground: Schema.optionalKey(Color),
  /** The sun, where the light comes from: `size` degrees across, 1.5 by default, and a `glow` round it. */
  sun: Schema.optionalKey(Schema.Struct({ size: Schema.optionalKey(Positive), glow: Schema.optionalKey(NonNegative) })),
  ...shown,
})

/**
 * What's all round a world, by its `kind`. It lights things from everywhere, shines in them, and
 * is drawn where nothing covers, unless it isn't `shown`.
 *
 * - `"gradient"`: drawn, from `zenith` overhead through `horizon` to `ground` below, with the sun
 *   where the light comes from. It lights things by the light's `ambient` share, colored by the
 *   light's `sky` and `ground`.
 * - `"panorama"`: one of the source's `panoramas`, by name, a picture of all round as a studio's,
 *   a room's or the sky's light was taken. It lights things as the place did, soft from a big
 *   window, sharp in chrome from a small lamp, at its own `strength`. It's the world's only light
 *   unless the world has a `light`: give it one, with its `direction` toward the panorama's sun,
 *   for shadows, and turn the light with the panorama when the panorama turns. Its light is worked
 *   out once, when the source gets ready, so a film can't change the picture as it plays: show
 *   another panorama of the source instead, or turn this one, strengthen it or blur it.
 *
 * Only a panorama a source has compiles: a world for a source without `panoramas` can't name one.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * // A chrome ball in a studio, lit by the studio's own light, and shown in front of it, blurred,
 * // the studio turning round it ten degrees a second.
 * const Studio = Space.source("Studio", {
 *   meshes: { ball: Space.sphere({ radius: 1, segments: 64, rings: 32 }) },
 *   panoramas: { studio: Space.image(new URL("./studio.hdr", import.meta.url)) },
 * })
 *
 * const Ball = Video.view({
 *   name: "Ball",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const seconds = h.reads.time.age
 *     return h.pixels
 *       .source(
 *         Studio.with({
 *           camera: { position: [0, 0, 5], projection: { kind: "perspective", fov: 35 } },
 *           sky: { kind: "panorama", panorama: "studio", rotation: [0, seconds * 10, 0], blur: 0.4 },
 *           things: [{ mesh: "ball", color: "#FFFFFF", material: { roughness: 0.05, metalness: 1 } }],
 *           tone: "neutral",
 *         }),
 *       )
 *       .geometry({ width: "fill", height: "fill" })
 *   },
 * })
 * ```
 *
 * @category worlds
 */
export const Sky = Schema.Union([PanoramaSky, GradientSky])
/**
 * A sky for a source whose panoramas are `Panoramas`: `Space.Sky<"studio">` may name `studio`.
 * Without `Panoramas`, a drawn sky only, which every source takes.
 */
export type Sky<Panoramas extends string = never> =
  | typeof GradientSky.Type
  | (Omit<typeof PanoramaSky.Type, "panorama"> & { readonly panorama: Panoramas })

/**
 * What a 3D source draws each frame.
 *
 * @category worlds
 */
export const World = Schema.Struct({
  camera: Camera,
  light: Schema.optionalKey(Light),
  things: Schema.Array(Schema.Union([Thing, Group])),
  /** Paints what no thing covers, where no sky is drawn; clear by default. */
  background: Schema.optionalKey(Color),
  /**
   * Smooths the edges of things, with four samples a pixel: on by default. Turn it off for hard,
   * stepped edges, as pixel art has.
   */
  antialias: Schema.optionalKey(Schema.Boolean),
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
  /** What's all round the world, lighting it from everywhere: see `Space.Sky`. */
  sky: Schema.optionalKey(Sky),
  /**
   * What's brighter than `threshold` glows, `radius` pixels round, by `strength`. The threshold is
   * light, as `ambient` is: 1 is white, and `#808080` is 0.22.
   */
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
  /**
   * A curve light goes through on its way to the picture, so light brighter than white rolls off
   * instead of clipping, as a camera's film does. Without one, every color the world names shows
   * as it's named, and light past white clips.
   * - `"agx"`, Blender's: desaturates the brightest light toward white and softens every color on
   *   the way, for a cinematic look. White shows as `#CACACA` under it, so raise `exposure` to
   *   bring the picture back up: at 1, white shows as `#E0E0E0`.
   * - `"neutral"`, Khronos's: keeps hues, for products and brands, rolls white off only a little,
   *   to `#F0F0F0`, and deepens the darks: `#808080` shows as `#747474`.
   *
   * Everything goes through it, the background and `unlit` things too. Draw the world clear over a
   * layer to keep a background exact under a curve.
   */
  tone: Schema.optionalKey(Schema.Literals(["agx", "neutral"])),
  /**
   * How much brighter the picture's light is before its `tone`, in stops, as a camera's
   * exposure: 1 doubles it, -1 halves it, 0 by default, from -16 to 16. Bloom sees the light
   * before it.
   */
  exposure: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: -16, maximum: 16 }))),
}).check(
  Schema.makeFilter(
    (world) =>
      world.sky === undefined ||
      world.sky.shown === false ||
      world.background === undefined ||
      "A world's sky is drawn where nothing covers, so its background would never show: give the sky `shown: false` to light the world with it and paint the background there",
  ),
  Schema.makeFilter(
    ({ sky, light }) =>
      sky?.kind !== "panorama" ||
      light === undefined ||
      (light.ambient === undefined && light.sky === undefined && light.ground === undefined) ||
      "A panorama sky lights the world from everywhere itself, so a light's `ambient`, `sky` and `ground` would do nothing: take them off the light, and set the sky's `strength` instead",
  ),
)
/**
 * A world for a source whose meshes are `Names` and whose panoramas are `Panoramas`, as its `with`
 * takes it: `Space.World<"cow", "studio">`. Without `Names`, a world of any meshes, which a source
 * whose meshes have names doesn't take; without `Panoramas`, a world with no panorama sky, which
 * every source takes. `Space.MeshName` and `Space.PanoramaName` give a source's.
 */
export type World<Names extends string = string, Panoramas extends string = never> = Omit<
  typeof World.Type,
  "things" | "sky"
> & { readonly things: ReadonlyArray<Thing<Names> | Group<Names>>; readonly sky?: Sky<Panoramas> }

/**
 * A world seen at several moments, averaged into one picture: what moves blurs along its path.
 * Its moments draw their edges alike, smooth in all of them or hard in all, and share one `tone`
 * and `exposure`.
 *
 * @category motion blur
 */
export const Exposures = Schema.Struct({ exposures: Schema.NonEmptyArray(World) }).check(
  Schema.makeFilter(
    ({ exposures }) =>
      new Set(exposures.map((world) => world.antialias ?? true)).size === 1 ||
      "A shutter's worlds must all have the same antialias: its moments are averaged into one picture",
  ),
  Schema.makeFilter(
    ({ exposures }) =>
      new Set(exposures.map((world) => `${world.tone} ${world.exposure ?? 0}`)).size === 1 ||
      "A shutter's worlds must all have the same tone and exposure: its moments are averaged into one picture, shown through one curve",
  ),
)
/** A world for a source whose meshes are `Names` and whose panoramas are `Panoramas`, seen at several moments. */
export interface Exposures<Names extends string = string, Panoramas extends string = never> {
  readonly exposures: readonly [World<Names, Panoramas>, ...Array<World<Names, Panoramas>>]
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
  S extends Pixels.Source<World<infer Names, infer _P> | Exposures<infer Names, infer _P>, infer _K> ? Names : never

/**
 * The names of a 3D source's panoramas, for a world or a sky built apart from its `with`:
 * `const world: Space.World<Space.MeshName<typeof Studio>, Space.PanoramaName<typeof Studio>>`.
 * `never` for a source without panoramas, or one that doesn't draw worlds.
 *
 * @category type-level
 */
export type PanoramaName<S> =
  S extends Pixels.Source<World<infer _N, infer Panoramas> | Exposures<infer _N, infer Panoramas>, infer _K>
    ? Panoramas
    : never

/**
 * Motion blur: the world as a camera sees it with its shutter open for `open` of a frame, half by
 * default. `world` is asked for the world at `samples` moments, 8 by default, each as an offset in
 * frames from the frame's own moment, from `-open / 2` to `open / 2`; the source averages them.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * const Fan = Space.source("Fan", { meshes: { blade: Space.box({ width: 3, height: 0.2, depth: 0.4 }) } })
 *
 * // The blade at any moment, in seconds: 900 degrees a second is fast enough to blur.
 * const worldAt = (seconds: number): Space.World<Space.MeshName<typeof Fan>> => ({
 *   camera: { position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } },
 *   things: [{ mesh: "blade", color: "#FF6443", rotation: [0, 0, seconds * 900] }],
 * })
 *
 * const Spinning = Video.view({
 *   name: "Spinning",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const now = h.reads.time
 *     return h.pixels
 *       .source(Fan.with(Space.shutter({ samples: 8 }, (offset) => worldAt(now.age + offset / now.fps))))
 *       .geometry({ width: "fill", height: "fill" })
 *   },
 * })
 * ```
 *
 * @category motion blur
 */
export const shutter = <Names extends string = string, Panoramas extends string = never>(
  { samples = 8, open = 0.5 }: { readonly samples?: number; readonly open?: number },
  world: (offset: number) => World<Names, Panoramas>,
): Exposures<Names, Panoramas> => {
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
  /** Turns in degrees round x, then y, then z, as a thing's `rotation` turns. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** A point of the world it faces, as a thing's `target` is. */
  readonly target?: Vec3
  /** With a `target`, which way its top leans, as a thing's `up` does. */
  readonly up?: Vec3
}

/**
 * Where a thing's own points land in the world, placed as the source places it: by the thing,
 * then by each group round it. `placements` go from the outermost group in to the thing, as the
 * world nests them; pass the things and groups themselves. Points of a mesh in, points of the
 * world out, to project or to measure: lines drawn over a model's edges, a label on its nose.
 *
 * ```ts
 * import { Space } from "corte-video"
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
  const matrix = placements.reduce<M.Affine>((outer, inner) => M.placeIn(outer, inner), M.identity)
  const m = (index: number) => matrix[index] ?? 0
  return ([x, y, z]) => [
    m(0) * x + m(1) * y + m(2) * z + m(3),
    m(4) * x + m(5) * y + m(6) * z + m(7),
    m(8) * x + m(9) * y + m(10) * z + m(11),
  ]
}

// Turns from directions, in a group's own axes: what a thing's `rotation` takes to stand along a
// line or span two points, so nobody guesses at degrees. To face a point, a thing has `target`.

/**
 * The `rotation` that stands a thing's +y along `direction`, in its group's axes: the axis
 * `Space.cylinder` and `Space.lathe` are made round, so a rod, a cone, a column or a beam lies
 * along a line. It tips the thing over the least it can, round a level line, without spinning it
 * round its own length; straight down, it's half a turn round x. A `direction` of no length leaves
 * it unturned, and one that isn't a number makes a `rotation` that isn't one, which the world
 * refuses. To point a thing's +y at a point of the world wherever its group carries it, give it a
 * `target` and `rotation: [90, 0, 0]`, which turns its +y to its front first.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const cone = (base: Space.Vec3): Space.Thing<"cone"> => ({
 *   mesh: "cone",
 *   position: base,
 *   rotation: Space.along([1, 1, 0]),
 *   color: "#E8574A",
 * })
 * ```
 *
 * @category worlds
 */
export const along = (direction: Vec3): Vec3 => {
  if (!direction.every(Number.isFinite)) return [Number.NaN, Number.NaN, Number.NaN]
  const y = normalize(direction)
  if (y[0] === 0 && y[1] === 0 && y[2] === 0) return [0, 0, 0]
  return M.turnsOf(M.swing([0, 1, 0], y, [1, 0, 0]))
}

/**
 * Where a rod that spans two points goes, as `Space.between` places it: a placement with all three
 * parts, to spread into a thing.
 *
 * @category models
 */
export interface Span extends Placement {
  readonly position: Vec3
  readonly rotation: Vec3
  readonly scale: Vec3
}

/**
 * Where a rod from `a` to `b`, `width` thick, is placed, `a` and `b` in its group's coordinates:
 * halfway, its +y stood along from `a` to `b` as `Space.along` stands it, and scaled `width` across
 * and the distance between them along. Spread into a thing whose mesh is centered on its origin
 * and one unit long and wide, as `Space.cylinder()` and `Space.box()` are, it reaches from one to
 * the other: rails, struts, bones, the rods of a molecule.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const rod = (a: Space.Vec3, b: Space.Vec3): Space.Thing<"rod"> => ({
 *   mesh: "rod",
 *   ...Space.between(a, b, 0.1),
 *   color: "#D9DDE3",
 * })
 * ```
 *
 * @category worlds
 */
export const between = (a: Vec3, b: Vec3, width: number): Span => {
  const span = subtract(b, a)
  return {
    position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    rotation: along(span),
    scale: [width, Math.hypot(span[0], span[1], span[2]), width],
  }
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
 * from files with `Space.file` on first use, textures to paint them with,
 * made in code or read with `Space.image`, and panoramas to light them, as `Space.Sky` says.
 * Show a world with `h.pixels.source(Table.with(world)).geometry(box)`; give it
 * `Space.shutter`'s exposures instead for motion blur.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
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
 *             { mesh: "cow", color: "#FFFFFF", position: [0, 0.1, 0], rotation: [0, h.reads.time.age * 60, 0] },
 *           ],
 *         }),
 *       )
 *       .geometry({ width: "fill", height: "fill" }),
 * })
 * ```
 *
 * @category sources
 */
export const source = <
  const Names extends string,
  const Panoramas extends string = never,
  const A extends ReadonlyArray<string> = ReadonlyArray<string>,
>(
  name: string,
  {
    meshes,
    inputs: declared,
    textures = {},
    normalMaps = {},
    panoramas,
  }: {
    readonly meshes: Readonly<Record<Names, Mesh | MeshFile | TextShape>>
    /** Names of drawings supplied on every call. Omit for worlds whose inputs vary from frame to frame. */
    readonly inputs?: A
    readonly textures?: Readonly<Record<string, Texture | ImageFile>>
    /**
     * Normal maps, by the name a thing's `normalMap` gives: pictures whose pixels are read as
     * directions, as they are, where a texture's are colors. Their alpha goes unread: a normal map
     * makes no holes. Take a map made green up, OpenGL's way, as `_NormalGL` files are.
     */
    readonly normalMaps?: Readonly<Record<string, Texture | ImageFile>>
    /**
     * Pictures of all round, by the name a world's panorama `sky` gives: twice as wide as they're
     * high, equirectangular, as HDRI sites such as Poly Haven give them. An HDR or an EXR file, or a
     * `Space.Panorama` made in code, lights a world as the place was; a PNG, a JPEG or a texture
     * holds no light brighter than white, so it lights more flatly.
     */
    readonly panoramas?: Readonly<Record<Panoramas, Panorama | Texture | ImageFile>>
  },
): Pixels.Source<World<Names, Panoramas> | Exposures<Names, Panoramas>, Sources.InputKeys<A>> => {
  const check = declared === undefined ? undefined : Sources.checkInputs(name, declared)
  // Encoded and decoded by shape, so a world that doesn't encode or decode is told what's wrong with
  // it as a world, not also that it lacks the exposures it never meant to have.
  const encodeWorld = Schema.encodeSync(World)
  const encodeExposures = Schema.encodeSync(Exposures)
  const decodeWorld = Schema.decodeUnknownEffect(World)
  const decodeExposures = Schema.decodeUnknownEffect(Exposures)
  const decode = (
    input: unknown,
  ): Effect.Effect<World<string, string> | Exposures<string, string>, Schema.SchemaError> =>
    Predicate.hasProperty(input, "exposures") ? decodeExposures(input) : decodeWorld(input)
  return Sources.picture(
    name,
    (value) => toJson("exposures" in value ? encodeExposures(value) : encodeWorld(value)),
    Effect.gen(function* () {
      const loaded: Record<string, Mesh> = {}
      const parts: Readonly<Record<string, Mesh | MeshFile | TextShape>> = meshes
      for (const [key, mesh] of Object.entries(parts)) {
        const failed = (cause: SpaceError | Pixels.SourceError) =>
          Schema.is(Pixels.SourceError)(cause)
            ? cause
            : new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part: key, cause }) })
        loaded[key] = !("kind" in mesh)
          ? mesh
          : mesh.kind === "file"
            ? yield* load(mesh).pipe(Effect.mapError(failed))
            : yield* shapeText(name, mesh).pipe(Effect.mapError(failed))
      }
      const decodeAll = Effect.fnUntraced(function* (given: Readonly<Record<string, Texture | ImageFile>>) {
        const decoded: Record<string, Texture> = {}
        for (const [key, texture] of Object.entries(given)) {
          decoded[key] =
            "kind" in texture
              ? yield* decodeImage(texture).pipe(
                  Effect.mapError(
                    (cause) =>
                      new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part: key, cause }) }),
                  ),
                )
              : texture
        }
        return decoded
      })
      const pictures = yield* decodeAll(textures)
      const reliefs = yield* decodeAll(normalMaps)
      // A picture a mesh holds, encoded as its file held it, decoded as images are.
      const decodeHeld = (part: string, bytes: Uint8Array) =>
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem
            const path = yield* Path.Path
            const file = yield* fs.makeTempDirectoryScoped({ prefix: "corte-texture-" }).pipe(
              Effect.map((directory) => path.join(directory, "image")),
              Effect.tap((file) => fs.writeFile(file, bytes)),
              Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: part, cause }))),
            )
            return yield* decodeImage({ kind: "image", path: file })
          }),
        ).pipe(
          Effect.mapError(
            (cause) => new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part, cause }) }),
          ),
        )
      const held = new Map<Uint8Array, Texture>()
      for (const [key, mesh] of Object.entries(loaded)) {
        const surfaces = surfacesIssue(mesh)
        const tangents = tangentsIssue(mesh)
        const wrong =
          surfaces !== undefined
            ? new InvalidSurfacesError({ issue: surfaces })
            : tangents !== undefined
              ? new InvalidTangentsError({ issue: tangents })
              : undefined
        if (wrong !== undefined) {
          return yield* new Pixels.SourceError({
            source: name,
            reason: new PartUnreadableError({ part: key, cause: spaceError(wrong) }),
          })
        }
        // Each picture its surfaces hold, decoded once however many read it.
        for (const surface of mesh.surfaces ?? []) {
          for (const [field, what] of surfacePictures) {
            const bytes = surface[field]
            if (bytes !== undefined && !held.has(bytes)) held.set(bytes, yield* decodeHeld(`${key}'s ${what}`, bytes))
          }
        }
      }
      const allRound: Record<string, Panorama> = {}
      const given: Readonly<Record<string, Panorama | Texture | ImageFile>> = panoramas ?? {}
      for (const [key, picture] of Object.entries(given)) {
        const unreadable = (cause: SpaceError) =>
          new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part: key, cause }) })
        const panorama =
          "kind" in picture
            ? yield* decodePanorama(picture).pipe(Effect.mapError(unreadable))
            : "rgb" in picture
              ? picture
              : panoramaOf(picture)
        const issue = panoramaIssue(panorama)
        if (issue !== undefined) return yield* unreadable(spaceError(new InvalidPanoramaError({ issue })))
        allRound[key] = panorama
      }
      const draw = yield* Gpu.stage(name, loaded, pictures, reliefs, held, allRound)
      const shot = (input: unknown) =>
        decode(input).pipe(
          Effect.mapError(
            ({ message }) =>
              new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: message }) }),
          ),
        )
      const drawer: Pixels.Drawer = {
        fill: (canvas, input, inputs = new Map()) =>
          (check === undefined ? shot(input) : Effect.andThen(check([...inputs.keys()]), shot(input))).pipe(
            Effect.flatMap((world) => draw.fill(canvas, world, inputs)),
          ),
      }
      const bind = draw.bind
      if (bind !== undefined) {
        nativeSpaceBinders.set(drawer, (size, input, inputNames) =>
          (check === undefined ? shot(input) : Effect.andThen(check(inputNames), shot(input))).pipe(
            Effect.flatMap((world) => bind(size, world, inputNames)),
          ),
        )
      }
      return drawer
    }),
    check,
  )
}
