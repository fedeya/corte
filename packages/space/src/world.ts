import { Layer } from "./pass.ts"
import * as Detail from "./engine/detail.ts"
import * as Groups from "./engine/groups.ts"
import * as Schema from "effect/Schema"
import type * as Assets from "@corte/core/Assets"
import * as Deform from "@corte/core/Deform"
import { Camera, Material, type Panorama, Pose, Shape, type Wall, type Texture, type Vec3 } from "@corte/core/Space"
import {
  BoundShader,
  CameraNode,
  ComputedColumn,
  maxPoints,
  checkVariants,
  Color as Tint,
  Opaque as Color,
  placed,
  type Row,
  Share,
  Forward,
  Hinge as Hinged,
  Slide as Sliding,
} from "@corte/core/internal/space-engine"

// A captured world and its shutter samples are the parameters of the spatial pixel source.
const Vector = Camera.fields.position
const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const [PlaneShape, SolidShape, SpriteShape, RibbonShape, PointsShape, IsosurfaceShape] = Shape.members

const scatter = {
  /**
   * How much of its light shows in a fog that scatters (see `Space.Fog`), as a share of the
   * fog's `scatter`: 1 by default. 0 keeps it out of the air, as a fill light that's only there to
   * light things.
   */
  scatter: Schema.optionalKey(NonNegative),
}

/**
 * Shadows from one light, evaluated at each shutter sample. Omit, use true or give an empty
 * object for automatic settings. Use false to disable. A later shadow value
 * replaces the whole preset. Surfaces and fog share the depth maps.
 * A point defaults to 682 texels per face, a spot to 2048 and the sun adapts
 * to the picture. The sun softens edges by 0.05 world units on surfaces.
 * Lamps filter across a few texels unless you set a world-space radius.
 * Leave `bias` and `normalBias` to work themselves out unless a surface shows stripes or
 * shadows float off what casts them. `corte frame --json` lists each light under `lights`
 * with whether it's shadowed and its settings, and each surface's participation under `shadowSurfaces`.
 *
 * @also cast shadows
 * @category worlds
 */
export const Shadow = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    cast: Schema.optionalKey(Schema.Never),
    receive: Schema.optionalKey(Schema.Never),
    /** Texels per side of each view, 1 to 4096. A point uses six views. */
    resolution: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 }))),
    /** Filter radius in world units. Zero keeps the edge sharp. */
    softness: Schema.optionalKey(NonNegative),
    /** Share of blocked direct light to remove, from 0 to 1. Defaults to 1. */
    intensity: Schema.optionalKey(Share),
    /** Added to normalized comparison depth after automatic bias. Negative values reduce self-shadowing. */
    bias: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 }))),
    /** Move the receiving surface along its normal in world units, replacing the automatic offset. */
    normalBias: Schema.optionalKey(NonNegative),
  }),
])
export type Shadow = typeof Shadow.Type

const Participation = Schema.Union([
  Schema.Boolean,
  Schema.Struct({ cast: Schema.Boolean, receive: Schema.optionalKey(Schema.Boolean) }),
  Schema.Struct({ cast: Schema.optionalKey(Schema.Boolean), receive: Schema.Boolean }),
])
export type Participation = typeof Participation.Type

/**
 * A straight run a part moves along from its `position`, in its group's axes and units, with a
 * stop at either end: a drawer on its rails, a barrel out of a lens, a sheet through a slot.
 * `travel` is held between `min` and `max`, so a part driven past a stop rests on it, exactly.
 * Only the direction of `axis` counts. Give it as a thing's or a group's `slide`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A drawer that runs out of its cabinet toward the front, 0.45 at most.
 * export const drawer = (travel: number): Space.Slide => ({ axis: [0, 0, 1], travel, min: 0, max: 0.45 })
 * ```
 *
 * @also prismatic, linear travel
 * @category worlds
 */
export const Slide: typeof Sliding = Sliding
/** @category worlds */
export type Slide = typeof Sliding.Type

/**
 * A turn round a line through a part's `anchor`, in degrees, with a stop at either end: a lid on
 * its hinge, a door, a lever. `axis` is a direction in the part's group's axes; a positive
 * `angle` is counterclockwise seen from its positive end, as a `rotation` turns. `angle` is held
 * between `min` and `max`, so a lid swung past its stop rests on it, exactly. Give it as a
 * thing's or a group's `hinge`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A lid hinged on its back edge, along x, opening up to 110 degrees.
 * export const lid = (angle: number): Space.Hinge => ({ axis: [-1, 0, 0], angle, min: 0, max: 110 })
 * ```
 *
 * @also revolute, rotate around pivot
 * @category worlds
 */
export const Hinge: typeof Hinged = Hinged
/** @category worlds */
export type Hinge = typeof Hinged.Type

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
   * Things block sunlight by default. Set `shadow: false` to disable shadows. `softness` is how far a shadow's edge
   * spreads, in world units: 0.05 by default, 0 for a hard edge.
   */
  shadow: Schema.optionalKey(Shadow),
  ...scatter,
})
export type Light = typeof Light.Type

const Field = Schema.Struct({ name: Schema.NonEmptyString, params: Schema.Json })
// The captured grid carries its column key or producing run, never the samples.
const VolumeGrid = Schema.Struct({
  free: Schema.optionalKey(Schema.Literal(true)),
  cells: IsosurfaceShape.fields.cells,
  low: IsosurfaceShape.fields.low,
  high: IsosurfaceShape.fields.high,
  values: Schema.Union([Schema.String.check(Schema.isPattern(/^column\/[0-9a-f]{64}$/)), ComputedColumn]),
})
export type VolumeGrid = typeof VolumeGrid.Type
const Applied = Schema.Struct({
  ...Material.fields,
  volumeGrid: Schema.optionalKey(VolumeGrid.pipe(Schema.brand("CapturedVolumeGrid"), Schema.toType)),
  layer: Schema.optionalKey(Schema.NonEmptyString),
  shader: Schema.optionalKey(Schema.NullOr(BoundShader)),
})

const EnvironmentReflection = Schema.Literals(["sky", "surroundings"])

/**
 * Where a matte surface's light from all round comes from: `"sky"`, the world's sky or panorama
 * (the default), or `"surroundings"`, what's round it as well. It's the matte twin of
 * `reflections: "surroundings"`: a lit red panel beside a white housing tints the face toward it
 * red, as a bounce card does on a set, whether the camera sees the panel or not; less the farther
 * the panel is or the more it turns away; and not at all past something opaque between them.
 *
 * - It replaces light as well as adding it: what's round a thing hides the sky behind it, so a
 *   thing in a dark room gets darker, and one by a lit wall takes the wall's color. What glows
 *   lights what's round it too: a screen's blue on a face. The sun and the lamps reach it as before.
 * - A mesh or a group with `"surroundings"` sees the world from the middle of its bounds at each
 *   shutter sample, as `"surroundings"` reflections do, and shares that view with them. It leaves
 *   out its own things, so they don't light each other: keep the panel out of the housing's group,
 *   or give each part that should pick up another's color its own `"surroundings"`. A part with
 *   `"sky"` inside such a group isn't lit by what it sees, and still belongs to it.
 * - What lights it is what the world shows from there: things lit by the sun and lamps, shadows
 *   and fog included, and their own glow. One bounce: in a mirror, and in what a group sees,
 *   things are lit by the sky alone.
 * - Each group or mesh with `"surroundings"` draws the world six more times a frame, small, and a
 *   world draws what at most 21 of them see. `corte frame` lists them.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A white housing beside a red card a spot lights from above: the face toward the card is
 * // tinted red, and isn't when the card moves away.
 * export const housing = (card: Space.Vec3): ReadonlyArray<Space.Thing | Space.Group> => [
 *   { ambient: "surroundings", things: [{ mesh: { kind: "box" }, color: "#E0E0E0" }] },
 *   { mesh: { kind: "box" }, position: card, rotation: [0, 0, 45], scale: [1.2, 0.02, 1.2], color: "#D02010" },
 * ]
 * ```
 *
 * @also indirect light, color bleeding
 * @category worlds
 */
export const Ambient = Schema.Literals(["sky", "surroundings"])
export type Ambient = typeof Ambient.Type

// Only an individual plane can select its own rest plane for material lighting.
export const SharedReflections = Schema.Union([
  EnvironmentReflection,
  Schema.Literal("mirror"),
  Schema.Struct({
    kind: Schema.Literal("mirror"),
    /** Reflected share from 0 to 1. Defaults to 1. Zero removes the mirror pass. */
    strength: Schema.optionalKey(Share),
    /** Distance softening from 0 to 1. Defaults to 0, a sharp reflection. */
    roughness: Schema.optionalKey(Share),
    /** Additional blur radius in raster pixels. Defaults to 0. */
    blur: Schema.optionalKey(NonNegative),
    /** Layers to omit from the reflected view. Their shadows remain. */
    exclude: Schema.optionalKey(Schema.Array(Layer)),
  }),
])

/**
 * Choose what a surface reflects. Use `"sky"` for the world's sky or panorama (the default),
 * `"surroundings"` for nearby scenery, `"planar"` for a wet floor or waves, or `"mirror"` for a flat mirror.
 *
 * - A mesh or group with `"surroundings"` sees the scene from the center of its bounds at
 *   each shutter sample. It can reflect objects behind the camera. The renderer corrects for
 *   distance and softens the base and clear coat according to their own roughness.
 * - A capture leaves out the entire object. Group a car's body, wheels and glass to share
 *   one capture. Keep the road outside the group so it appears in the paint.
 * - An inner group can choose `"sky"` and still belongs to the object the outer group omits.
 *   An inner group with `"surroundings"` gets its own capture. Each copy in `h.instances`
 *   gets its own view of the other copies.
 * - Reflections have one bounce. A local capture sees a mirror's base material, and shiny
 *   surfaces in captures and camera passes reflect the sky.
 * - `"planar"` on a plane in perspective takes nearby light from a view reflected across its
 *   local XY plane at rest. The base follows the shaded normal and the coat follows the
 *   interpolated geometry normal. Each uses its own roughness and Fresnel response. A vertex
 *   shader can move the plane within its declared displacement. A field or grid can bend it
 *   too. Give the material a specular finish such as roughness or a coat. A view holds one layer of
 *   depth. Directions it misses keep the sky, and a hidden object can disappear.
 * - `"mirror"` reflects the camera across each flat XY surface, following its placement. For a
 *   fixed mix use `{ kind: "mirror", strength: 0.7, roughness: 0.2, blur: 2 }`. A miss shows
 *   the base material. Coplanar receivers share a view when their exclusions match. Mirrors
 *   omit one another. Use `Space.pass` to specify an explicit reflection plane.
 * - Choose `"planar"` on individual planes. Other choices can also go on a group. A surface's
 *   own setting wins. Use `.materials({ Glass: { reflections: "mirror" } })` to select one
 *   named part. Mirror strength mixes a camera image over the existing base, including
 *   inherited lighting. Zero keeps that base and removes the pass. A mirror still works
 *   over an unlit or matte base. A custom shader needs to read its own `Space.pass` instead.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A chrome kettle on a turntable that shows the plate under it and whatever's round the studio.
 * export const kettle = (spin: number): Space.Group => ({
 *   rotation: [0, spin, 0],
 *   things: [
 *     { mesh: { kind: "cylinder", radius: 1.2, height: 0.1 }, color: "#222222" },
 *     {
 *       reflections: "surroundings",
 *       position: [0, 0.05, 0],
 *       things: [{ mesh: { kind: "sphere" }, color: "#E4E8EC", material: { metalness: 1, roughness: 0.04 } }],
 *     },
 *   ],
 * })
 * ```
 *
 * @also planar reflection
 * @category worlds
 */
export const Reflections = Schema.Union([...SharedReflections.members, Schema.Literal("planar")])
export type Reflections = typeof Reflections.Type

const NamedMaterial = Schema.Struct({
  ...Applied.fields,
  reflections: Schema.optionalKey(SharedReflections),
  ambient: Schema.optionalKey(Ambient),
  color: Schema.optionalKey(Color),
  texture: Schema.optionalKey(Schema.NonEmptyString),
  normalMap: Schema.optionalKey(Schema.NonEmptyString),
})
const NamedThing = Schema.Struct({
  mesh: Schema.NonEmptyString,
  reflections: Schema.optionalKey(Reflections),
  /** Where its light from all round comes from: the sky, or what's round it too. See `Space.Ambient`. */
  ambient: Schema.optionalKey(Ambient),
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
  /**
   * A boolean controls casting alone. Use { cast, receive } for independent choices.
   * Receives by default. Blended composites and transmitting surfaces default to no
   * casting. Other surfaces cast at opacity 0.5 and above.
   */
  shadow: Schema.optionalKey(Participation),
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
   * import { Assets, Space } from "corte-video"
   * import { Effect } from "effect"
   *
   * const car = Assets.model(new URL("./car.glb", import.meta.url), { size: 4 })
   *
   * // Its parts' names, as `materials` takes them: "Paint", "Tires", "Glass".
   * export const parts = Effect.map(Space.read(car), (mesh) => new Set(mesh.surfaces?.flatMap(({ name }) => name ?? [])))
   * ```
   */
  materials: Schema.optionalKey(Schema.Record(Schema.String, NamedMaterial)),
  ...Pose.fields,
})
const generated = {
  ...NamedThing.fields,
  reflections: Schema.optionalKey(EnvironmentReflection),
  materials: Schema.optionalKey(Schema.Never),
  animation: Schema.optionalKey(Schema.Never),
  nodes: Schema.optionalKey(Schema.Never),
}
const facing = {
  ...generated,
  shadow: Schema.optionalKey(Schema.Never),
  deformation: Schema.optionalKey(Schema.Never),
  ambient: Schema.optionalKey(Schema.Never),
}
const Sprite = Schema.Struct({
  ...facing,
  mesh: SpriteShape,
  rotation: Schema.optionalKey(Schema.Never),
  // A card faces the camera and rolls round its middle: it has no point of its own to turn round.
  anchor: Schema.optionalKey(Schema.Never),
  hinge: Schema.optionalKey(Schema.Never),
  roll: Schema.optionalKey(Schema.Finite),
  target: Schema.optionalKey(Schema.Never),
  up: Schema.optionalKey(Schema.Never),
})
const Ribbon = Schema.Struct({ ...facing, mesh: RibbonShape })
const Isosurface = Schema.Struct({
  ...generated,
  mesh: IsosurfaceShape,
  deformation: Schema.optionalKey(Schema.Never),
  texture: Schema.optionalKey(Schema.Never),
  normalMap: Schema.optionalKey(Schema.Never),
})
const Points = Schema.Struct({ ...facing, mesh: PointsShape })
// A wall turns even a plane into a solid. Only the original sheet has a
// deformation grid or can act as a mirror. Only a wall has named surfaces.
const InlinePlane = Schema.Struct({
  ...generated,
  mesh: Schema.Struct({ ...PlaneShape.fields, wall: Schema.optionalKey(Schema.Never) }),
  reflections: Schema.optionalKey(Reflections),
})
const InlineShape = Schema.Struct({
  ...generated,
  mesh: SolidShape.pipe(
    Schema.refine((shape): shape is typeof shape & { readonly wall?: never } => !("wall" in shape)),
    Schema.toType,
  ),
  deformation: Schema.optionalKey(Field),
})
const Modeled = Schema.Union([PlaneShape, SolidShape])
const Walled = Schema.Struct({
  ...generated,
  mesh: Modeled.pipe(
    Schema.refine(
      (shape): shape is Exclude<typeof shape, { readonly kind: "text" }> & { readonly wall: Wall } =>
        shape.kind !== "text" && "wall" in shape,
    ),
    Schema.toType,
  ),
  deformation: Schema.optionalKey(Field),
  materials: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({ ...NamedMaterial.fields, reflections: Schema.optionalKey(EnvironmentReflection) }),
    ),
  ),
})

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
export const Thing = Schema.Union([NamedThing, InlinePlane, InlineShape, Walled, Sprite, Ribbon, Points, Isosurface])
/**
 * One thing in a world drawn by a source whose meshes are `Names`: `Space.Thing<"cow" | "floor">`
 * names one of them, and any other name doesn't compile. Without `Names`, any name.
 */
export type Thing<Names extends string = string> =
  | (Omit<typeof NamedThing.Type, "mesh"> & { readonly mesh: Names })
  | typeof InlinePlane.Type
  | typeof InlineShape.Type
  | typeof Walled.Type
  | typeof Sprite.Type
  | typeof Ribbon.Type
  | typeof Points.Type
  | typeof Isosurface.Type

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
  /**
   * Which copy this row is, whatever its place in the list: reorder the rows, or add one before it,
   * and it's still the same copy. No other row of the batch has it, whichever variant it shows.
   * Without one, a copy is known by its row's index. `Space.Hit` gives it in its `rows`. A shader's
   * instance attributes go by index: make them from the same sorted list as the rows.
   */
  key: Schema.optionalKey(Schema.String),
  variant: Schema.optionalKey(Schema.NonEmptyString),
  tint: Schema.optionalKey(Tint),
  /** Additional degrees of camera-relative roll for every sprite in this copy. */
  spriteRoll: Schema.optionalKey(Schema.Finite),
  /** Displacement over one exposure, in the batch's axes. Each camera
   * stretches the sprite by its projected length. Nested batches inherit
   * the nearest supplied travel. Give [0, 0, 0] to clear it. See Space.streak. */
  spriteTravel: Schema.optionalKey(Vector),
  opacity: Schema.optionalKey(Share),
})

/**
 * A placement and optional color and opacity for one copy in `h.instances.placements`.
 * Use `Space.Instance<"open" | "closed">` for rows that select a named variant.
 * Omit `variant` for ordinary children.
 *
 * @category worlds
 */
export type Instance<K extends string = never> = Row<Omit<typeof Instance.Type, "variant">, K>

const CopyColumn = Schema.Union([Schema.NonEmptyString, ComputedColumn])

/**
 * Copies of a batch placed on the GPU from columns, as `h.instances.placements` takes them in
 * `Space.InstanceColumns`: each column a captured array's key or a compute run's output. What a
 * frame needs without reading the copies is carried beside them: how many, the box of their
 * positions, their largest scale on each axis, and whether they turn.
 *
 * @category worlds
 */
export const Copies = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxPoints })),
  positions: CopyColumn,
  rotations: Schema.optionalKey(CopyColumn),
  scales: Schema.optionalKey(CopyColumn),
  scaleSize: Schema.Literals([1, 3]),
  tints: Schema.optionalKey(CopyColumn),
  low: Vector,
  high: Vector,
  scale: Vector,
  turned: Schema.Boolean,
})
export type Copies = typeof Copies.Type

/**
 * Things placed together: moved, turned and sized as one, each inside it placed relative to it.
 * A character whose arms swing from its shoulders is a group of a body and two arms, each arm a
 * group turned at the shoulder. A group faces a `target` as a thing does: a head with its eyes,
 * following a fly.
 *
 * @category worlds
 */
export type Group<Names extends string = string> = Placement &
  Reflecting &
  (
    | {
        readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
        readonly placements?: ReadonlyArray<Instance>
        readonly copies?: never
      }
    | {
        readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
        readonly copies: Copies
        readonly placements?: never
      }
    | { readonly levels: ReadonlyArray<DetailLevel<Names>>; readonly copies?: never }
    | {
        readonly variants: ReadonlyArray<{
          readonly name: string
          readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
        }>
        readonly placements: ReadonlyArray<Instance<string>>
        readonly copies?: never
      }
  )

/**
 * One version of a part with levels of detail, in a group's `levels`, finest first. Each view
 * draws the first level whose `pictureHeight` is taller than its picture where the group stands:
 * how much of the group's world the picture takes in, top to bottom, at its origin, in the group's
 * own units. So the lens counts, an orthographic camera's `height` too, and the group's size: a
 * level is drawn while the part looks at least as big as it says. At exactly `pictureHeight`, the
 * next level is drawn. Each `pictureHeight` is greater than the one before. The last level may go
 * without one, and is then drawn however small the part looks; with one, a view where the picture
 * is taller draws none. See `h.detail`.
 *
 * @also lod
 * @category worlds
 */
export interface DetailLevel<Names extends string = string> {
  readonly pictureHeight?: number
  readonly things: ReadonlyArray<Thing<Names> | Group<Names>>
}
/** What a group's shiny surfaces reflect, and where its matte ones' light from all round comes from. */
interface Reflecting {
  /** What the surfaces inside reflect by default. See `Space.Reflections`. */
  readonly reflections?: typeof SharedReflections.Type
  /** Where the light from all round of the surfaces inside comes from by default. See `Space.Ambient`. */
  readonly ambient?: Ambient
}

const parts = Schema.Array(Schema.Union([Thing, Schema.suspend((): Schema.Codec<Group> => Group)]))
/** One version of a part in a group's `levels`. See `Space.DetailLevel`. @category worlds */
export const DetailLevel = Schema.Struct({ pictureHeight: Schema.optionalKey(Positive), things: parts })
const single = Schema.Array(Schema.Struct({ ...Instance.fields, variant: Schema.optionalKey(Schema.Never) })).check(
  Groups.distinctKeys,
)
const selected = Schema.Array(Schema.Struct({ ...Instance.fields, variant: Schema.NonEmptyString })).check(
  Groups.distinctKeys,
)
const reflecting = { reflections: Schema.optionalKey(SharedReflections), ambient: Schema.optionalKey(Ambient) }
export const Group: Schema.Codec<Group> = Schema.Union([
  // Before rows, which would otherwise take copies as a group with excess fields.
  Schema.Struct({
    ...placed,
    ...reflecting,
    things: parts,
    copies: Copies,
    placements: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    ...placed,
    ...reflecting,
    things: parts,
    placements: Schema.optionalKey(single),
    copies: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    ...placed,
    ...reflecting,
    variants: Schema.Array(Schema.Struct({ name: Schema.NonEmptyString, things: parts })),
    placements: selected,
    copies: Schema.optionalKey(Schema.Never),
  }).check(
    Schema.makeFilter(({ placements, variants }) =>
      checkVariants(
        placements,
        variants.map((v) => v.name),
      ),
    ),
  ),
  Schema.Struct({
    ...placed,
    ...reflecting,
    levels: Schema.Array(DetailLevel),
    copies: Schema.optionalKey(Schema.Never),
  }).check(Schema.makeFilter(({ levels }) => Detail.issue(levels) ?? true)),
])

/**
 * A light that shines every way from a point, as a bulb does, as far as `range`.
 *
 * @also lamp, omni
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
  /**
   * Cast shadows in all directions on surfaces and in scattering fog. Use false to disable.
   * A point light draws casters from six directions, a spot from just one.
   */
  shadow: Schema.optionalKey(Shadow),
  ...scatter,
})

export type PointLight = typeof PointLight.Type

/**
 * A light that shines from a point toward `target` in a cone `angle` degrees wide, as a stage
 * light does, its edge as soft as `softness`; it casts shadows unless `shadow` is false.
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
  /** Things in the cone cast shadows on surfaces and in scattering fog unless this is false. */
  shadow: Schema.optionalKey(Shadow),
  ...scatter,
})

export type SpotLight = typeof SpotLight.Type

/**
 * A lit rectangle `width` by `height`, its middle at `position` and its face toward `target`, as a
 * softbox, an LED panel or a window is. Each point of its face sends the same light, so the light
 * round its target follows from its size and where it is, as light does: a big or near panel wraps
 * a soft, wide gradient round a thing, a small or far one a harder, narrower one that falls off by
 * the square of the distance, and a shiny thing shows it as a highlight its shape and size, sharp
 * on a smooth one and spread on a rough one.
 *
 * - `intensity` sets the brightness at `target` with a clear path from the whole panel. At the
 *   default of 1, a white matte card there facing the panel's middle looks as bright as its
 *   `color`, whatever its size and distance. A larger panel softens the light. An object between
 *   the panel and the card can reduce the light that reaches it.
 * - It shines from its front only, casts shadows by default, and it isn't drawn: put a plane
 *   there, `unlit`, to see the panel itself. It shows in a fog that scatters, as lamps do.
 * - `up` turns it round its aim: its height runs as near to `up` as it can, `[0, 1, 0]` by default.
 *   Aimed straight along `up`, as a top light aimed down is, its height runs along z: give it an
 *   `up` to choose.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const key: Space.RectAreaLight = {
 *   kind: "rectArea",
 *   position: [-2, 2.5, 2],
 *   target: [0, 0.5, 0],
 *   width: 1.5,
 *   height: 1,
 *   color: "#FFF4E8",
 * }
 * ```
 *
 * @category worlds
 */
export const RectAreaLight = Schema.Struct({
  kind: Schema.Literal("rectArea"),
  /** Where its middle is. */
  position: Vector,
  /** What its face points at: the origin by default. */
  target: Schema.optionalKey(Vector),
  /** Which way its height runs, as near as it can while it faces its target: `[0, 1, 0]` by default. */
  up: Schema.optionalKey(Vector),
  /** How wide it is, along its bottom edge. */
  width: Positive,
  /** How tall it is, toward `up`. */
  height: Positive,
  color: Color,
  /** Whether things can block this panel. Defaults to true. */
  shadow: Schema.optionalKey(Schema.Boolean),
  /** Brightness at the target with the whole panel unobstructed. Defaults to 1. */
  intensity: Schema.optionalKey(NonNegative),
  ...scatter,
}).check(
  Schema.makeFilter(
    ({ position, target = [0, 0, 0] }) =>
      position.some((x, i) => x !== target[i]) || "Aim the rectangle light at a point other than its middle",
  ),
)

export type RectAreaLight = typeof RectAreaLight.Type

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
 * @also skybox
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
  groups: Schema.Array(
    Schema.Struct({ ...placed, placements: Schema.optionalKey(Schema.Array(Instance).check(Groups.distinctKeys)) }),
  ),
  ...Pose.fields,
})

/**
 * Fog: things fade into its `color` with distance from the camera, not at all up to `near`,
 * wholly past `far`, and, with a `height`, it lies low: whole up to `base`, thinning above it, the
 * faster the greater `falloff`. Its `color` is the light it has from all round.
 *
 * Give it a `scatter` and the light of the lamps and the sun shows in it, as it does in real fog:
 * a lamp's beam, the sun's shafts between trees, headlights in rain, a projector's cone in a
 * cinema, with the lamp itself in the frame or out of it. Each light lights the fog it crosses as
 * it lights things. What casts shadows from a panel, a point light, a spot or the sun shadows the
 * fog behind it too, and what's between the camera and the light hides the part behind it. The
 * fog is as thick there as it fades things there, so the air nearer the camera than `near` is
 * clear and shows no light: keep `near` short of the beams.
 *
 * - `scatter.strength`: how bright the light shows, 1 by default: as bright as a white wall the
 *   light falls on square, where the fog is whole. A beam a few units across in a fog `far` sixty
 *   units off holds little fog, so it shows dim: raise it, or the lamp's `intensity`.
 * - `scatter.forward`: how much more of the light goes on ahead, along its way, than aside, as
 *   fog's droplets send it: from 0, the same every way, to 0.9, almost all ahead. 0.2 by default.
 *   Raise it to make lamps facing the camera flare in the fog and beams seen across dim.
 *
 * Each lamp's and the sun's `scatter` scales its share, 1 by default: 0 keeps a fill light out of
 * the air. The world's `rays` are another thing: streaks from the sun where it shows in the
 * picture, through clear air, drawn over it. `corte frame --json` lists the fog's `strength` and
 * `forward` and each light it shows under `scattering`, and says which light it through things.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * // A lighthouse's beam turning through the night fog over the sea, the lamp above the frame.
 * export const Beam = Space.view({
 *   name: "Beam",
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const turn = (h.reads.time.age * 40 * Math.PI) / 180
 *     return h.world
 *       .camera({ position: [0, 2, 14], target: [0, 4, 0], projection: { kind: "perspective", fov: 50 } })
 *       .environment({
 *         light: false,
 *         background: "#05070C",
 *         fog: { color: "#0B1220", near: 2, far: 60, height: { base: 3, falloff: 0.2 }, scatter: { strength: 2 } },
 *       })
 *       .children(
 *         h.box.geometry({ width: 2, height: 16, depth: 2 }).position([0, 0, -6]).material({ color: "#D9D4C7" }),
 *         h.spotLight
 *           .position([0, 9, -6])
 *           .target({ world: [Math.sin(turn) * 40, 6, -6 + Math.cos(turn) * 40] })
 *           .style({ color: "#FFF1D0", intensity: 6, range: 80, angle: 10, softness: 0.5, shadow: true }),
 *       )
 *   },
 * })
 * ```
 *
 * @also mist, haze, volumetric light, volumetric fog
 * @category worlds
 */
export const Fog = Schema.Struct({
  color: Color,
  near: NonNegative,
  far: Positive,
  height: Schema.optionalKey(Schema.Struct({ base: Schema.Finite, falloff: Positive })),
  scatter: Schema.optionalKey(
    Schema.Struct({ strength: Schema.optionalKey(NonNegative), forward: Schema.optionalKey(Forward) }),
  ),
}).check(Schema.makeFilter((fog) => fog.far > fog.near || "Fog's far must be beyond its near"))
export type Fog = typeof Fog.Type

/**
 * What a 3D source draws each frame. A captured camera or light selection holds a model key,
 * the sampled pose and its enclosing placements, so each shutter sample can stand alone.
 *
 * @also scene graph, 3d scene
 * @category worlds
 */
export const World = Schema.Struct({
  post: Schema.optionalKey(Schema.Array(BoundShader)),
  camera: Schema.Union([Camera, CameraNode]),
  importedLights: Schema.optionalKey(Schema.Array(LampNodes)),
  /** Set false to omit the default sun and ambient light even without an imported rig. */
  light: Schema.optionalKey(Schema.Union([Light, Schema.Literal(false)])),
  things: Schema.Array(Schema.Union([Thing, Group])),
  /**
   * Paints what no thing covers, where no sky is drawn; clear by default.
   *
   * @also clear color, transparent background
   */
  background: Schema.optionalKey(Color),
  /**
   * Smooths the edges of things, with four samples a pixel: on by default. Turn it off for hard,
   * stepped edges, as pixel art has.
   */
  antialias: Schema.optionalKey(Schema.Boolean),
  /**
   * Things fade into `color` with distance from the camera: not at all up to `near`, wholly past
   * `far`. Make the background the same color and the world goes on into a haze. Give it a
   * `scatter` and the light of the lamps and the sun shows in it too: see `Space.Fog`.
   */
  fog: Schema.optionalKey(Fog),
  /**
   * Ambient occlusion: less of the light from all round reaches a surface where other things
   * crowd it within `radius` world units: in corners and creases, under a lid, where a thing
   * stands on the ground. A ray out of the surface that meets a thing before it's `radius` long
   * brings none of that light, as Blender's ambient occlusion counts it, and `strength`, from 0 to
   * 1 and 1 by default, is the share of what those rays would bring that's hidden.
   *
   * It hides only the light from all round: the light's `ambient` share, a sky's light, and the
   * sky that shiny things reflect. The sun, lamps and what glows reach a surface as they do, so a
   * crevice can only grow as dark as that light leaves it: under a light's default `ambient` of
   * 0.07 it barely shows, and a larger share or a sky makes it plain. Solid things hide the light
   * from each other, those that cast no shadow too; clear things neither hide it nor lose it, and
   * `unlit` things don't lose it.
   *
   * The camera looks up to a tenth of the picture's longer side past each edge, within the GPU's
   * texture limit. A thing wholly hidden behind another or outside that area hides no light.
   */
  occlusion: Schema.optionalKey(Schema.Struct({ radius: Positive, strength: Schema.optionalKey(Share) })),
  /** Lamps besides the sun: points, spots and lit rectangles, each its own color. */
  lights: Schema.optionalKey(Schema.Array(Schema.Union([PointLight, SpotLight, RectAreaLight]))),
  /** What's all round the world, lighting it from everywhere: see `Space.Sky`. */
  sky: Schema.optionalKey(Sky),
  /**
   * What's brighter than `threshold` glows, `radius` pixels round, by `strength`. The threshold is
   * light, as `ambient` is: 1 is white, and `#808080` is 0.22.
   *
   * @also glow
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
   *
   * @also ink edges, edge detection
   */
  outline: Schema.optionalKey(
    Schema.Struct({
      color: Schema.optionalKey(Color),
      width: Schema.optionalKey(Positive),
      depth: Schema.optionalKey(Positive),
      normal: Schema.optionalKey(Positive),
    }),
  ),
  /**
   * Rays of sunlight through the gaps between things, as strong as `strength`, fading by `decay`:
   * streaks drawn over the picture from where the sun shows in it, in clear air too. For light
   * seen in the fog it crosses, wherever the sun is, give the fog a `scatter` (see `Space.Fog`).
   *
   * @also god rays, light shafts, crepuscular rays
   */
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
   *
   * @also tonemapping, highlight rolloff
   */
  tone: Schema.optionalKey(Schema.Literals(["agx", "neutral"])),
  /**
   * How much brighter the picture's light is before its `tone`, in stops, as a camera's
   * exposure: 1 doubles it, -1 halves it, 0 by default, from -16 to 16. Bloom sees the light
   * before it. With `h.space(...).shutter(...)`, each sample scales its own light before averaging.
   * An enclosing `Video.shutter` averages finished pictures, after their tone curves.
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
 * Each moment applies its own `exposure` to linear light, leaving opacity unchanged.
 * All moments share one `antialias` setting and one `tone` curve, applied to the average.
 *
 * @category motion blur
 */
export const Exposures = Schema.Struct({ exposures: Schema.NonEmptyArray(World) }).check(
  Schema.makeFilter(
    ({ exposures }) =>
      new Set(exposures.map((world) => world.antialias ?? true)).size === 1 ||
      "A shutter's worlds must all have the same antialias: its moments are averaged into one picture",
  ),
  Schema.makeFilter(({ exposures }) => {
    const first = exposures[0].tone
    const other = exposures.find((world) => world.tone !== first)
    return (
      other === undefined ||
      `A shutter's worlds must all have the same tone. It changed from ${first ?? "none"} to ${other.tone ?? "none"}. Choose one curve for the whole picture.`
    )
  }),
)
/** A world for a source whose meshes are `Names` and whose panoramas are `Panoramas`, seen at several moments. */
export interface Exposures<Names extends string = string, Panoramas extends string = never> {
  readonly exposures: readonly [World<Names, Panoramas>, ...Array<World<Names, Panoramas>>]
}

/**
 * Where something is in its group: moved, turned and sized, as a thing or a group is.
 *
 * @also transform
 * @category worlds
 */
export interface Placement {
  /** Where its origin goes in its group, or its `anchor` when it has one. */
  readonly position?: Vec3
  /**
   * A point of its own that `position` puts in its group and that `rotation` and `scale` turn and
   * size it round, as a thing's `anchor` is.
   */
  readonly anchor?: Vec3
  /** A run along its group's axes from `position`, with a stop at either end, as a thing's `slide` is. */
  readonly slide?: Slide
  /** A turn round a line of its group's through its `anchor`, with a stop at either end, as a thing's `hinge` is. */
  readonly hinge?: Hinge
  /** Turns in degrees round x, then y, then z, as a thing's `rotation` turns. */
  readonly rotation?: Vec3
  readonly scale?: number | Vec3
  /** A point of the world it faces, as a thing's `target` is. */
  readonly target?: Vec3
  /** With a `target`, which way its top leans, as a thing's `up` does. */
  readonly up?: Vec3
}

/**
 * Lighting, sky and camera effects supplied to a world. Pass a file or pixels for a panorama. @category worlds
 *
 * @also ibl, world settings
 */
export type Environment = Omit<World, "camera" | "things" | "lights" | "importedLights" | "sky" | "post"> & {
  readonly post?: never
  readonly sky?: Sky<Texture | Assets.ImageFile | Panorama>
}

export type Shot<Names extends string = string, Panoramas extends string = string> =
  | World<Names, Panoramas>
  | Exposures<Names, Panoramas>
