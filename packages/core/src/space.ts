import type * as Grid from "@corte/shapes/Grid"
import { PlaneShape, SolidShape, Positive, NonNegative, Vector } from "@corte/shapes/Solids"
import * as Deform from "./deform.ts"
import * as Passes from "./space/pass.ts"
import * as Shaders from "./space/shader.ts"
import type * as Assets from "./assets/assets.ts"
import * as Copies from "./scene/instances.ts"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { MeshUnreadableError, SpaceError } from "./space/errors.ts"
import type * as Spatial from "./effect-ui/space.ts"
import * as M from "./space/math.ts"
import * as Objects from "./space/scene-objects.ts"
import * as Posing from "./space/pose.ts"
import { materialOver, runsOf, surfaceOf } from "./space/surfaces.ts"
import { Color as Tint, Opaque as Color } from "./scene/color.ts"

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
   * Vertex colors, three numbers from 0 to 1 per vertex. They multiply the surface's base
   * color and texture in linear light, so 0.5 is half the light. A glTF supplies `COLOR_0` here.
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
  /** The nodes and animation clips of an imported scene, including models without a skeleton. */
  readonly scene?: ModelScene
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
  readonly material?: Material & { readonly shader?: never }
  /**
   * The material's base red, green and blue in linear light, white by default. A glTF supplies
   * the RGB of `baseColorFactor` here. Setting `color` replaces this factor and keeps the
   * vertex colors, texture and alpha.
   */
  readonly baseColor?: Vec3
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
 * A model node, including a joint or an empty pivot. Its parent's index, or -1 at the root, and how it sits on its parent at rest.
 *
 * @category skeletons
 */
export interface ModelNode {
  readonly name: string
  readonly parent: number
  /** Lens on this node. The node looks down local −Z with +Y up. */
  readonly camera?: Camera["projection"]
  /** Linear RGB and intensity in lux for a sun, candela for bulbs. Cone half-angles are degrees. */
  readonly light?: { readonly color: Vec3; readonly intensity: number } & (
    | { readonly kind: "directional" }
    | { readonly kind: "point"; readonly range?: number }
    | { readonly kind: "spot"; readonly range?: number; readonly inner: number; readonly outer: number }
  )
  /** Target keys in file order and their weights at rest, taking node defaults before mesh defaults. */
  readonly morphs?: ReadonlyArray<{ readonly name: string; readonly weight: number }>
  readonly translation: Vec3
  /** A quaternion: x, y, z, w. */
  readonly rotation: readonly [number, number, number, number]
  readonly scale: Vec3
}

/**
 * How one property of one node moves through an animation: its keys' times, in seconds, and values.
 *
 * @category skeletons
 */
export interface Track {
  readonly node: number
  /** A weights key has one value per node morph, in order. Cubic keys have incoming, value and outgoing groups. */
  readonly path: "translation" | "rotation" | "scale" | "weights"
  readonly times: Float32Array
  readonly values: Float32Array
  readonly interpolation: "LINEAR" | "STEP" | "CUBICSPLINE"
}

/**
 * An animation of a model: what each node does, for `duration` seconds.
 *
 * @category skeletons
 */
export interface Clip {
  readonly duration: number
  readonly tracks: ReadonlyArray<Track>
}

/**
 * A skeleton and how a mesh hangs on it: four joints and four weights a vertex, each joint a node
 * and the inverse of where that node was when the mesh was bound to it, sixteen numbers a joint,
 * column by column. The nodes and clips live on the mesh’s scene.
 *
 * @category skeletons
 */
export interface Skin {
  readonly joints: Float32Array
  readonly weights: Float32Array
  readonly jointNodes: ReadonlyArray<number>
  readonly inverseBind: Float32Array
}

type PrimitiveGeometry = Pick<Mesh, "positions" | "normals" | "triangles" | "tangents" | "colors" | "uvs">

/** A primitive's unmorphed geometry and the offsets in its node's target order. */
interface MorphGeometry {
  readonly base: PrimitiveGeometry
  readonly targets: ReadonlyArray<{
    readonly positions?: Float32Array
    readonly normals?: Float32Array
    /** Three components per vertex. The tangent's handedness stays fixed. */
    readonly tangents?: Float32Array
    readonly uvs?: Float32Array
    /** Linear red, green, blue and alpha deltas per vertex. */
    readonly colors?: Float32Array
  }>
  readonly alpha?: Float32Array
  readonly generateNormals: boolean
}

/**
 * A glTF scene. Node names are unique within this scene. Unnamed and repeated
 * names have an index in their key. Each part associates a range of triangles
 * in the rest mesh with its owning node. Rigid parts share their local geometry.
 *
 * @category meshes
 */
export interface ModelScene {
  /** Parents precede their children. */
  readonly nodes: ReadonlyArray<ModelNode>
  /** The joints and weights of a skinned model. */
  readonly skin?: Skin
  readonly parts: ReadonlyArray<{
    readonly node: number
    readonly from: number
    readonly to: number
    /** Absent on skinned parts, whose vertices follow the joints instead. */
    readonly local?: PrimitiveGeometry
    /** The target data shared by instances, and the first vertex of this occurrence in the flat mesh. */
    readonly morph?: { readonly geometry: MorphGeometry; readonly firstVertex: number }
  }>
  /** Model to fitted coordinates, a 3 by 4 matrix in row order, applied after posing. */
  readonly fit?: ReadonlyArray<number>
  readonly clips: Readonly<Record<string, Clip>>
}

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
  /** Replaces the base color of each surface in this part, keeping its vertex colors. */
  readonly color?: string
  /**
   * What it's made of, over what its mesh's surfaces are made of, field by field. A coat's
   * strength or roughness it says is the coat's, as a thing's is, which its surfaces' coat maps
   * no longer scale.
   */
  readonly material?: Material & { readonly shader?: never }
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
  const colors: Array<number> | undefined = parts.some(({ mesh }) => mesh.colors !== undefined) ? [] : undefined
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
    const baseColor = part.color === undefined ? undefined : M.linear(part.color)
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
        ...(baseColor === undefined ? {} : { baseColor }),
        ...(part.name === undefined ? {} : { name: part.name }),
        ...(material === undefined ? {} : { material }),
      })
    }
    const matrix = M.affine(part)
    const { normal, mirrored } = M.normalsOf(matrix)
    const m = (index: number) => matrix[index] ?? 0
    const k = (index: number) => normal[index] ?? 0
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
        ...M.unit([
          k(0) * nx + k(1) * ny + k(2) * nz,
          k(3) * nx + k(4) * ny + k(5) * nz,
          k(6) * nx + k(7) * ny + k(8) * nz,
        ]),
      )
      colors?.push(mesh.colors?.[index] ?? 1, mesh.colors?.[index + 1] ?? 1, mesh.colors?.[index + 2] ?? 1)
      const vertex = index / 3
      uvs.push(mesh.uvs?.[vertex * 2] ?? 0, mesh.uvs?.[vertex * 2 + 1] ?? 0)
      if (ownTangents) {
        // A tangent lies along the surface, so it turns as its points do; mirrored, `v` goes the other way.
        const t = (k: number) => mesh.tangents?.[vertex * 4 + k] ?? 0
        tangents.push(
          ...M.unit([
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
    ...(colors ? { colors: Float32Array.from(colors) } : {}),
    uvs: Float32Array.from(uvs),
    ...(ownTangents ? { tangents: Float32Array.from(tangents) } : {}),
    triangles: Uint32Array.from(triangles),
    ...(doubleSided ? { doubleSided } : {}),
    ...(broken || surfaces.some((surface) => Object.keys(surface).length > 1) ? { surfaces } : {}),
  }
}

// Meshes made elsewhere: OBJ and glTF files, read once on first use.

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
} from "./space/errors.ts"
/**
 * A rectangular mesh whose vertices follow a deformation grid in row order.
 * Construct one with `Space.plane`. A copy with edited buffers is a plain mesh.
 *
 * @category meshes
 */
export type Plane = Grid.Plane
export { FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"

/**
 * A mesh in a file, read on first use: OBJ, glTF or GLB, by its extension.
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
export const read = (file: MeshFile): Effect.Effect<Mesh, SpaceError, FileSystem.FileSystem | Path.Path> =>
  // Load the mesh decoders only when a film reads a file.
  Effect.tryPromise({
    try: () => import("./space/mesh-files.ts"),
    catch: (cause) => new SpaceError({ reason: new MeshUnreadableError({ path: String(file.path), cause }) }),
  }).pipe(Effect.flatMap((files) => files.load(file)))

// Textures: pictures painted over meshes by their texture coordinates.

/**
 * A picture to paint meshes with, made in code: straight RGBA, `width` by `height`, row by row
 * from the top. Its clear parts are holes. A picture in a file is an `Assets.image`, and one
 * drawn every frame a `Video.texture`.
 *
 * @category textures
 */
export interface Texture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/**
 * A picture of all round, made in code, equirectangular, twice
 * as wide as it's high, of linear light, where 1 is white and more is brighter, three floats a
 * texel, red, green and blue, row by row from the top. Its middle column is what a camera on +z
 * looking at the origin sees past it, its left and right edges what's behind that camera, its top
 * row straight up. Read one from an HDR or an EXR file with `Assets.image` instead. One that isn't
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
 * export const sky: Space.Environment["sky"] = {kind:"panorama",panorama:studio}
 * ```
 *
 * @category textures
 */
export interface Panorama {
  readonly width: number
  readonly height: number
  readonly rgb: Float32Array
}

// The world: a camera, a light and the things in it, as data a frame holds.

const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * The geometry a spatial element describes in a captured world. A text element names a
 * face in the film's loaded fonts. Placement, material and deformation belong to the thing.
 *
 * @category worlds
 */
export const Shape = Schema.Union([PlaneShape, SolidShape])
export type Shape = typeof Shape.Type

/**
 * Where the camera is, what it looks at, and how it projects: `orthographic`, showing `height`
 * world units from the bottom of the picture to the top, so far things are as big as near ones,
 * or `perspective`, with a vertical field of view of `fov` degrees. An optional `aspect` keeps
 * the whole authored frame visible, extending the view on the extra axis. `near` and `far`
 * clip by distance along the view direction.
 *
 * @category worlds
 */
export const Camera = Schema.Struct({
  mesh: Schema.optionalKey(Schema.Never),
  node: Schema.optionalKey(Schema.Never),
  position: Vector,
  /** What it looks at: the origin by default. */
  target: Schema.optionalKey(Vector),
  /** Which way is up in the picture: +y by default. */
  up: Schema.optionalKey(Vector),
  projection: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("orthographic"),
      height: Positive,
      aspect: Schema.optionalKey(Positive),
      near: Schema.optionalKey(NonNegative),
      far: Schema.optionalKey(Positive),
    }),
    Schema.Struct({
      kind: Schema.Literal("perspective"),
      fov: Positive.check(Schema.isLessThan(180)),
      aspect: Schema.optionalKey(Positive),
      near: Schema.optionalKey(Positive),
      far: Schema.optionalKey(Positive),
    }),
  ]).check(
    Schema.makeFilter(
      (p) =>
        p.far === undefined ||
        p.far > (p.near ?? (p.kind === "perspective" ? M.near : 0)) ||
        "A camera's far plane must be beyond its near plane",
    ),
  ),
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
 * white sun from the upper left, in front, unless it uses a panorama or imported lights.
 * Importing lights, even an empty selection, replaces both default sun and ambient light.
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
 * A reusable GPU finish. Bind its schema values and named pictures with `.with` and pass that
 * paint to `.material` or `.materials`. Time is an ordinary parameter, sampled by the view.
 * Numbers, tuples of two to four numbers and opaque CSS colors become WGSL floats, vectors
 * and linear RGB. Texture roles are "color" for linearized pictures and "data" for raw channels.
 *
 * In `vertex.wgsl`, edit `vertex.position`, `normal` and `tangent` in local space after skinning.
 * Supply a conservative `maxDisplacement(params)` in local units for fitting depth and shadows.
 * Both color and shadow passes run this block and `cutout`, which can discard fragments.
 * The `surface` block edits linear `surface.color`, `emission`, world-space `normal`, `roughness`
 * and `metalness` before lighting. Both fragment blocks read `input.uv`, `tint`, `localPosition`,
 * `worldPosition` and `worldNormal`. Only surface reads `input.viewDirection` toward the camera,
 * `input.screenUV` (top left is zero), `input.screenSize` (raster width and height
 * in pixels as a `vec2f`) and `input.depth` (forward distance).
 * Use `passColor`, `passDepth`, `passNormal` and `passMask` for surface-only
 * inputs supplied by `Space.pass`.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Rim = Space.shader("Rim", {
 *   params: Schema.Struct({ gain: Schema.Finite }),
 *   surface: "surface.emission += vec3f(params.gain * (1.0 - abs(dot(surface.normal, input.viewDirection))));",
 * })
 * export const globe = Space.tags.sphere.material(Rim.with({ gain: 2 }))
 * ```
 * @category constructors
 */
export const shader = Shaders.shader

/**
 * A named view of this world at the current sample. Bind its outputs to surface
 * shaders. Readers of a view are omitted from it, as are layers in `exclude`.
 * By default it uses the world's camera. Supply a second camera, or reflect the
 * main camera across a plane in world space. A mirror keeps the camera's side
 * of the plane. A clip keeps the side its normal points toward.
 *
 * With `mirror: "surface"`, the plane follows the reader's local XY plane,
 * including groups and visible copies at each shutter sample. Use an undeformed
 * `h.plane` or a flat XY mesh. Surface mirrors omit one another. Coplanar readers
 * with the same name and exclusions share a view. Explicit mirrors accept a
 * world-space `{ point, normal }` or a chain of `{ placements }`, outermost first.
 *
 * `color` is straight linear RGBA before lens effects and tone mapping.
 * `depth` (red, world units along the view axis) and `normal` (view-space XYZ)
 * describe the nearest solid surface with alpha 0 on a miss. `mask(layer)` is
 * one where that layer is the nearest solid, zero elsewhere.
 *
 * @category constructors
 */
export const pass: typeof Passes.make = Passes.make

/**
 * A named selection of surfaces within a world. Share it between materials,
 * pass exclusions and masks. A layer with no visible surfaces has an empty mask.
 *
 * @category constructors
 */
export const layer = Passes.layer

const Field = Schema.Struct({ name: Schema.NonEmptyString, params: Schema.Json })
const ClipSample = Schema.Struct({
  clip: Schema.NonEmptyString,
  time: Schema.Finite,
  loop: Schema.optionalKey(Schema.Boolean),
  weight: Schema.optionalKey(Share),
})
const Playback = Schema.Union([ClipSample, Schema.Array(ClipSample)])

/**
 * Animation and local node edits for one copy of a model. Set either directly with
 * `h.mesh(model).animation({ clip, time })` or `.nodes({ Lid: { visible: false } })`.
 * Use `.pose(value)` to share both with `Space.nodePlacement(model, name, value)`.
 * Each animation replaces the previous selection. Node edits merge by name, field and morph target.
 * Mix clips with `.animation([{ clip: "Walk", time, weight: 1 - run }, { clip: "Run", time, weight: run }])`.
 * A layer on a node, such as `.nodes({ Arm: { animation: { clip: "Wave", time } } })`, affects its subtree.
 * Layers apply from ancestors to descendants, then explicit transform and morph edits win.
 * `.nodes({ Face: { morphs: { Smile: 0.8 } } })` sets just the smile, leaving other weights to the clip.
 * On a builder, zero suppresses a target and `undefined` returns it to the clip or its rest weight.
 * A pose applies only the fields it supplies. On a builder, clear a clip with
 * `.animation(undefined)` or release a channel with `.nodes({ Head: { rotation: undefined } })`.
 * Positions use the file's units before fitting. Rotations use degrees around x,
 * then y, then z. Scale is uniform or one factor per axis.
 *
 * @category worlds
 */
export const Pose = Schema.Struct({
  /**
   * One clip or a mix. Each samples its own `time` in seconds, looping unless `loop: false` holds
   * its endpoints. Each weight is 0 to 1 and defaults to 1. On each channel only clips that animate
   * it contribute. Below a total of 1, the underlying pose supplies the rest. Above 1, weights are
   * normalized. Rotations follow the shortest arc in list order, each by its weight divided by
   * the running total. The underlying rotation fills any remainder last. An empty mix keeps
   * the underlying pose, which starts at rest. All clip names are checked, including those at zero weight.
   */
  animation: Schema.optionalKey(Playback),
  /** Replace local transform channels and individual morph weights after sampling the clip. Hiding a node hides its subtree. */
  nodes: Schema.optionalKey(
    Schema.Record(
      Schema.NonEmptyString,
      Schema.Struct({
        /** Mix over the inherited pose on just this node and its descendants. */
        animation: Schema.optionalKey(Playback),
        position: placed.position,
        rotation: placed.rotation,
        scale: placed.scale,
        visible: Schema.optionalKey(Schema.Boolean),
        /** Absolute weights by target key, usually 0 to 1. Values outside that range extrapolate. */
        morphs: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.Finite)),
      }),
    ),
  ),
})
export type Pose = typeof Pose.Type

const CameraNode = Schema.Struct({
  projection: Schema.optionalKey(Schema.Never),
  position: Schema.optionalKey(Schema.Never),
  mesh: Schema.NonEmptyString,
  node: Schema.NonEmptyString,
  placements: Schema.Array(Schema.Struct(placed)),
  ...Pose.fields,
})

const PassPlane = Schema.Struct({
  point: Vector,
  normal: Vector.check(Schema.makeFilter((n) => Math.hypot(...n) > 0 || "Give the plane a nonzero normal")),
})
const Pass = Schema.Struct({
  name: Schema.NonEmptyString,
  exclude: Schema.Array(Schema.NonEmptyString),
  camera: Schema.optionalKey(Schema.Union([Camera, CameraNode])),
  mirror: Schema.optionalKey(Schema.Union([PassPlane, Schema.Literal("surface")])),
  clip: Schema.optionalKey(PassPlane),
}).check(Schema.makeFilter((p) => !p.mirror || (!p.camera && !p.clip) || "A mirror reflects and clips the main camera"))
const Output = Schema.Struct({
  pass: Pass,
  channel: Schema.Literals(["color", "normal", "depth", "mask"]),
  layer: Schema.optionalKey(Schema.NonEmptyString),
})
const BoundShader = Schema.Struct({
  ...Shaders.Capture.fields,
  passes: Schema.optionalKey(Schema.Record(Schema.String, Output)),
})
const Applied = Schema.Struct({
  ...Material.fields,
  layer: Schema.optionalKey(Schema.NonEmptyString),
  shader: Schema.optionalKey(Schema.NullOr(BoundShader)),
})

const NamedThing = Schema.Struct({
  mesh: Schema.NonEmptyString,
  /** Rest-space field and its encoded parameters, or destinations for a matching plane. */
  deformation: Schema.optionalKey(Schema.Union([Schema.toType(Deform.Grid), Field])),
  ...placed,
  /** Replaces each surface's base color. Omit to keep the mesh's own colors. */
  color: Schema.optionalKey(Color),
  /**
   * A texture by name, painted over the mesh by its texture coordinates and tinted by `color`:
   * either a captured picture key or the name of the input a live drawing became.
   */
  texture: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * A normal map by name, laid over the mesh by its texture coordinates as `texture` is.
   * Use a picture, or a live drawing for moving relief such as ripples on water. It's the fine relief of a surface, its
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
  material: Schema.optionalKey(Applied),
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
  materials: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        ...Applied.fields,
        color: Schema.optionalKey(Color),
        texture: Schema.optionalKey(Schema.NonEmptyString),
        normalMap: Schema.optionalKey(Schema.NonEmptyString),
      }),
    ),
  ),
  ...Pose.fields,
})
const generated = {
  ...NamedThing.fields,
  materials: Schema.optionalKey(Schema.Never),
  animation: Schema.optionalKey(Schema.Never),
  nodes: Schema.optionalKey(Schema.Never),
}
const InlinePlane = Schema.Struct({ ...generated, mesh: PlaneShape })
const InlineShape = Schema.Struct({ ...generated, mesh: SolidShape, deformation: Schema.optionalKey(Field) })

/**
 * One thing in the world: a named mesh or an inline shape, placed, turned, sized and colored.
 *
 * A named surface's `color` wins over the thing's `color`, which wins over the surface's
 * `baseColor`. Without any of them the base is white. Vertex colors and the texture multiply it.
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
export const Thing = Schema.Union([NamedThing, InlinePlane, InlineShape])
/**
 * One thing in a world drawn by a source whose meshes are `Names`: `Space.Thing<"cow" | "floor">`
 * names one of them, and any other name doesn't compile. Without `Names`, any name.
 */
export type Thing<Names extends string = string> =
  | (Omit<typeof NamedThing.Type, "mesh"> & { readonly mesh: Names })
  | typeof InlinePlane.Type
  | typeof InlineShape.Type

/**
 * One copy of a spatial subtree. Its position is relative to the enclosing group.
 * Its target is a world point, as on a mesh. Its rotation is in degrees.
 * `tint` multiplies the colors in linear light. Its alpha and `opacity` multiply the
 * opacity of each surface and the intensity of each lamp.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const row = Array.from({ length: 12 }, (_, i): Space.Instance => ({
 *   position: [i * 2, 0, 0],
 *   tint: i % 2 ? "#FF693D" : "white",
 * }))
 * export const Posts = Space.view({
 *   name: "Posts",
 *   view: h => h.instances.placements(row).children(h.cylinder.scale([0.2, 2, 0.2])),
 * })
 * ```
 *
 * @category worlds
 */
export const Instance = Schema.Struct({
  ...placed,
  variant: Schema.optionalKey(Schema.NonEmptyString),
  tint: Schema.optionalKey(Tint),
  opacity: Schema.optionalKey(Share),
})

/**
 * A placement and optional color and opacity for one copy in `h.instances.placements`.
 * Use `Space.Instance<"open" | "closed">` for rows that select a named variant.
 * Omit `variant` for ordinary children.
 *
 * @category worlds
 */
export type Instance<K extends string = never> = Copies.Row<Omit<typeof Instance.Type, "variant">, K>

/**
 * Things placed together: moved, turned and sized as one, each inside it placed relative to it.
 * A character whose arms swing from its shoulders is a group of a body and two arms, each arm a
 * group turned at the shoulder. A group faces a `target` as a thing does: a head with its eyes,
 * following a fly.
 *
 * @category worlds
 */
export type Group<Names extends string = string> = Placement &
  (
    | { readonly things: ReadonlyArray<Thing<Names> | Group<Names>>; readonly placements?: ReadonlyArray<Instance> }
    | {
        readonly variants: ReadonlyArray<{
          readonly name: string
          readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
        }>
        readonly placements: ReadonlyArray<Instance<string>>
      }
  )

const parts = Schema.Array(Schema.Union([Thing, Schema.suspend((): Schema.Codec<Group> => Group)]))
const single = Schema.Struct({ ...Instance.fields, variant: Schema.optionalKey(Schema.Never) })
const selected = Schema.Struct({ ...Instance.fields, variant: Schema.NonEmptyString })
export const Group: Schema.Codec<Group> = Schema.Union([
  Schema.Struct({ ...placed, things: parts, placements: Schema.optionalKey(Schema.Array(single)) }),
  Schema.Struct({
    ...placed,
    variants: Schema.Array(Schema.Struct({ name: Schema.NonEmptyString, things: parts })),
    placements: Schema.Array(selected),
  }).check(
    Schema.makeFilter(({ placements, variants }) =>
      Copies.check(
        placements,
        variants.map((v) => v.name),
      ),
    ),
  ),
])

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
  /** The key of the panorama captured from the sky. */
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
 * - `"panorama"`: a picture of all round as a studio's,
 *   a room's or the sky's light was taken. It lights things as the place did, soft from a big
 *   window, sharp in chrome from a small lamp, at its own `strength`. It's the world's only light
 *   unless the world has a `light`: give it one, with its `direction` toward the panorama's sun,
 *   for shadows, and turn the light with the panorama when the panorama turns. Pass another
 *   panorama to change the place, or turn this one, strengthen it or blur it.
 *
 * In a view give the sky the image or panorama itself. A captured world stores its key.
 *
 * ```ts
 * import { Assets, Space, Video } from "corte-video"
 *
 * // A chrome ball in a studio, lit by the studio's own light, and shown in front of it, blurred,
 * // the studio turning round it ten degrees a second.
 * const studio = Assets.image("Studio", new URL("./studio.hdr", import.meta.url))
 *
 * export const Ball = Space.view({
 *   name: "Ball",
 *   reads: { time: Video.Time },
 *   view: h => h.world.camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 35 } })
 *     .environment({ sky: { kind: "panorama", panorama: studio, rotation: [0, h.reads.time.age * 10, 0], blur: 0.4 }, tone: "neutral" })
 *     .children(h.sphere.geometry({ radius: 1, segments: 64, rings: 32 }).material({ roughness: 0.05, metalness: 1 })),
 * })
 * ```
 *
 * @category worlds
 */
export const Sky = Schema.Union([PanoramaSky, GradientSky])
/**
 * A captured sky. The panorama key is a string by default.
 * For the sky supplied to a view use `Space.Environment["sky"]`.
 */
export type Sky<Panoramas extends string | Texture | Assets.ImageFile | Panorama = string> =
  | typeof GradientSky.Type
  | (Omit<typeof PanoramaSky.Type, "panorama"> & { readonly panorama: Panoramas })

const LampNodes = Schema.Struct({
  mesh: Schema.NonEmptyString,
  names: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  groups: Schema.Array(Schema.Struct({ ...placed, placements: Schema.optionalKey(Schema.Array(Instance)) })),
  ...Pose.fields,
})

/**
 * What a 3D source draws each frame. A captured camera or light selection holds a model key,
 * the sampled pose and its enclosing placements, so each shutter sample can stand alone.
 *
 * @category worlds
 */
export const World = Schema.Struct({
  camera: Schema.Union([Camera, CameraNode]),
  importedLights: Schema.optionalKey(Schema.Array(LampNodes)),
  /** Set false to omit the default sun and ambient light even without an imported rig. */
  light: Schema.optionalKey(Schema.Union([Light, Schema.Literal(false)])),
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
      !light ||
      (light.ambient === undefined && light.sky === undefined && light.ground === undefined) ||
      "A panorama sky lights the world from everywhere itself, so a light's `ambient`, `sky` and `ground` would do nothing: take them off the light, and set the sky's `strength` instead",
  ),
)
/**
 * A decoded world in a frame. Use `Space.Picture` for the input of `h.space`.
 */
export type World<Names extends string = string, Panoramas extends string = never> = Omit<
  typeof World.Type,
  "things" | "sky" | "camera" | "importedLights"
> & {
  readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
  readonly sky?: Sky<Panoramas>
  readonly camera: Camera | (typeof CameraNode.Type & { readonly mesh: Names })
  readonly importedLights?: ReadonlyArray<typeof LampNodes.Type & { readonly mesh: Names }>
}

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
 * world nests them. For one copy of a repeated group, include the chosen row after its
 * group, as in `Space.placement([deck, row, lens])`. Points of a mesh in, points of the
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
  return (point) => M.point(matrix, point)
}

/**
 * Place points on a named model node in the fitted mesh, even when hidden. Pass
 * the same `Pose` as the mesh uses. This follows the node’s pivot. A morph can move a vertex relative to it. Apply `Space.placement`
 * afterwards for the mesh and its enclosing groups. Unknown names fail with
 * `InvalidPartError` listing available names.
 *
 * @category projection
 */
export const nodePlacement = Posing.nodePlacement

/**
 * The camera on a named glTF node, ready for `Space.project`. Pass the same pose as the
 * model and its placements from the outermost group to the model itself. An unknown
 * camera fails with the camera nodes available in this scene.
 *
 * @category projection
 */
export const nodeCamera = Objects.nodeCamera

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
  const y = M.unit(direction)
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
  const span = M.subtract(b, a)
  return {
    position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    rotation: along(span),
    scale: [width, Math.hypot(span[0], span[1], span[2]), width],
  }
}

/**
 * Where a point of the world lands in a box the world is drawn in: its x and y in the box's own
 * coordinates, and its depth, the distance in front of the camera. Nothing for a point behind a
 * perspective camera or outside the clipping planes. Labels, captions and 2D shapes follow 3D things with it.
 *
 * @category projection
 */
export const project = (
  camera: Camera,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  point: readonly [number, number, number],
): { readonly x: number; readonly y: number; readonly depth: number } | undefined => {
  const view = M.viewOf(camera, box.width / box.height)
  const relative = M.subtract(point, view.eye)
  const [vx, vy, vz] = [M.dot(relative, view.right), M.dot(relative, view.up), M.dot(relative, view.forward)]
  if (view.perspective && vz <= 0) return undefined
  if (
    vz < (camera.projection.near ?? (view.perspective ? M.near : -Infinity)) ||
    vz > (camera.projection.far ?? Infinity)
  ) {
    return undefined
  }
  const factor = view.perspective ? (view.scale * box.height) / vz : view.scale * box.height
  return { x: box.x + box.width / 2 + vx * factor, y: box.y + box.height / 2 - vy * factor, depth: vz }
}

/** Lighting, sky and camera effects supplied to a world. Pass a file or pixels for a panorama. @category worlds */
export type Environment = Omit<World, "camera" | "things" | "lights" | "importedLights" | "sky"> & {
  readonly sky?: Sky<Texture | Assets.ImageFile | Panorama>
}

/** The builders and shared helpers inside a spatial view. @category views */
export type H = Spatial.Helper

/**
 * A spatial part, for the return type of a helper: what it needs from the views above it, and
 * whether it moves with the clock. A part painted with a drawing needs what the drawing reads.
 *
 * @category views
 */
export type Content<R = never, Clock extends boolean = boolean> = Spatial.Entry<never, "node", R, Clock>

/** A complete world. Forward its shared requirements and clock through a drawing helper. @category views */
export type Picture<R = never, Clock extends boolean = boolean> = Spatial.Entry<never, "world", R, Clock>

/**
 * What a material takes, for a helper's parameter. `texture` and `normalMap` each take pixels
 * made in code (a `Space.Texture`), an image file (`Assets.image`) or a video drawing at a size
 * of its own (`Video.texture`). Wrap one as `{ source, sampling: "pixelated" }` to keep its
 * texels square where the surface shows them larger.
 *
 * `R` is what its drawings may read of the views above them: what every frame gives by default,
 * the moment and the fonts, and `never` for pictures that read nothing. A helper generic in its
 * picture keeps what that one reads, so a still image doesn't ask for a clock.
 *
 * ```ts
 * import { Assets, Space, Video } from "corte-video"
 *
 * const tiles = Assets.image("Tiles", new URL("./tiles.png", import.meta.url))
 *
 * export const Screen = <const P extends Space.Paint<unknown>["texture"]>(picture: P) =>
 *   Space.tags.plane.geometry({ width: 3.2, height: 1.8 }).material({ texture: picture, unlit: true })
 *
 * export const floor = Space.tags.plane
 *   .geometry({ width: 20, height: 20, repeat: [10, 10] })
 *   .material({ texture: { source: tiles, sampling: "pixelated" } })
 * export const still: Space.Content = Screen(tiles)
 * export const live = Screen(Video.texture({ width: 960, height: 540 }, Video.tags.label.children("LIVE")))
 * ```
 *
 * @category models
 */
export type Paint<R = Spatial.Paint extends Spatial.Paint<infer D> ? D : never> = Spatial.Paint<R>
