import { Color, Opaque, Proportions, Unrounded } from "./scene/color.ts"
import * as Grid from "@corte/shapes/Grid"
import { Wall as WallSchema, PlaneShape, SolidShape, NonNegative, Positive, Vector } from "@corte/shapes/Solids"
import { type ClosedCurve, Curve, type OpenCurve } from "@corte/shapes/Spline"
import * as Schema from "effect/Schema"
import type { PrimitiveGeometry, MorphGeometry } from "@corte/assets/internal/mesh-geometry"
import type { Clip, Skin } from "@corte/assets/internal/meshes"
import { Camera } from "./space/camera.ts"
import { Forward, Share } from "./space/pose.ts"
import { maxPoints } from "./space/resources.ts"
import { SampledGrid } from "./space/columns.ts"
import { ComputedColumn } from "./space/shader.ts"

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
   * Vertex alpha, one number from 0 to 1 per vertex, as the alpha of glTF's `COLOR_0` holds it,
   * apart from `colors` so each array holds one width and a mesh can fade without a tint. It
   * multiplies its surface's picture's alpha, which the surface's `alpha` says what to do with: a
   * cutout, as a surface is by default, cuts where the product is below its cutoff, a leaf's tip
   * cut by its vertices; a `"blend"` surface shows that much of itself, smoke thinning up a
   * column; an `"opaque"` one reads none of it. A mesh made in code fades only on a surface that
   * says `alpha: "blend"`.
   */
  readonly alphas?: Float32Array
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
  /**
   * How many triangles it takes, after the ones the surfaces before it took. 0 takes none and
   * keeps its name, as a glTF part its cutout hides everywhere does, for `materials` to name.
   */
  readonly triangles: number
  /** What its file calls what it's made of, as `materials` names it: `"Tires"`, `"Paint"`. */
  readonly name?: string
  readonly material?: Material & { readonly shader?: never }
  /** The three affine rows baked by `Space.combine` into this surface's local thickness. */
  readonly thicknessTransform?: ReadonlyArray<number>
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
   * The way its anisotropy stretches pixel by pixel, as a glTF material's `anisotropyTexture`
   * holds it: red and green a direction along the surface, from -1 at 0 to 1 at 255, red along
   * its tangent and green along its bitangent, as a normal map's are, turned further by its
   * material's `anisotropy.rotation`; blue how far, times its `anisotropy.strength`. A lid spun on
   * a lathe has its grooves round it. A thing whose `material` or `materials` say an anisotropy's
   * `strength` sets it all over, and the picture's blue goes unread; a `rotation` they say turns
   * the picture's directions, which stay read.
   */
  readonly anisotropyMap?: Uint8Array
  /** `combine` keeps the map's directions but ignores its blue channel when a part sets a uniform strength. */
  readonly anisotropyDirectionOnly?: boolean
  /**
   * How much of it has a thin film pixel by pixel, as a glTF material's `iridescenceTexture`
   * holds it: its red, times its material's `iridescence.strength`. A thing whose `material` or
   * `materials` say a `strength` sets it all over, and the picture's goes unread.
   */
  readonly iridescenceMap?: Uint8Array
  /**
   * How thick its film is pixel by pixel, as a glTF material's `iridescenceThicknessTexture` holds
   * it: its green, from `iridescenceThickness`'s first number at 0 to its second at 255. A thing
   * whose `material` or `materials` say a `thickness` sets it all over, and the picture's goes
   * unread.
   */
  readonly iridescenceThicknessMap?: Uint8Array
  /**
   * The film's thinnest and thickest, in nanometres, that its `iridescenceThicknessMap` spans, as a
   * glTF material's `iridescenceThicknessMinimum` and `Maximum` say: 100 and 400 without it.
   */
  readonly iridescenceThickness?: readonly [number, number]
  /**
   * Its sheen's red, green and blue, in linear light, as a glTF material's `sheenColorFactor`
   * says: white by default. A sheen's `color` a thing's `material` or `materials` say replaces it,
   * and tints `sheenColorMap`, as a thing's `color` replaces `baseColor` and tints its picture.
   */
  readonly sheenColor?: Vec3
  /**
   * Its sheen's colors pixel by pixel, encoded as sRGB as a glTF material's `sheenColorTexture`
   * holds them, times `sheenColor`, or times the sheen's `color` a thing's material says.
   */
  readonly sheenColorMap?: Uint8Array
  /**
   * Its sheen's roughness pixel by pixel, as a glTF material's `sheenRoughnessTexture` holds it:
   * its alpha, times its material's `sheen.roughness`. A thing whose `material` or `materials` say
   * a sheen's `roughness` sets it all over, and the picture's goes unread.
   */
  readonly sheenRoughnessMap?: Uint8Array
  /**
   * How much light it lets through pixel by pixel, as a glTF material's `transmissionTexture`
   * holds it: its red, times its material's `transmission`. A window's panes in one picture with
   * its frame, which lets none through. A thing whose `material` or `materials` say a
   * `transmission` sets it all over, and the picture's goes unread.
   */
  readonly transmissionMap?: Uint8Array
  /**
   * How thick it is pixel by pixel, as a glTF material's volume `thicknessTexture` holds it: its
   * green, times its material's `thickness`, so the view through it bends more where it's
   * thicker. With a `volume`, zero selects a thin wall and a positive sample
   * uses the measured path. A thing whose `material` or `materials` say a `thickness` sets it all
   * over, and the picture's goes unread.
   */
  readonly thicknessMap?: Uint8Array
  /**
   * What its file said about it that Space doesn't draw, each in a sentence: a picture laid by
   * texture coordinates other than the first, a picture moved by `KHR_texture_transform`, a glTF
   * material extension Space doesn't read. `corte frame` lists them under the thing that shows it.
   */
  readonly unread?: ReadonlyArray<string>
  /**
   * What its picture's alpha does, times its mesh's `alphas`, as a glTF material's `alphaMode`
   * says, a thing's own `texture` included. `{ cutoff }`, from 0 to 1, cuts it out where its alpha is below it, as `"MASK"` and
   * its `alphaCutoff` do: a leaf's outline, a fence's gaps. `"blend"` multiplies coverage by the
   * picture's alpha, even at an `opacity` of 1, as
   * `"BLEND"` does: a window's painted frame and its pane in one picture, a decal's soft edge.
   * `"opaque"` reads no alpha at all, as `"OPAQUE"` does, so a picture whose alpha holds something
   * else makes no holes. `{ cutoff: 0.5 }` by default.
   */
  readonly alpha?: "opaque" | "blend" | { readonly cutoff: number }
  /**
   * Its roughness pixel by pixel: a picture encoded as a PNG or a JPEG, laid by the mesh's texture
   * coordinates, whose green is the roughness, times its material's `roughness` when it says one.
   * Worn paint, a scuffed floor. A glTF material's metallic-roughness texture is both this and
   * `metalnessMap`, one picture read twice. A thing's or a part's `material` or `materials` that
   * say a `roughness` set it all over, and the picture goes unread, while its metalness stays as
   * `metalnessMap` has it.
   */
  readonly roughnessMap?: Uint8Array
  /**
   * Its metalness pixel by pixel: a picture encoded as a PNG or a JPEG, laid by the mesh's texture
   * coordinates, whose blue is the metalness, times its material's `metalness` when it says one.
   * Rust on a bumper, where paint wore through to the steel. A thing's or a part's `material` or
   * `materials` that say a `metalness` set it all over, and the picture goes unread, while its
   * roughness stays as `roughnessMap` has it.
   */
  readonly metalnessMap?: Uint8Array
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
 * A point on a surface and the way the surface faces there, its normal, a direction pointing out of
 * the side the point is touched from: the top of a key, the deck of a platform, the side of a part
 * a gripper closes on. `Space.surfacePoint` places one as the renderer places the part it's on, and
 * a `Kinematics.Contact` is one with a clearance.
 *
 * @category worlds
 */
export const SurfacePoint = Schema.Struct({
  /** The point, in the coordinates of the part it's on. */
  point: Vector,
  /** The way the surface faces there. Only its direction counts, not its length. */
  normal: Vector,
})

/**
 * A point on a surface and its normal, as {@link SurfacePoint} decodes them.
 *
 * @category worlds
 */
export type SurfacePoint = typeof SurfacePoint.Type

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

export type { Track, Clip, Skin } from "@corte/assets/internal/meshes"

/**
 * A glTF scene. Node names are unique within this scene. Unnamed and repeated
 * names have an index in their key. Each part associates a range of triangles
 * in the rest mesh with its owning node. Rigid parts share their local geometry.
 *
 * @also gltf nodes, imported model hierarchy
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

// Meshes made elsewhere: OBJ and glTF files, read once on first use.

export {
  PartUnreadableError,
  InvalidPartError,
  GpuFailedError,
  InvalidPanoramaError,
  InvalidSurfacesError,
  InvalidTangentsError,
  SpaceError,
  TextureDecodeError,
  TextureRangeError,
  TextureSizeError,
  TextureUnreadableError,
} from "./space/errors.ts"
/**
 * A rectangular mesh whose vertices follow a deformation grid in row order.
 * Construct one with `Space.plane`. A copy with edited buffers is a plain mesh.
 *
 * @category meshes
 */
export type Plane = Grid.Plane
export { FfmpegUnavailableError } from "@corte/runtime/Ffmpeg"

export {
  InvalidGltfError,
  InvalidObjError,
  MeshUnreadableError,
  UnknownMeshFormatError,
} from "@corte/assets/internal/meshes"

// Textures: pictures painted over meshes by their texture coordinates.

/**
 * A picture to paint meshes with, made in code: straight RGBA, `width` by `height`, row by row
 * from the top. Its clear parts are holes. A picture in a file is an `Assets.image`, and one
 * drawn every frame a `Video.texture`.
 *
 * @also procedural texture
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
 * @also procedural hdri, environment map, skybox texture, hdri
 * @category textures
 */
export interface Panorama {
  readonly width: number
  readonly height: number
  readonly rgb: Float32Array
}

const SpriteShape = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("sprite"),
    shape: Schema.optionalKey(Schema.Literal("rectangle")),
    width: Schema.optionalKey(Positive),
    height: Schema.optionalKey(Positive),
    diameter: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    kind: Schema.Literal("sprite"),
    shape: Schema.Literal("circle"),
    diameter: Schema.optionalKey(Positive),
    width: Schema.optionalKey(Schema.Never),
    height: Schema.optionalKey(Schema.Never),
  }),
])

const RibbonPoint = Schema.Struct({
  position: Vector,
  width: Schema.optionalKey(NonNegative),
  tint: Schema.optionalKey(Color),
  opacity: Schema.optionalKey(Share),
})
const RibbonShape = Schema.Struct({
  kind: Schema.Literal("ribbon"),
  points: Schema.TupleWithRest(Schema.Tuple([RibbonPoint, RibbonPoint]), [RibbonPoint]).check(
    Schema.isMaxLength(Grid.maxVertices / 2),
  ),
  width: Positive,
})

// A cloud names its captured buffer by key, or the columns the GPU packs its points from: a
// captured buffer's key or a compute run's output each. What a frame needs without reading the
// points is carried beside it: how many points, their box, the range of their own diameters,
// which the cloud's `diameter` multiplies, and whether they have colors and fade.
const PointColumn = Schema.Union([Schema.NonEmptyString, ComputedColumn])
const PointColumns = Schema.Struct({
  positions: PointColumn,
  colors: Schema.optionalKey(PointColumn),
  diameters: Schema.optionalKey(PointColumn),
  opacities: Schema.optionalKey(PointColumn),
})
const SampleCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(2))
const IsosurfaceShape = Schema.Struct({
  kind: Schema.Literal("isosurface"),
  data: PointColumn,
  cells: Schema.Tuple([SampleCount, SampleCount, SampleCount]),
  low: Vector,
  high: Vector,
  at: Schema.Literals(["corners", "centers"]),
  level: Schema.Finite,
  inside: Schema.Literals(["below", "above"]),
})
const PointsShape = Schema.Struct({
  kind: Schema.Literal("points"),
  data: Schema.Union([Schema.NonEmptyString, PointColumns]),
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxPoints })),
  low: Vector,
  high: Vector,
  diameter: Positive,
  narrowest: NonNegative,
  widest: NonNegative,
  shape: Schema.Literals(["circle", "square"]),
  colored: Schema.Boolean,
  faded: Schema.Boolean,
})

/**
 * Give a surface a wall of positive `thickness`, measured perpendicular to it in local units.
 * `side` places it behind the surface (the default), in front, or half on each side with
 * `"center"`. Give the back or rim a name in `names` to paint it with `.materials(...)`.
 * Used by procedural shapes and `Space.thicken`.
 *
 * @also shell thickness
 * @category models
 */
export const Wall = WallSchema
export type Wall = typeof Wall.Type

/**
 * The geometry a spatial element describes in a captured world. A text element names a
 * face in the film's loaded fonts, and a point cloud names its captured buffer. Placement,
 * material and deformation belong to the thing.
 *
 * @category worlds
 */
export const Shape = Schema.Union([PlaneShape, SolidShape, SpriteShape, RibbonShape, PointsShape, IsosurfaceShape])
export type Shape = typeof Shape.Type
export { Camera }
export { Pose } from "./space/pose.ts"
export { type ClosedCurve, Curve, type OpenCurve }

/**
 * What a thing is made of. Without one, it's matte, as chalk or clay, unless its mesh's surfaces
 * say otherwise, as a glTF model's do. Given `roughness`, `metalness`, `ior`, transmission,
 * anisotropy or iridescence, it shines, and reflects the sky around it, sharp when smooth and soft
 * when rough; without them it stays matte under its glow, toon bands, sheen or coat.
 *
 * Give it with a thing's `.material(...)`, beside `color`, `texture` and `normalMap`, or a part's
 * by name with `.materials({ Tires: … })`. Each layer, `coat`, `anisotropy`, `iridescence` and
 * `sheen`, is an object: there means on, `strength: 0` off. A field given `undefined` takes an edit
 * back. Where to start, by what it should look like:
 *
 * ```ts
 * import type { Space } from "corte-video"
 *
 * export const looks = {
 *   chrome: { roughness: 0.15, metalness: 1 },
 *   glass: { roughness: 0.05, transmission: 1, ior: 1.5, thickness: 0.4 },
 *   frosted: { roughness: 0.4, transmission: 1, ior: 1.5, thickness: 0.4 },
 *   carPaint: { roughness: 0.5, metalness: 0.8, coat: {} },
 *   neon: { emission: 4 }, // with the world's `bloom`
 *   cel: { toon: 3 }, // with the world's `outline`
 *   clay: { matte: true },
 *   brushedSteel: { metalness: 1, roughness: 0.3, anisotropy: { strength: 0.8 } },
 *   soapFilm: { iridescence: { thickness: 380, ior: 1.33 } }, // strongest on a dark base or metal
 *   velvet: { matte: true, sheen: { color: "#FFB0C8", roughness: 0.6 } },
 *   prism: { transmission: 1, thickness: 0.5, ior: 1.6, dispersion: 0.6 },
 *   wine: { roughness: 0.02, ior: 1.34, volume: { absorption: { color: "#7A0A1E", distance: 0.05 } } },
 * } satisfies Record<string, Space.Material>
 * ```
 *
 * `corte frame --json` says how each visible surface resolved it: `optics` (opacity, transmission,
 * ior, thickness, dispersion and `effectiveDispersion`, a volume and `effectiveVolume`), `layers`
 * (anisotropy, its direction `along`, `"none"` where the mesh has no texture coordinates,
 * iridescence and sheen) and `unread`.
 *
 * @also pbr
 * @category worlds
 */
export const Material = Schema.Struct({
  /**
   * How rough its surface is, from 0, a mirror, to 1, chalk. Once it shines, 0.5 by default.
   *
   * @also glossiness, shininess
   */
  roughness: Schema.optionalKey(Share),
  /**
   * How much of a metal it is, from 0 to 1: metal reflects in its own color. 0 by default.
   *
   * @also metallic
   */
  metalness: Schema.optionalKey(Share),
  /**
   * A clear coat over it, as lacquer on a car's paint, varnish on wood or the gloss on a phone:
   * a smooth glint and a sharp reflection of the sky on top of whatever is under it, stronger at
   * a glancing angle, where it hides more of what's under it, its glow included. `roughness` is
   * the coat's own, 0.03 by default as in Blender; `strength`, from 0 to 1, how much coat there
   * is, 1 by default, and 0 as if there were none. Under a coat, a rough or matte surface still
   * looks rough or matte. An `unlit` thing has no coat.
   *
   * @also car paint
   */
  coat: Schema.optionalKey(
    Schema.Struct({ roughness: Schema.optionalKey(Share), strength: Schema.optionalKey(Share) }),
  ),
  /**
   * Highlights and reflections drawn out in one direction across the surface, as on brushed
   * steel, a spun pot lid or a vinyl record: the fine grooves run across them. They stretch along
   * the surface's tangent, the way its texture's `u` grows, turned `rotation` degrees
   * counterclockwise seen from the front. On Space's shapes `u` runs round the axis of a sphere, a
   * cylinder and a lathe, their flat caps included, across a plane along x, and on each
   * face of a box from left to right seen from outside: on a flat cylinder, `rotation: 0` draws the
   * highlights round its middle, as a watch's sunburst dial, and `rotation: 90` out from it, as a
   * record's rings or a spun lid do. A model's or a combined mesh's `u` goes as its texture
   * coordinates do, and its surface can say the direction pixel by pixel, as glTF's
   * `anisotropyTexture` does. `strength`, from 0 to 1, is how far they
   * stretch, 1 by default, and 0 as if there were none; the surface's `roughness` is how blurred
   * they are across the stretch. It shines, as `roughness` makes it, unless it's `matte` or
   * `unlit`. A mesh with no texture coordinates has no tangent to stretch along: `corte frame`
   * says so, and its highlights stay round.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * // Brushed steel round a can: the grooves run round it, so the highlights run up and down.
   * export const can = Space.tags.cylinder.material({
   *   color: "#C8CCD0", metalness: 1, roughness: 0.3, anisotropy: { strength: 0.8, rotation: 90 },
   * })
   * ```
   *
   * @also brushed metal, anisotropic reflection
   */
  anisotropy: Schema.optionalKey(
    Schema.Struct({ strength: Schema.optionalKey(Share), rotation: Schema.optionalKey(Schema.Finite) }),
  ),
  /**
   * A film thinner than light's waves over it, as soap on a bubble, oil on water, or the oxide on
   * heated titanium: its reflections change color with the angle they're seen at, as the light
   * bouncing off its two sides adds up or cancels by color. `thickness` is the film's, in
   * nanometres, 400 by default as in glTF: round 200 to 600 shows bright bands of color, thicker
   * paler ones, and 0 none. `ior` is the film's index of refraction, 1.3 by default as soap's;
   * the further it is from the surface's own, the stronger the colors. `strength`, from 0 to 1,
   * is how much of the surface has the film, 1 by default and 0 as if there were none. It colors
   * the light the surface reflects, so it shines, as `roughness` makes it, unless it's `matte` or
   * `unlit`, and under a clear coat it lies on the surface, not on the coat. A mesh's surface can
   * say its strength and thickness pixel by pixel, as glTF's iridescence textures do.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * export const bubble = Space.tags.sphere.material({
   *   color: "#FFFFFF", transmission: 1, roughness: 0, iridescence: { thickness: 380, ior: 1.33 },
   * })
   * ```
   *
   * @also thin film
   */
  iridescence: Schema.optionalKey(
    Schema.Struct({
      strength: Schema.optionalKey(Share),
      ior: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))),
      thickness: Schema.optionalKey(NonNegative),
    }),
  ),
  /**
   * A soft glow at the edges, as the fibres of velvet, felt, a peach's fuzz or dust catch light
   * that comes from behind or skims past: brightest where the surface turns away from the eye.
   * `color` is the sheen's, white by default, and `strength`, from 0 to 1, how much of it there
   * is, 1 by default and 0 as if there were none. `roughness`, from 0 to 1, is how far round the
   * edge it spreads, 0.5 by default as in Blender: lower is a thin rim, as satin; higher spreads
   * it over the surface, as velvet. It lies over the surface and under a clear coat, and dims
   * what's under it as much as it reflects. It shows on a `matte` surface too, as on cloth, but
   * not on an `unlit` one. A mesh's surface can say its color and roughness pixel by pixel, as
   * glTF's sheen textures do.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * export const cushion = Space.tags.box.material({
   *   color: "#5A1030", matte: true, sheen: { color: "#FFB0C8", roughness: 0.4 },
   * })
   * ```
   *
   * @also fabric shader
   */
  sheen: Schema.optionalKey(
    Schema.Struct({
      color: Schema.optionalKey(Opaque),
      strength: Schema.optionalKey(Share),
      roughness: Schema.optionalKey(Share),
    }),
  ),
  /**
   * How much it glows, lit or not: 0 by default, and 1 where its mesh's surface glows in a color
   * of its own, as a glTF model's lights do, at its `emissive_strength`. Above 1 it blooms, with
   * `bloom`. It glows in its own color, or in its surface's.
   *
   * @also self illumination, glowing material
   */
  emission: Schema.optionalKey(NonNegative),
  /**
   * Coverage from 0 to 1 (default 1). Fades the entire surface, reflections included.
   * Multiplies a blended picture's alpha and each copy's opacity. Use transmission for glass.
   *
   * @also transparency
   */
  opacity: Schema.optionalKey(Share),
  /**
   * Fraction of the nonmetallic base that transmits light, from 0 (opaque) to 1 (glass).
   * The base color tints the view behind the surface, unless a `volume` colors it, and roughness
   * blurs it. Unlit and matte surfaces do not transmit. A thin pane samples the image already drawn
   * by its camera. 0 by default, and 1 with a `volume`.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * export const lens = Space.tags.sphere.material({
   *   color: "#E1F9FF", transmission: 1, ior: 1.5, thickness: 0.4, roughness: 0.05,
   * })
   * ```
   */
  transmission: Schema.optionalKey(Share),
  /** Index of refraction, at least 1. Controls dielectric reflection and bending. Defaults to 1.5. */
  ior: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))),
  /**
   * Distance along the refracted ray in the mesh's local units. Zero (default) is a thin
   * sheet with no displacement. The placement scales this distance with the mesh. A `volume`
   * measures its own depth instead.
   *
   * @also refraction depth
   */
  thickness: Schema.optionalKey(NonNegative),
  /**
   * How much the light it lets through splits into colors, as a prism, cut glass or a diamond
   * splits it: as glTF and three.js say it, 20 over the material's Abbe number, so crown glass is
   * 0.33, water and diamond 0.36, polycarbonate 0.63, and 0 none, by default. Above 1 it splits
   * more than any common material does. Red bends least and blue most, each by its own index of
   * refraction round `ior`, so the colors part where the view through it bends: only through a
   * surface with `transmission`, and a `thickness` or a `volume`, which `corte frame` reports as its
   * effective dispersion.
   */
  dispersion: Schema.optionalKey(NonNegative),
  /**
   * What fills it, as water, wine, blood, honey or milk fill what holds them. Two things happen to
   * light in there, each said on its own, and each more the farther the light goes: `absorption`
   * takes it away and colors what's left, `scattering` turns it aside. Wine and tinted glass
   * only absorb, milk hardly absorbs and scatters a lot, and the sea does both. So a pool is pale at
   * its edge and deep at its middle, a drop bright where it's thin and dark where it's thick,
   * without painting either. Distances are the world's, as glTF's `attenuationDistance` is: a thing
   * scaled up holds more of it. With neither, it's clear, and only bends the view.
   *
   * Give `volume.density` a `Space.SampledGrid` from `Space.field.toGrid` or `Space.density`.
   * Each corner holds a finite non-negative multiplier for absorption and scattering.
   * The grid moves with the object. Density varies trilinearly between the corners and
   * is zero outside the grid. Without a grid the density is 1 everywhere.
   *
   * A volume lets light through, `transmission` 1 unless the material says otherwise, and colors
   * it itself. The view bends once at entry. Instead of reading `thickness`, corte measures
   * the ray through the placed triangles. It stops at the first opaque surface it hits,
   * including hidden and offscreen objects within the view's depth range. Use a closed shell
   * wound outward in one material draw, or a single open surface like a sea over its bed.
   * Without a bed or an exit the medium has no end. For a camera inside it, use world fog.
   *
   * Like a layer, it's merged over the volume before it, a thing's or its model's. A part left out
   * stays as it was, so one that says only its `scattering` keeps the `absorption` under it. `false`
   * turns a part off, a model's too, and leaves the other part and the bending as they were.
   * `undefined` takes your own edit back, `false` included, and what the model says shows again. An
   * `absorption` is said whole. A `scattering` that leaves out its `tint` or `forward` keeps the ones
   * under it, and over a `false` starts from its defaults, white and 0. `corte frame --json` lists it
   * under `optics`, `false` where a part is off, with how much it takes and scatters of each color a
   * unit, and `effectiveVolume` false where nothing lets light through to it.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * // A drop of blood 8 mm across, bright red at its rim and dark at its middle.
   * export const drop = Space.tags.sphere.geometry({ radius: 0.004 }).material({
   *   roughness: 0.06, ior: 1.35,
   *   volume: { absorption: { color: "#620008", distance: 0.002 }, scattering: { distance: 0.013, tint: "#FF004B" } },
   * })
   * // Milk: light goes a millimetre in it before it's turned aside, and none is taken.
   * export const milk = Space.tags.sphere.material({
   *   roughness: 0.2, ior: 1.35, volume: { scattering: { distance: 0.001, tint: "#FFF8E8" } },
   * })
   * // A sea, its depth measured to the bed under it.
   * export const sea = Space.tags.plane.material({
   *   roughness: 0.03, ior: 1.33,
   *   volume: {
   *     absorption: { color: "#2E8C8A", distance: 4 },
   *     scattering: { distance: 8, tint: "#88DDFF", forward: 0.6 },
   *   },
   * })
   * ```
   *
   * @also liquid, participating medium
   */
  volume: Schema.optionalKey(
    Schema.Struct({
      /**
       * The light it takes: after `distance` units of the world in it, white light has turned
       * `color`, and after twice as far, `color` times itself. Clear water turns pale blue-green
       * after some metres, blood dark red after a couple of millimetres. White takes nothing. A
       * color written as linear light, `color(srgb-linear 0.996 1 1)`, isn't rounded. `false` takes
       * none, whatever the volume under it does.
       *
       * @also attenuation, Beer-Lambert, tinted glass
       */
      absorption: Schema.optionalKey(
        Schema.Union([Schema.Struct({ color: Unrounded, distance: Positive }), Schema.Literal(false)]),
      ),
      /**
       * The light it turns aside: `distance` is how far light goes in it, in units of the world,
       * before it's scattered once, on average, whatever it absorbs. Shorter is cloudier: a
       * millimetre in milk, metres in the sea. What's behind it fades by that much, and where the
       * sun, points and spots reach, shadows of what's solid included, and the sky from above, it
       * glows with what it sends to the eye.
       *
       * `tint`, white by default, says how much of each color it scatters beside the others: its
       * strongest channel at `distance` and the rest less often, in linear light. So a dark tint
       * scatters as much as a bright one of its hue, only `distance` says how much, and black is
       * refused. It shows where the volume is thin. Where it's deep and nothing is absorbed, all the
       * light comes back out whatever this says, and it's white: `absorption` colors it there.
       * `forward` is how much more of the light goes on ahead than aside, as the fog's
       * `scatter.forward`: from 0, every way alike, by default, to 0.9. `false` turns none aside,
       * whatever the volume under it does.
       *
       * @also subsurface scattering, translucency, cloudy, milky
       */
      scattering: Schema.optionalKey(
        Schema.Union([
          Schema.Struct({
            tint: Schema.optionalKey(Proportions),
            distance: Positive,
            forward: Schema.optionalKey(Forward),
          }),
          Schema.Literal(false),
        ]),
      ),
      /** Scalar multiplier for absorption and scattering in local coordinates. */
      density: Schema.optionalKey(Schema.instanceOf(SampledGrid)),
    }),
  ),
  /**
   * Matte, as chalk or clay, whatever else says it shines: no glints and no reflections, its
   * roughness, metalness, anisotropy, iridescence and their maps unread. It's how a thing without
   * a material is drawn, and what takes a glTF model's part back to it:
   * `materials: { Tires: { matte: true } }`. Its glow, toon bands, sheen and coat stay, a coat a
   * thing's `material` gives all of it included: take it off with `coat: { strength: 0 }`.
   * `false` takes back a `matte: true` under it, as `materials` over a thing's `material`.
   */
  matte: Schema.optionalKey(Schema.Boolean),
  /**
   * Toon shading: light in this many bands instead of smoothly, and hard highlights.
   *
   * @also cartoon shader
   */
  toon: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))),
  /**
   * Shows its color and texture as they are, whatever the light: no sun, lamps, shading,
   * environment lighting or darker corners, though fog still veils it with distance.
   * An explicit flat mirror still mixes its camera image over this base. A screen showing a
   * scene, a sign, a sprite, a backdrop. `emission` still makes it glow on top.
   *
   * @also flat color, shadeless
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
   *
   * @also backface culling, two sided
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
