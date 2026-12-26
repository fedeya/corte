import { source } from "./engine/source.ts"
import * as Posing from "./engine/pose.ts"
import * as Objects from "./engine/scene-objects.ts"
import { WorldBindings } from "@corte/core/internal/world"
import { build } from "@corte/geometry/internal/build"
import * as Passes from "./pass.ts"
import { compile } from "./compiler/world.ts"
import { WorldSamples } from "./drawings.ts"
import * as Spatial from "./vocabulary.ts"

export { particles, streak, Particle, type ParticleOptions } from "./particles.ts"
export { combine, type Part, read } from "./meshes.ts"
export { intersect, SolidError, subtract, union } from "./solids.ts"
export {
  along,
  between,
  matrix,
  Matrix,
  placement,
  project,
  type Span,
  surfacePoint,
  type PlacementOptions,
} from "./projection.ts"
export type { SampledGrid } from "./sampled-grid.ts"
export { density } from "./density.ts"
export { field, type Field, type FiniteField } from "./field.ts"
export { isosurface, type Isosurface } from "./isosurface.ts"
export { distanceField, DistanceFieldError, type DistanceField } from "./query/distance.ts"
export { hit, Hit, hits, hittable, type Hittable, nearest, ray, Ray, UnhittablePartError } from "./query/query.ts"
export { onCurve, type OnCurve } from "./curve.ts"
export { post, shader, type Program } from "./shader.ts"
export {
  type CameraRead,
  type Code,
  type CountedRead,
  declare,
  type Declaration,
  type DistanceInput,
  type GridInput,
  type GridsInput,
  input,
  type LayerInput,
  type ListInput,
  type MainRead,
  type NeighborsInput,
  type PassInput,
  type Piece,
  type PictureInput,
  type Read,
  wgsl,
} from "./wgsl.ts"
export { transfer } from "./transfer.ts"
export { compute } from "./compute.ts"
export { grid, grids, list, type At, type Edge, type Grid, type Grids, type List } from "./data.ts"
export type { Computed } from "./computed.ts"
export type { InstanceColumns } from "./engine/copies.ts"
export type { DistanceBinding } from "./distance-input.ts"
export { sample, simulation, type Simulation } from "./simulation.ts"
export {
  Ambient,
  type Environment,
  Exposures,
  Fog,
  Group,
  Hinge,
  Instance,
  DetailLevel,
  Light,
  type Placement,
  PointLight,
  RectAreaLight,
  Reflections,
  Shadow,
  Sky,
  Slide,
  SpotLight,
  Thing,
  World,
} from "./world.ts"

/**
 * Place points on a named model node in the fitted mesh, even when hidden. Pass
 * the same `Pose` as the mesh uses. This follows the node’s pivot. A morph can move a vertex relative to it. Apply `Space.placement`
 * afterwards for the mesh and its enclosing groups. Unknown names fail with
 * `InvalidPartError` listing available names.
 *
 * @also attach to bone
 * @category projection
 */
export const nodePlacement = Posing.nodePlacement

/**
 * The camera on a named glTF node, ready for `Space.project`. Pass the same pose as the
 * model and its placements from the outermost group to the model itself. An unknown
 * camera fails with the camera nodes available in this scene.
 *
 * @also imported camera
 * @category projection
 */
export const nodeCamera = Objects.nodeCamera

/**
 * A named view of this world at the current sample. Bind its outputs to the
 * `surface` or `composite` block. Readers of a view are omitted from it, as are layers in `exclude`.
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
 * one where that layer is the nearest solid, zero elsewhere: mark the surfaces it selects with
 * `.material({ layer })`, `layer` a `Space.layer`.
 *
 * Declare a matching `Space.input.pass` and interpolate its sampler in a `Space.wgsl` block.
 * Bind the output by name with `.with`. For a mirror sample at `input.screenUV` and use
 * `input.screenSize` for offsets in raster pixels. For a monitor, map the other camera's
 * picture to the screen's texture coordinates, `input.uv`. `corte frame --json`
 * lists the views a frame draws under `passes`, in the order they're drawn, with their readers,
 * what each reads and what each leaves out.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A monitor showing what a second camera, off to the side, sees.
 * const side = Space.pass("Side", {
 *   camera: { position: [5, 1, 0], target: [0, 0, 0], projection: { kind: "perspective", fov: 40 } },
 * })
 * const feed = Space.input.pass("feed", "color")
 * const Feed = Space.shader("Feed", {
 *   surface: Space.wgsl`surface.emission = ${feed.sample}(input.uv).rgb;`,
 * })
 * export const monitor = Space.tags.plane
 *   .geometry({ width: 1.6, height: 0.9 })
 *   .material({ color: "#000000" })
 *   .material(Feed.with({ feed: side.color }))
 * ```
 *
 * @also render pass, render target
 * @category constructors
 */
export const pass: typeof Passes.make = Passes.make

/**
 * A named selection of surfaces within a world. Share it between materials,
 * pass exclusions and masks. A layer with no visible surfaces has an empty mask.
 *
 * @also render layer
 * @category constructors
 */
export const layer = Passes.layer

const renderer = source<string, string>("corte/Space", { meshes: {}, build })
const spatial = Spatial.vocabulary(
  new WorldBindings(
    renderer,
    (input, key, exposure) =>
      exposure === undefined
        ? Spatial.rooted(input, "space", key)
        : WorldSamples.view(null, { name: renderer.name, held: Spatial.rooted(input), options: exposure, key }),
    compile(renderer.capture),
  ),
)

/**
 * Spatial builders for static parts and helpers outside a view. They take the same
 * resources as the builders on `h` inside a spatial view.
 *
 * @category views
 */
export const tags = spatial.tags

/**
 * A spatial component that draws a part or a world. Draw a world with `h.space` in a video view.
 * Pass meshes, textures, fields and panoramas directly where the tree uses them.
 *
 * ```ts
 * import { GoogleFonts, Space, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const face = GoogleFonts.Bungee()
 * const Sign = Space.view({
 *   name: "Sign",
 *   props: Schema.Struct({ title: Schema.String }),
 *   view: h => h.world.camera({ position: [0, 0, 8], projection: { kind: "perspective", fov: 42 } }).children(
 *     h.text.geometry({ font: face, depth: 0.2 }).material({ color: "gold" }).children(h.props.title),
 *     h.box.geometry({ width: 5, height: 0.2 }).position([0, -0.2, 0]),
 *   ),
 * })
 * export const Shot = Video.view({
 *   name: "Shot",
 *   view: h => h.space(Sign(h, { props: { title: "OPEN" } })),
 * })
 * ```
 *
 * Its `slots` take what its caller gives it. A slot placed among the view's parts takes meshes,
 * lights and groups. A slot sized with `Video.texture` takes a video drawing, for the view's
 * surfaces to show, and the call's types follow which it is. They read it from the slot itself,
 * alone or in a list: a slot inside another element of the drawing isn't seen, and the wrong kind
 * there fails when the frame is drawn. A slot is placed once, so make one
 * drawing of it and paint every surface that shows it: it's drawn once, by the view where it's
 * written, the surfaces of the parts that view gives to other views' slots included. Under a
 * shutter, a world is drawn at each sample's moment, what its surfaces show included.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * const Television = Space.view({
 *   name: "Television",
 *   slots: ["program"],
 *   view: h => {
 *     const program = Video.texture({ width: 640, height: 360 }, h.slots.program)
 *     return h.world.camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }).children(
 *       h.box.geometry({ width: 3.4, height: 2, depth: 0.3 }).material({ color: "#222222" }),
 *       h.plane.geometry({ width: 3.2, height: 1.8 }).position([0, 0, 0.16]).material({ texture: program, unlit: true }),
 *     )
 *   },
 * })
 * export const Evening = Video.view({
 *   name: "Evening",
 *   view: h => h.space(Television(h, { slots: { program: h.label.children("ON AIR") } })),
 * })
 * ```
 *
 * @category views
 */
export const view = spatial.view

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
 * The optical channels shared by `h.volume(grid).medium(medium)` and
 * `.material({ volume: medium })`. Distances are in world units at density one.
 * Each call keeps omitted channels. Set a channel to `false` to disable it or
 * `undefined` to withdraw the edit. A free volume has no underlying material,
 * so `.medium({})` on a new grid leaves it clear.
 *
 * @category models
 */
export type Medium = Spatial.Medium
/**
 * What a material takes, for a helper's parameter. `texture` and `normalMap` each take pixels
 * made in code (a `Space.Texture`), an image file (`Assets.image`) or a video drawing at a size
 * of its own (`Video.texture`). Wrap one as `{ source, sampling: "pixelated" }` to keep its
 * texels square where the surface shows them larger.
 *
 * For `volume.density`, give a `Space.SampledGrid` from `Space.density` or `Space.field.toGrid`.
 * Finite, non-negative corner values multiply absorption and scattering per world unit.
 * They interpolate trilinearly inside the grid and give zero outside. Without a grid the
 * multiplier is 1. For smoke in air use `h.volume(grid).medium(medium)`.
 * On a combined mesh, `.material` uses the whole mesh's coordinates and `.materials` the
 * named part's. On a glTF drawn directly, each rigid node has its own grid placement.
 * A skinned part uses model coordinates before fitting. In a boolean, the grid follows
 * the operand it was painted on. Inspect `volume.density.frame`
 * and `toObject` in `corte frame --json` for the first shutter sample.
 * Set `density: undefined` to withdraw an edit and inherit the grid underneath.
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
 * @also heterogeneous volume, volume density
 * @category models
 */
export type Paint<R = Spatial.Paint extends Spatial.Paint<infer D> ? D : never> = Spatial.Paint<R>
