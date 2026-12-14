import * as Rigid from "./rigid-model.ts"
import type * as Deform from "@corte/core/Deform"
import { isFontFile, type FontFile, type ImageFile, type ModelFile } from "@corte/core/Assets"
import type * as Space from "@corte/core/Space"
import type * as Scene3D from "./world.ts"
import type { DrawnInput, SizedTexture, Provided, ViewReads } from "@corte/core/Video"
import {
  fieldsOf,
  definition,
  builder,
  finish,
  type Choices,
  type Rows,
  type Stage,
  Bindings,
  type NonText,
  stateless,
  isSized,
  isContent,
} from "@corte/core/internal/view"
import { content, owner, type entryType, name, type WorldBindings as Binding } from "@corte/core/internal/world"
import type { AnimationInput, CheckedPose, NodeEdits, NodeInput, Play } from "./engine/pose.ts"
import type { Sampling } from "@corte/core/internal/space-engine"
import { Resource, picture, model, sky, PointCloud, PackedCloud } from "./engine/resources.ts"
import { isComputed } from "./computed.ts"
import type { InstanceColumns } from "./engine/copies.ts"
import * as Clouds from "./engine/points.ts"
import * as Result from "effect/Result"
import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Record from "effect/Record"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Pass from "./pass.ts"
import { hold } from "./drawings.ts"

import { Call, isCall, isPicture, mapRole } from "./shader.ts"
import { isMounted, Mounted } from "./data.ts"

type Empty = Record<never, never>
// A picture a surface is painted with: pixels made in code, an image file, or a video drawing
// at a size of its own, which needs `R` of the views above it.
// How its texels scale is said where a material takes it, never on the pixels themselves.
type WorldBindings = Binding<Scene3D.Shot>

type Pixels = Space.Texture & { readonly source?: never; readonly sampling?: never }
type Picture<R = unknown> = Pixels | ImageFile | SizedTexture<DrawnInput<never, R>>
type Sampled<S> = { readonly source: S; readonly sampling: Sampling }
type Map<R = unknown> = Picture<R> | Sampled<Picture<R>>
// What a material takes, whatever its drawings read: a surface keeps what they need.
// A picture given as `undefined` is left out, as a paint's keys are in a video view.
// A layer's fields given as `undefined` take back what an earlier setter said, as a material's do.
type Loose<T> = T extends object ? { readonly [F in keyof T]?: T[F] | undefined } : T
type Painting<R = unknown> = {
  readonly [K in keyof Space.Material]?:
    | (K extends Layer ? Loose<NonNullable<Space.Material[K]>> : Space.Material[K])
    | undefined
} & {
  /** Group surfaces for pass exclusions and object masks. */
  readonly layer?: ReturnType<typeof Pass.layer>
  readonly shader?: Call<Readonly<Record<string, unknown>>> | null
  /** Replaces the base color, keeping vertex colors and texture. Pass `undefined` to clear this edit. */
  readonly color?: string | undefined
  readonly texture?: Map<R> | undefined
  readonly normalMap?: Map<R> | undefined
}
// A key a material doesn't have is refused, as on a literal, without reading into the drawings
// it holds: their builders are too deep to compare, and a check through them loses what was given.
// So is one its layers don't have: a coat's, an anisotropy's, a film's or a sheen's.
type Layer = "coat" | "anisotropy" | "iridescence" | "sheen"
type NamedPainting = Painting & { readonly reflections?: Scene3D.Reflections; readonly ambient?: Scene3D.Ambient }
type StrictLayers<P> = {
  readonly [L in Extract<keyof P, Layer>]?: P[L] extends infer C
    ? C extends object
      ? { readonly [K in Exclude<keyof C, keyof NonNullable<Space.Material[L]>>]: never }
      : unknown
    : never
}
type Strict<P, Shape = Painting> = { readonly [K in Exclude<keyof P, keyof Shape>]: never } & StrictLayers<P>
/**
 * What a material takes, as a helper names it: its drawings read `R` of the views above them,
 * by default what every frame gives, the moment and the fonts. Pass `undefined` for a material
 * field to remove its override and inherit the underlying surface value.
 */
export type Paint<R = Provided> = Painting<R>
type Environment = Scene3D.Environment
// Setters merge fields. Track the effective pictures after an edit and
// distribute over alternative sets of named surfaces before reading them.
// A key an edit may leave out, or gives as `undefined`, keeps what the surface had: both are possible.
type Kept<A, B, K extends keyof A & keyof B> =
  Empty extends Pick<B, K>
    ? A[K] | Exclude<B[K], undefined>
    : undefined extends B[K]
      ? A[K] | Exclude<B[K], undefined>
      : B[K]
type Merge<A, B> = {
  readonly [K in keyof A | keyof B]: K extends keyof B
    ? K extends keyof A
      ? Kept<A, B, K>
      : B[K]
    : K extends keyof A
      ? A[K]
      : never
}
type Apply<A, B> = B extends unknown ? (A extends unknown ? Merge<A, B> : never) : never
// Surfaces named at run time may not name one the mesh has, which then keeps what it had, and
// may name others, kept under a key of their own.
type Surfaces<A, B> = B extends unknown
  ? A extends unknown
    ? string extends keyof B
      ? {
          [K in keyof A | "~others"]: K extends keyof A ? A[K] | Apply<A[K], B[keyof B]> : B[keyof B]
        }
      : {
          [K in keyof A | keyof B]: K extends keyof B
            ? K extends keyof A
              ? Apply<A[K], B[K]>
              : B[K]
            : K extends keyof A
              ? A[K]
              : never
        }
    : never
  : never
type Values<M> = M extends unknown ? M[keyof M] : never
declare const slot: unique symbol
declare const solidOperand: unique symbol
/**
 * What a boolean takes: a solid, written as a shape, a walled surface, a mesh in hand or another
 * boolean. A light, a group, text, a camera-facing card, a model file or an unwalled sheet isn't one.
 */
interface SolidOperand {
  readonly [solidOperand]: true
}
/**
 * What a view does with one of its own slots: place it among its parts, or paint a surface with
 * the drawing it holds. The view's caller is checked by it.
 */
export type Use = { readonly paints: string } | { readonly places: string }
/**
 * A slot of a spatial view. Placed as a child it holds spatial parts. Given to `Video.texture`
 * it holds a video drawing.
 */
export interface Slot<N extends string> extends Entry<{ readonly places: N }, "node">, View.Outlet {
  readonly [slot]: N
}
type DrawingOf<M> = (M extends Sampled<infer S> ? S : M) extends infer P
  ? P extends SizedTexture<infer C>
    ? C
    : never
  : never
// The slots a drawing is made of: the slot itself, or the ones in a list. An element round a slot
// doesn't say what its children are, so a slot inside one isn't seen.
type SlotsIn<C> = C extends Slot<infer N> ? N : C extends ReadonlyArray<infer I> ? SlotsIn<I> : never
type PaintedSlots<C> = SlotsIn<C> extends infer N ? (N extends string ? { readonly paints: N } : never) : never
type Painted<M> = PaintedSlots<DrawingOf<M>>
type Required<M> = Exclude<View.Requirements<DrawingOf<M>>, Component.Shared<"SizeProvider">>
// The pictures a shader's values hold, which its drawings' requirements come from.
type ShaderMaps<C> = C extends Call<infer B, infer _T> ? DrawnIn<Values<B>> : never
type DrawnIn<V> = V extends SizedTexture<infer _C> | Sampled<infer _S> ? V : never
type Maps<P> = P extends unknown
  ? P[Extract<keyof P, "texture" | "normalMap">] | ShaderMaps<P[Extract<keyof P, "shader">]>
  : never
type Uses<P> = Painted<Maps<P>>
type Reads<P> = Required<Maps<P>>
// A drawing made inside the world is drawn at each sample of an exposure, as the parts round it.
type Timed<R> = [R] extends [never] ? never : Component.Shared<"TimeProvider"> extends R ? true : never
type Paints<U> = U extends { readonly paints: infer N extends string } ? N : never
type Places<U> = U extends { readonly places: infer N extends string } ? N : never
// A joint is a part of the body that holds it, and of nothing else: only h.rigidBody takes one.
type Kind = "node" | "world" | "joint"
// Effect UI's Child carries Msg and R, but loses the vocabulary and root kind. Keep these
// until the parent unwraps the child. In particular a world isn't a drawing in a 2D group.
export class Entry<U extends Use, K extends Kind, R = never, Clock extends boolean = false> {
  declare readonly [entryType]: { readonly uses: U; readonly kind: K; readonly requirements: R; readonly clock: Clock }
  readonly [owner]: WorldBindings
  readonly [content]: NonText<unknown, unknown>
  constructor(binding: WorldBindings, drawn: NonText<unknown, unknown>) {
    this[owner] = binding
    this[content] = drawn
  }
}
type Part = Entry<Use, "node", unknown, boolean> | null | false | undefined
type Root = Entry<Use, "node" | "world", unknown, boolean>
type Input = Part | ReadonlyArray<Part>
type Children = ReadonlyArray<Input>
type UsesOf<X> =
  X extends ReadonlyArray<infer Y> ? UsesOf<Y> : X extends Entry<infer U, Kind, unknown, boolean> ? U : never
type Needs<X> =
  X extends ReadonlyArray<infer Y> ? Needs<Y> : X extends Entry<infer _T, infer _K, infer R, boolean> ? R : never
type KindOf<X> = X extends Entry<infer _T, infer K, unknown, boolean> ? K : never
// What a caller's slots hold of its own slots, by how this view uses each: a slot handed down
// to a painted slot is painted, and one handed to a placed slot is placed with whatever it holds.
type Lift<X, U> = X extends unknown
  ? {
      [K in keyof X]: K extends Paints<U> ? PaintedSlots<X[K]> : K extends Places<U> ? UsesOf<X[K]> : never
    }[keyof X]
  : never
type SlotNeeds<X> = X extends unknown
  ? Needs<X[keyof X]> | Exclude<View.Requirements<X[keyof X]>, Component.Shared<"SizeProvider">>
  : never
// An optional time reader can move during an exposure without requiring a clock.
// Static children contribute never to a union, so one timed sibling suffices.
// Store false on a finished entry. A still must not be assignable to an explicitly timed part.
type HasClock<C extends boolean> = [C] extends [never] ? false : C
type ReadsTime<SR> =
  Component.Shared<"TimeProvider"> extends Component.Shared.Of<Component.SharedOwner<SR[keyof SR]>> ? true : never
type ClockOf<X> =
  X extends ReadonlyArray<infer Y>
    ? ClockOf<Y>
    : X extends Entry<infer _T, infer _K, unknown, infer Clock>
      ? [Clock] extends [true]
        ? Clock
        : never
      : never
// A drawing given to a slot is drawn inside the world, at each sample of an exposure, so one
// that reads the moment moves during it, as a part that does.
type ViewClock<C, SR, X> =
  | ClockOf<C>
  | ReadsTime<SR>
  | (X extends unknown ? ClockOf<X[keyof X]> | Timed<View.Requirements<X[keyof X]>> : never)
type Names<X> = X extends unknown ? keyof X : never
interface Placement {
  key(key: string): this
  /** Where it goes in its group: its origin, or its anchor when it has one. */
  position(value: Space.Vec3): this
  /**
   * A point of its own that `position` puts in its group and that its `rotation` and `scale` turn
   * and size it round: the rear of a part held in a slot, the edge a lid hinges on. `undefined`
   * takes it away, back to its origin.
   */
  anchor(point: Space.Vec3 | undefined): this
  /**
   * Run it from `position` along `axis`, a direction in its group's axes, by `travel`, held
   * between the stops `min` and `max`, in its group's units. `undefined` takes the slide away.
   */
  slide(value: Scene3D.Slide | undefined): this
  /**
   * Turn it round `axis`, a line of its group's through its anchor, by `angle` degrees, held
   * between the stops `min` and `max`. `undefined` takes the hinge away.
   */
  hinge(value: Scene3D.Hinge | undefined): this
  rotation(degrees: Space.Vec3): this
  scale(value: number | Space.Vec3): this
  target(world: Space.Vec3): this
  up(value: Space.Vec3): this
  placement(value: Scene3D.Placement): this
}
interface Shadowed extends Placement {
  /** A boolean edits casting. Object fields edit casting and receiving independently. */
  shadow(value: Scene3D.Participation): this
}
interface Ambient {
  /**
   * Where its light from all round comes from: `"sky"`, as by default, or `"surroundings"`, what's
   * round it too, so a lit red panel beside it tints the side toward it red. See `Space.Ambient`.
   */
  ambient(value: Scene3D.Ambient): this
}
interface Solid<Grid = never, Reflection = EnvironmentReflection> extends Shadowed, Ambient {
  /** Choose sky or local reflections. Planes also accept a flat mirror. See `Space.Reflections`. */
  reflections(value: Reflection): this
  /** Move this copy from its rest shape before its animation and placement. */
  deform(value: Deform.Call | Grid): this
}
// A surface is a part once it has a shape: it uses the slots its pictures are, and needs what
// its drawings read.
type Surfaced<A> = Entry<Uses<A>, "node", Reads<A>, HasClock<Timed<Reads<A>>>>
type ShapeOf<K extends Space.Shape["kind"]> = Extract<Space.Shape, { readonly kind: K }>
type Geometry<S> = S extends Space.Shape
  ? Omit<S, "kind" | "wall"> & { readonly kind?: never; readonly wall?: never }
  : never
type Form = Exclude<Space.Shape["kind"], "text">
type EnvironmentReflection = Extract<Scene3D.Reflections, "sky" | "surroundings">
type Finish<A, Bent extends boolean> = Bent extends true
  ? EnvironmentReflection
  : A extends { readonly shader: object }
    ? EnvironmentReflection
    : Scene3D.Reflections

// Only an unbent sheet can be a mirror or take a deformation grid. Giving it
// a wall makes a solid with a second face and a rim.
type Sheet<K, W> = K extends "plane" ? ([W] extends [undefined] ? true : false) : false
type WallNames<W> = W extends Space.Wall ? Extract<Values<NonNullable<W["names"]>>, string> : never
type WallPaint = NamedPainting & { readonly reflections?: EnvironmentReflection }
type CheckedWall<W, S> = W extends Space.Wall
  ? Strict<W, Space.Wall> &
      (W extends { readonly names: infer N }
        ? { readonly names: Strict<N, NonNullable<Space.Wall["names"]>> }
        : unknown) &
      (Exclude<keyof S, WallNames<W>> extends never ? unknown : never)
  : unknown
type Figure<
  K extends Form,
  Ready extends boolean = false,
  A = Empty,
  W extends Space.Wall | undefined = undefined,
  S = Empty,
  Bend extends "flat" | "grid" | "field" = "flat",
  Mirror extends boolean = false,
> = Shadowed &
  Ambient & {
    geometry(value: Geometry<ShapeOf<K>>): Figure<K, true, A, W, S, Bend, Mirror>
    /** Give the surface a back and a rim at each open edge. Clear the wall and its paints with undefined. */
    wall<const Next extends Space.Wall | undefined>(
      value: Mirror extends true ? never : Bend extends "grid" ? never : Next & CheckedWall<Next, S>,
    ): Figure<K, Ready, A, Next, Next extends undefined ? Empty : S, Bend, Mirror>
    /** Use a flat plane as a mirror, or choose sky or local reflections for a solid. */
    reflections<
      const R extends (Sheet<K, W> extends true
        ? Finish<A, Bend extends "flat" ? false : true>
        : EnvironmentReflection),
    >(
      value: R,
    ): Figure<K, Ready, A, W, S, Bend, R extends EnvironmentReflection ? false : true>
    deform<const D extends Deform.Call | (Sheet<K, W> extends true ? Deform.Grid : never)>(
      value: Mirror extends true ? never : D,
    ): Figure<K, Ready, A, W, S, D extends Deform.Grid ? "grid" : "field", Mirror>
    material<const P extends Painting>(
      value: P & Strict<P> & (Mirror extends true ? { readonly shader?: null } : unknown),
    ): Figure<K, Ready, Apply<A, P>, W, S, Bend, Mirror>
    /** Paint the back and rim by the names given in the wall. */
    materials<const P extends Readonly<Record<string, WallPaint>>>(
      values: P & { readonly [N in keyof P]: N extends WallNames<W> ? Strict<P[N], WallPaint> : never },
    ): Figure<K, Ready, A, W, Surfaces<S, P>, Bend, Mirror>
  } & (Ready extends true ? Surfaced<A | Values<S>> & (Sheet<K, W> extends true ? unknown : SolidOperand) : unknown)
interface FacingPlacement {
  key(key: string): this
  position(value: Space.Vec3): this
  /** Run it from `position` along a direction of its group, held between two stops, as a thing's `slide`. */
  slide(value: Scene3D.Slide | undefined): this
  scale(value: number | Space.Vec3): this
  /** Turn counterclockwise in the image, in degrees. */
  roll(degrees: number): this
}
type Facing<K extends "sprite" | "ribbon", Ready extends boolean, A = Empty> = (K extends "sprite"
  ? FacingPlacement
  : Placement) & {
  geometry(value: Geometry<ShapeOf<K>>): Facing<K, true, A>
  material<const P extends Painting>(value: P & Strict<P>): Facing<K, Ready, Apply<A, P>>
} & (Ready extends true ? Surfaced<A> : unknown)
/**
 * Points not yet given: call `.geometry({ positions, diameter })` to place them, as many as
 * `positions` holds three numbers for.
 */
interface PointsWithoutGeometry<A = Empty> extends Placement {
  /**
   * The points to draw from `Float32Array`s: `positions` three a point, in local units; `colors`
   * three a point, red, green and blue in linear light, multiplying the material's color as a
   * mesh's vertex colors do; `opacities` one a point, from 0 to 1. Each point is a disc facing the
   * camera, or a square with `shape: "square"`, `diameter` wide in local units, 1 by default, or
   * each its own width with `diameters`, one a point. The cloud holds what its arrays hold now:
   * give it new arrays, or the same ones changed, to change it.
   *
   * Any of the arrays can instead be an output of a `Space.compute` run of the same size: the GPU
   * writes it at each shutter sample and packs the points from it, with nothing read back or
   * built a point at a time in JavaScript. Computed `positions` and `diameters` need bounds.
   */
  geometry(value: Clouds.PointsGeometry): Points<A>
  material<const P extends Painting>(value: P & Strict<P>): PointsWithoutGeometry<Apply<A, P>>
}
interface Points<A> extends Placement, Surfaced<A> {
  geometry(value: Clouds.PointsGeometry): Points<A>
  material<const P extends Painting>(value: P & Strict<P>): Points<Apply<A, P>>
}
interface Lettering<A = Empty> extends Solid {
  /** Extrude the face in ems. Depth defaults to 0.2, spacing to zero. */
  geometry(value: Omit<ShapeOf<"text">, "kind" | "font" | "text"> & { readonly font: FontFile }): Words<A>
  material<const P extends Painting>(value: P & Strict<P>): Lettering<Apply<A, P>>
}
interface Words<A> extends Solid {
  children(text: string): Letters<A>
  material<const P extends Painting>(value: P & Strict<P>): Words<Apply<A, P>>
}
interface Letters<A> extends Solid, Surfaced<A> {
  material<const P extends Painting>(value: P & Strict<P>): Letters<Apply<A, P>>
}
interface Lights extends Entry<never, "node"> {
  key(value: string): this
}
// A camera selection is a prop, never a spatial child or a live model in the captured world.
const selection = Symbol.for("corte/Space/camera")
export interface CameraSelection {
  readonly [selection]: true
  readonly model: Readonly<Record<string, unknown>>
  readonly node: string
  readonly parents: ReadonlyArray<Scene3D.Placement>
}
type Lens = Space.Camera | CameraSelection

export const lens = (value: Lens) =>
  selection in value ? { model: value.model, node: value.node, placements: [...value.parents, value.model] } : value

interface Animated {
  /** Sample one clip or a weighted mix in seconds. Replace the selection or pass undefined to clear it. */
  animation<const A extends Play | undefined>(value: AnimationInput<A>): this
  /** Layer animation on a subtree or override transforms, visibility and morph weights. Merge by node, field and target. Pass undefined to release one. */
  nodes<const E extends NodeEdits>(value: NodeInput<E>): this
  /** Apply the supplied animation and node edits as a single reusable value. */
  pose<const P extends Space.Pose>(value: CheckedPose<P>): this
}
interface Model<M extends Space.Mesh | ModelFile, A = Empty, S = Empty>
  extends
    Animated,
    Entry<Uses<A> | Uses<Values<S>>, "node", Reads<A> | Reads<Values<S>>, HasClock<Timed<Reads<A> | Reads<Values<S>>>>>,
    Solid<[M] extends [Space.Plane] ? Deform.Grid : never, Scene3D.Reflections> {
  /** A mesh in hand is a solid a boolean can take; a model file is read first, with `Space.read`. */
  readonly [solidOperand]: [M] extends [Space.Mesh] ? true : false
  material<const P extends Painting>(value: P & Strict<P>): Model<M, Apply<A, P>, S>
  materials<const P extends Readonly<Record<string, NamedPainting>>>(
    values: P & { readonly [K in keyof P]: Strict<P[K], NamedPainting> },
  ): Model<M, A, Surfaces<S, P>>
}
interface Studio<A = Empty, S = Empty>
  extends
    Animated,
    Entry<Uses<A> | Uses<Values<S>>, "node", Reads<A> | Reads<Values<S>>, HasClock<Timed<Reads<A> | Reads<Values<S>>>>>,
    Solid {
  /** Look through this node. Supply enclosing groups outermost first if the scene is nested. */
  camera(name: string, parents?: ReadonlyArray<Scene3D.Placement>): CameraSelection
  /** All punctual lights, or just the named nodes. An empty list leaves the studio dark. */
  lights(names?: ReadonlyArray<string>): Lights
  material<const P extends Painting>(value: P & Strict<P>): Studio<Apply<A, P>, S>
  materials<const P extends Readonly<Record<string, NamedPainting>>>(
    values: P & { readonly [K in keyof P]: Strict<P[K], NamedPainting> },
  ): Studio<A, Surfaces<S, P>>
}
interface Group<I extends Use = never, R = never, Clock extends boolean = never>
  extends Entry<I, "node", R, HasClock<Clock>>, Placement {
  /**
   * What its shiny surfaces reflect: `"surroundings"`, the world round it as it is at that moment,
   * the things behind the camera too, or `"sky"`, as by default. It doesn't reflect its own things.
   * Use `"mirror"` on flat surfaces for a reflected camera view. See `Space.Reflections`.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * // A chrome ball that shows the card going round it, wherever the card is.
   * export const Ball = Space.view({
   *   name: "Ball",
   *   view: (h) =>
   *     h.group
   *       .reflections("surroundings")
   *       .children(h.sphere.material({ color: "#D8DCE0", metalness: 1, roughness: 0.05 })),
   * })
   * ```
   */
  reflections(value: Scene3D.Reflections): this
  /**
   * Where the light from all round of its matte surfaces comes from: `"surroundings"`, what's round
   * it, as well as the sky, or `"sky"`, as by default. A lit red card beside it tints the side
   * toward the card red, whether the camera sees the card or not; what stands between them blocks
   * it, and what's round it hides the sky behind it. It leaves out its own things, as its
   * reflections do: keep the card out of the group. See `Space.Ambient`.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * // A white housing, and a red card a spot lights from above it: the housing's side toward the
   * // card picks up its red, though the spot misses the housing.
   * export const Housing = Space.view({
   *   name: "Housing",
   *   view: (h) =>
   *     h.world.camera({ position: [1.2, 1.5, 3.5], target: [0.5, 0, 0], projection: { kind: "perspective", fov: 40 } }).children(
   *       h.group.ambient("surroundings").children(h.box.material({ color: "#E0E0E0" })),
   *       h.box.position([1.4, -0.3, 0]).rotation([0, 0, 45]).scale([1.2, 0.02, 1.2]).material({ color: "#D02010" }),
   *       h.spotLight
   *         .position([1.4, 3.2, 0])
   *         .target({ world: [1.4, -0.3, 0] })
   *         .style({ color: "#FFFFFF", intensity: 3, range: 8, angle: 24 }),
   *     ),
   * })
   * ```
   */
  ambient(value: Scene3D.Ambient): this
  children<const C extends Children>(
    ...xs: C
  ): Group<I | UsesOf<C[number]>, R | Needs<C[number]>, Clock | ClockOf<C[number]>>
}
type Operand = Entry<Use, "node", unknown, boolean> & SolidOperand
// The first operand is the base a subtraction cuts, so it's always there; a list is one operand, the
// union of what it holds, and a later operand may be a hole that leaves nothing out.
type Operands = readonly [
  Operand | ReadonlyArray<Operand>,
  ...Array<Operand | ReadonlyArray<Operand> | null | false | undefined>,
]
// A boolean's own paint reaches the faces of every operand, under what each says for itself.
type PaintUses<A, S> = Uses<A> | Uses<Values<S>>
type PaintReads<A, S> = Reads<A> | Reads<Values<S>>
/**
 * A boolean before its operands: placed, painted and lit as a thing is, and given the solids it's
 * made of with `.children(...)`, or by calling it with them.
 */
interface SolidOperation<A = Empty, S = Empty> extends Shadowed, Ambient {
  /** What its shiny faces reflect: the sky or what's round it. Its own pieces aren't in it. */
  reflections(value: EnvironmentReflection): this
  /** Paints every face, under what an operand's own `material` says for the faces it brings. */
  material<const P extends Painting>(value: P & Strict<P>): SolidOperation<Apply<A, P>, S>
  /** Paints the faces of a name any of its operands has: a wall's rim, a mesh's named surface. */
  materials<const P extends Readonly<Record<string, WallPaint>>>(
    values: P & { readonly [K in keyof P]: Strict<P[K], WallPaint> },
  ): SolidOperation<A, Surfaces<S, P>>
  /** The solids it's made of, in order: shapes, meshes and other booleans. */
  children<const C extends Operands>(...xs: C): SolidPart<UsesOf<C[number]>, Needs<C[number]>, ClockOf<C[number]>, A, S>
}
/** A boolean with its operands, a part of the world. */
interface SolidPart<I extends Use = never, R = never, Clock extends boolean = never, A = Empty, S = Empty>
  extends
    Entry<I | PaintUses<A, S>, "node", R | PaintReads<A, S>, HasClock<Clock | Timed<PaintReads<A, S>>>>,
    Shadowed,
    Ambient,
    SolidOperand {
  /** What its shiny faces reflect: the sky or what's round it. Its own pieces aren't in it. */
  reflections(value: EnvironmentReflection): this
  /** Paints every face, under what an operand's own `material` says for the faces it brings. */
  material<const P extends Painting>(value: P & Strict<P>): SolidPart<I, R, Clock, Apply<A, P>, S>
  /** Paints the faces of a name any of its operands has: a wall's rim, a mesh's named surface. */
  materials<const P extends Readonly<Record<string, WallPaint>>>(
    values: P & { readonly [K in keyof P]: Strict<P[K], WallPaint> },
  ): SolidPart<I, R, Clock, A, Surfaces<S, P>>
}
type BooleanTag = Omit<SolidOperation, never> & {
  <const C extends Operands>(...xs: C): SolidPart<UsesOf<C[number]>, Needs<C[number]>, ClockOf<C[number]>>
}

// Copies share the children's clock and requirements. Like a light, the batch
// becomes a spatial part only once its required field has been supplied.
type Repeated<
  I extends Use = never,
  R = never,
  Clock extends boolean = never,
  K extends string | undefined = undefined,
  Placed extends boolean = false,
> = Placement & {
  /**
   * What the shiny surfaces of its copies reflect, as `h.group`'s does: with `"surroundings"`
   * each copy reflects what's round it, the other copies included, not itself. See
   * `Space.Reflections`.
   */
  reflections(value: Scene3D.Reflections): Repeated<I, R, Clock, K, Placed>
  /**
   * Where the light from all round of its copies' matte surfaces comes from, as `h.group`'s does:
   * with `"surroundings"` each copy is lit by what's round it, the other copies included, not itself.
   * See `Space.Ambient`.
   */
  ambient(value: Scene3D.Ambient): Repeated<I, R, Clock, K, Placed>
  /** Place one copy of the selected drawing per row, in order. */
  placements<const A extends ReadonlyArray<Scene3D.Instance<Exclude<K, undefined>>>>(
    rows: Rows<Scene3D.Instance<Exclude<K, undefined>>, A>,
  ): Repeated<I, R, Clock, K, true>
  /**
   * Place a copy of the children for each element of the columns, in order: `position`, and
   * optionally `rotation`, `scale` and `tint`, as a row names them (see `Space.InstanceColumns`),
   * each a `Float32Array` or an output of a `Space.compute` run, or a run with outputs so named. The GPU places the copies from them at
   * each shutter sample, with no row a copy built in JavaScript and nothing read back: a forest, a
   * field of grass or a crowd that moves every frame. Every copy is the same children, so a batch
   * of `.variants` takes rows. The copies can't be sorted or face the camera one by one: their
   * surfaces must be opaque, not sprites, ribbons or points, nor reflect or be lit by what's round
   * each copy, and lamps among them need rows. An `h.detail` among them chooses its level on the
   * GPU for each copy and each view, as it does for copies by rows, so near trees draw their fine
   * version and far ones their coarse one.
   *
   * ```ts
   * import { Schema } from "effect"
   * import { Space, Video } from "corte-video"
   *
   * // A field of reeds, each leaning in a gust that runs across it.
   * const Gust = Space.compute("Gust", {
   *   params: Schema.Struct({ time: Schema.Finite }),
   *   outputs: {
   *     position: { size: 3, bounds: { low: [-10, 0, -10], high: [10, 0, 10] } },
   *     rotation: { size: 3 },
   *   },
   *   wgsl: `
   *     let x = f32(input.index % 100u) / 5.0 - 10.0;
   *     let z = f32(input.index / 100u) / 5.0 - 10.0;
   *     output.position = vec3f(x, 0.0, z);
   *     output.rotation = vec3f(0.0, random(input.index, 1u) * 360.0, 12.0 * sin(x * 0.5 - params.time * 2.0));`,
   * })
   * export const Reeds = Space.view({
   *   name: "Reeds",
   *   reads: { time: Video.Time },
   *   view: (h) => {
   *     const gust = Gust.with({ time: h.reads.time.age }, { count: 10_000 })
   *     return h.instances
   *       .placements(gust)
   *       .children(h.box.position([0, 0.5, 0]).scale([0.03, 1, 0.03]).material({ color: "#7A8F3A" }))
   *   },
   * })
   * ```
   */
  placements<const C extends InstanceColumns>(
    columns: [Exclude<K, undefined>] extends [never]
      ? C & {
          readonly [
            X in Exclude<keyof C, keyof InstanceColumns>
          ]: "not a column of a copy: give position, rotation, scale or tint"
        }
      : "every copy placed from columns is the same children: a batch of .variants takes rows that select each copy's variant",
  ): Repeated<I, R, Clock, K, true>
} & Stage<
    K,
    Placed,
    {
      children<const C extends readonly [Input, ...Array<Input>]>(
        ...children: C
      ): Repeated<I | UsesOf<C[number]>, R | Needs<C[number]>, Clock | ClockOf<C[number]>, never, Placed>
    },
    {
      /** Give each alternative a name. Select one with variant on each row. */
      variants<const X extends Readonly<Record<string, Input>>>(
        templates: Choices<X>,
      ): Repeated<I | UsesOf<X[keyof X]>, R | Needs<X[keyof X]>, Clock | ClockOf<X[keyof X]>, keyof X & string, false>
    },
    Entry<I, "node", R, HasClock<Clock>>
  >

// A level of detail: what a view draws while its picture is shorter than `pictureHeight` where
// the part is, or at any size for the last.
type Bounded = { readonly pictureHeight: number; readonly children: Input }
type Open = { readonly pictureHeight?: undefined; readonly children: Input }
type Levels = readonly [...ReadonlyArray<Bounded>, Bounded | Open]
type Shown<L extends Levels> = L[number]["children"]
// Like a batch, the part becomes a spatial part once its levels are given.
type Detail<
  I extends Use = never,
  R = never,
  Clock extends boolean = never,
  Ready extends boolean = false,
> = Placement & {
  /** What the shiny surfaces of its levels reflect, as `h.group`'s does. See `Space.Reflections`. */
  reflections(value: Scene3D.Reflections): Detail<I, R, Clock, Ready>
  /** Where the light from all round of its levels' matte surfaces comes from, as `h.group`'s does. See `Space.Ambient`. */
  ambient(value: Scene3D.Ambient): Detail<I, R, Clock, Ready>
  /**
   * Its versions, finest first: `children` is what a view draws while its picture, where the part
   * stands, is less than `pictureHeight` of the part's units tall, and at least as tall as the
   * level before allows. That height takes in the lens, an orthographic camera's `height` and the
   * part's own size, so a level holds wherever the part looks as big. The last level may go
   * without `pictureHeight`, and is drawn however small the part looks; with one, a view whose
   * picture is taller draws nothing. Each view chooses one level of each copy for itself: the
   * camera, and each `Space.pass` from its own camera or mirror. Shadows are cast by what the
   * camera draws. Levels given again replace the ones before.
   */
  levels<const L extends Levels>(levels: L): Detail<UsesOf<Shown<L>>, Needs<Shown<L>>, ClockOf<Shown<L>>, true>
} & (Ready extends true ? Entry<I, "node", R, HasClock<Clock>> : unknown)

type PostEffect = { readonly shader: Call<Readonly<Record<string, unknown>>, "post"> }
type OptionalPost = PostEffect | null | false | undefined
type PostInput = OptionalPost | ReadonlyArray<OptionalPost>
type PostMaps<C> = C extends ReadonlyArray<infer X> ? Maps<X> : Maps<C>

interface World<I extends Use = never, R = never, Clock extends boolean = never> extends Entry<
  I,
  "world",
  R,
  HasClock<Clock>
> {
  camera(value: Lens): this
  environment(value: Environment): this
  /** Append effects in order to the main camera. A false or absent effect is skipped. */
  post<const C extends ReadonlyArray<PostInput>>(
    ...effects: C
  ): World<
    I | Painted<PostMaps<C[number]>>,
    R | Required<PostMaps<C[number]>>,
    Clock | Timed<Required<PostMaps<C[number]>>>
  >
  children<const C extends Children>(
    ...xs: C
  ): World<I | UsesOf<C[number]>, R | Needs<C[number]>, Clock | ClockOf<C[number]>>
}
type Target =
  | { readonly local: Space.Vec3; readonly world?: never }
  | { readonly world: Space.Vec3; readonly local?: never }
// A shadow preset containing intensity or softness could otherwise be passed
// directly to style(), changing the bulb's brightness or the cone's falloff.
type LampStyle = { readonly resolution?: never; readonly bias?: never; readonly normalBias?: never }
type Point = LampStyle & Omit<Scene3D.PointLight, "kind" | "position">
type Spot = LampStyle & Omit<Scene3D.SpotLight, "kind" | "position" | "target">
// A rectangle light casts no shadow, so it takes none.
type Rect = LampStyle & { readonly shadow?: never } & Omit<Scene3D.RectAreaLight, "kind" | "position" | "target" | "up">
// A light becomes a child when all its properties are set, in either order; `Optional` ones it
// takes whenever.
type Light<F, Missing extends keyof F = keyof F, Optional = Record<never, never>> = {
  key(value: string): Light<F, Missing, Optional>
} & {
  readonly [K in keyof F]: (
    value: K extends "style" ? (K extends Missing ? F[K] : Partial<F[K]>) : F[K],
  ) => Light<F, Exclude<Missing, K>, Optional>
} & { readonly [K in keyof Optional]: (value: Optional[K]) => Light<F, Missing, Optional> } & ([Missing] extends [never]
    ? Entry<never, "node">
    : unknown)

// A position or rotation still allows a fixed or dynamic body. A fixed body
// cannot take a velocity, and a kinematic one needs a clock-driven placement.
type BodyBuilder<K extends Rigid.Kind | "initial" | "placed" = "initial", Ready extends boolean = true> = {
  key(value: string): BodyBuilder<K, Ready>
  name(value: string): BodyBuilder<K, Ready>
  friction(value: number): BodyBuilder<K, Ready>
  bounce(value: number): BodyBuilder<K, Ready>
  collider(value: Rigid.Colliders<K extends "fixed" | "kinematic" ? Rigid.Shape : Rigid.Solid>): BodyBuilder<K, Ready>
} & (K extends "initial"
  ? {
      type(kind: "fixed"): BodyBuilder<"fixed">
      type(kind: "dynamic"): BodyBuilder<"dynamic">
      type(kind: "kinematic"): BodyBuilder<"kinematic", false>
    }
  : K extends "placed"
    ? { type(kind: "fixed"): BodyBuilder<"fixed">; type(kind: "dynamic"): BodyBuilder<"dynamic"> }
    : unknown) &
  (K extends "kinematic"
    ? { placement(value: NonNullable<Rigid.Options["placement"]>): BodyBuilder<K> }
    : {
        position(value: Space.Vec3): BodyBuilder<K extends "initial" ? "placed" : K>
        rotation(value: Space.Vec3): BodyBuilder<K extends "initial" ? "placed" : K>
      }) &
  (K extends "dynamic" | "initial" | "placed"
    ? {
        velocity(value: Space.Vec3): BodyBuilder<"dynamic">
        spin(value: Space.Vec3): BodyBuilder<"dynamic">
        density(value: number): BodyBuilder<"dynamic">
        drag(value: number): BodyBuilder<"dynamic">
        pushes(value: ReadonlyArray<Rigid.Push>): BodyBuilder<"dynamic">
      }
    : unknown) &
  (Ready extends true
    ? {
        children<const C extends BodyChildren>(
          ...xs: C
        ): Entry<UsesOf<C[number]>, "node", Needs<C[number]>, HasClock<ClockOf<C[number]>>>
      }
    : unknown)
/** A joint a body holds: a part only `h.rigidBody` takes. */
export type Joint = Entry<never, "joint">
// Each kind takes its own options in one object, as a collider does, so a pair of stops is given
// together or not at all, and a kind that doesn't turn or run along an axis takes none.
interface JointTags {
  /**
   * Turns round `axis`, `angle` degrees from where the body is placed (0 when left out), held
   * between the stops `min` and `max`, counted from there too, when they're given.
   */
  hinge(value: Rigid.JointOptions<"hinge">): Joint
  /**
   * Runs along `axis`, `travel` units from where the body is placed (0 when left out), held
   * between the stops `min` and `max`, counted from there too, when they're given.
   */
  slide(value: Rigid.JointOptions<"slide">): Joint
  /** Turns any way round its anchor, and stays on it. */
  ball(value?: Rigid.JointOptions<"ball">): Joint
  /** Holds it to the other as it started, as if the two were one. */
  weld(value?: Rigid.JointOptions<"weld">): Joint
}
type BodyChildren = ReadonlyArray<Input | Joint | ReadonlyArray<Part | Joint>>

export interface Tags {
  /** One moving assembly. Give the tree to Physics.simulate({ scene, length }) and draw
   * Physics.at(recording, time). Each mesh contributes a collider unless .collider sets one
   * for the whole body. Defaults to dynamic. Set .type("fixed") for the floor. */
  readonly rigidBody: BodyBuilder
  /**
   * What holds the h.rigidBody it's put in to another body, `to` by name, or to the world where it
   * starts when `to` is left out, at `anchor`, a point of the body's own in the coordinates its
   * meshes are in (its origin when left out). `.hinge` lets it turn round `axis` and `.slide` run
   * along it, `axis` in the body's own axes; `.ball` lets it turn any way round the anchor, and
   * `.weld` holds it as it's placed. Place the bodies at rest, joined: the other body's side is
   * where the anchor is then, a hinge's `angle` or a slide's `travel` opens it from there, and
   * its stops count from there too. The two bodies don't collide. Physics.simulate moves them: for
   * a turn or a run the film says at each moment, use a part's `.hinge` or `.slide` instead.
   * `Physics.joint` reads it back by `name`, its body's name when left out.
   */
  readonly joint: JointTags
  readonly group: Omit<Group, never> & {
    <const C extends Children>(...xs: C): Group<UsesOf<C[number]>, Needs<C[number]>, ClockOf<C[number]>>
  }
  /** Repeat the same parts at every placement, with a single evaluation per sample. */
  readonly instances: Repeated
  /**
   * One part in versions of less and less detail, each drawn by the views where it looks smaller
   * than the one before: give them with `.levels([{ pictureHeight, children }, …])`, finest first.
   * Each view, the camera and each `Space.pass`, chooses one level of each copy at each shutter
   * sample, by how tall its picture is where the part stands, in the part's own units, copies placed
   * on the GPU from columns included. `corte frame` lists what each chose, copy by copy, or, for
   * copies whose places a run writes on the GPU, which levels they may draw within its bounds.
   */
  readonly detail: Detail
  readonly box: Figure<"box", true>
  readonly sphere: Figure<"sphere", true>
  readonly cylinder: Figure<"cylinder", true>
  readonly plane: Figure<"plane", true>
  /** A unit card facing each camera. Use shape "circle" and diameter for a round point.
   * Each enclosing placement's spriteRoll adds to the card's own roll, in degrees. */
  readonly sprite: Facing<"sprite", true>
  /** A camera-facing strip through local positions. Each point can override the full width,
   * tint the material and fade it. Supply the entire path at the current instant. */
  readonly ribbon: Facing<"ribbon", false>
  /**
   * Many points in one thing, each a disc facing the camera, from arrays: drawn by the GPU from
   * one buffer, without a node or a placement a point. Place, turn and scale the cloud as any
   * thing; its points keep their size across a turn, as sprites do.
   */
  readonly points: PointsWithoutGeometry
  readonly extrude: Figure<"extrude">
  readonly lathe: Figure<"lathe">
  readonly tube: Figure<"tube">
  readonly sweep: Figure<"sweep">
  /** A surface through changing cross sections, as `Space.loft` makes, from `.geometry({ sections })`. */
  readonly loft: Figure<"loft">
  /**
   * One solid that all its operands fill: a handle welded to a mug, a boss on a housing. Its
   * operands are solids, shapes, meshes or other booleans, placed in its coordinates. See
   * `Space.union`.
   */
  readonly union: BooleanTag
  /**
   * Its first operand with the others cut out of it: a slot in a housing, a bore through a block.
   * Each cutter paints the faces of the cut it makes. See `Space.subtract`.
   */
  readonly subtract: BooleanTag
  /**
   * The solid all its operands fill at once: a lens from two balls, a model's half on one side of
   * a box, to show its section. See `Space.intersect`.
   */
  readonly intersect: BooleanTag
  readonly text: Lettering
  readonly mesh: <M extends Space.Mesh | ModelFile>(value: M) => Model<M>
  /** A glTF scene. Draw its surfaces as a child, select a camera, or place its lights independently. */
  readonly scene: (value: Space.Mesh | ModelFile) => Studio
  readonly pointLight: Light<{ position: Space.Vec3; style: Point }>
  readonly spotLight: Light<{ position: Space.Vec3; target: Target; style: Spot }>
  /**
   * A lit rectangle, as a softbox or a panel: its middle at `position`, its face toward `target`,
   * its size and how bright it lights where it's aimed in `style` (see `Space.RectAreaLight`).
   * `.up(direction)`, in its group's axes as its position is, turns it round its aim: its height
   * runs as near to it as it can, `[0, 1, 0]` by default. In a group it's placed, turned and sized
   * with the group, and stays a rectangle.
   *
   * ```ts
   * import { Space } from "corte-video"
   *
   * export const Key = Space.view({
   *   name: "Key",
   *   view: (h) =>
   *     h.rectAreaLight
   *       .position([-2, 2.5, 2])
   *       .target({ local: [0, 0.5, 0] })
   *       .style({ width: 1.5, height: 1, color: "#FFF4E8" }),
   * })
   * ```
   */
  readonly rectAreaLight: Light<
    { position: Space.Vec3; target: Target; style: Rect },
    "position" | "target" | "style",
    { up: Space.Vec3 }
  >
  readonly world: { camera(value: Lens): World }
}

interface Elements extends View.Elements {
  readonly Tags: Tags
  readonly Host: never
}

export type Helper<P = unknown, SR extends ViewReads = Empty, S extends string = never> = View.HelperBase<never, P> &
  Tags &
  Component.SharedHelpers<SR> &
  ([S] extends [never] ? Empty : { readonly slots: { readonly [K in S]: Slot<K> } })

type Options<P, SR extends ViewReads, Sl extends string, C> = {
  readonly name: string
  readonly props?: Schema.Codec<P, unknown>
  readonly reads?: SR
  readonly slots?: ReadonlyArray<Sl>
  readonly view: (h: Helper<NoInfer<P>, NoInfer<SR>, NoInfer<Sl>>) => C
} & (Empty extends NoInfer<P> ? unknown : { readonly props: Schema.Codec<P, unknown> }) &
  (Empty extends NoInfer<SR> ? unknown : { readonly reads: SR }) &
  ([NoInfer<Sl>] extends [never] ? unknown : { readonly slots: ReadonlyArray<Sl> })

type Args<P> = { readonly key?: string } & (0 extends 1 & P ? { readonly props: P } : Empty) &
  (Empty extends P ? { readonly props?: P } : { readonly props: P })
// The slots a call takes: none for a view without them, and otherwise the declared names. A slot
// the view places takes spatial parts, one it paints with takes a video drawing, and one it uses
// both ways takes nothing. As Effect UI's `SlotOptions`, the map as passed is checked whole.
type SlotArgs<Sl extends string, X, U, Msg> = [Sl] extends [never]
  ? { readonly slots?: never }
  : { readonly slots?: X & Given<Sl, X, U, Msg> }
type Given<Sl extends string, X, U, Msg> = {
  readonly [K in Names<X>]?: K extends Sl ? Fit<Value<X, K>, K, U, Msg> : never
}
type Value<X, K> = X extends unknown ? (K extends keyof X ? X[K] : never) : never
// What a slot was given fits, and is left as it is, or doesn't, and is told what the slot takes.
// Asked once, as a whole: a drawing's builder is too deep to intersect with every shape it may have.
type Fit<V, K, U, Msg> =
  K extends Paints<U>
    ? K extends Places<U>
      ? never
      : Or<V, DrawnInput<Msg, unknown>>
    : K extends Places<U>
      ? Or<V, Input>
      : Or<V, Input | DrawnInput<Msg, unknown>>
type Or<V, Taken> = [V] extends [Taken] ? unknown : Taken

export interface Vocabulary {
  readonly tags: Tags
  /** A pure spatial component. Its root determines whether it belongs in a group or on h.space. */
  view<P = Empty, const SR extends ViewReads = Empty, const Sl extends string = never, C extends Root = Root>(
    this: void,
    options: Options<P, SR, Sl, C>,
  ): <Msg, const X extends object = never>(
    h: View.HelperBase<Msg, unknown>,
    args: Args<P> & SlotArgs<Sl, X, UsesOf<C>, NoInfer<Msg>>,
  ) => Entry<
    Lift<X, UsesOf<C>>,
    KindOf<C>,
    Needs<C> | Component.SharedRequirements<SR> | SlotNeeds<X>,
    HasClock<ViewClock<C, SR, X>>
  >
}

type Sized = SizedTexture<DrawnInput<never, unknown>>
const roles = ["texture", "normalMap"] as const
const isSampled = (value: Map): value is Sampled<Picture> => "source" in value && "sampling" in value
const isEntry = (value: unknown): value is Root =>
  Predicate.hasProperty(value, content) && Predicate.hasProperty(value, owner)
const unwrap = (value: Root) => value[content]

/** A drawing a surface is painted with, as its material keeps it: the view that holds the surface draws it. */
export class Drawing {
  readonly texture: Sized
  readonly sampling: Sampling | undefined
  constructor(texture: Sized, sampling: Sampling | undefined) {
    this.texture = texture
    this.sampling = sampling
  }
}
export const isDrawing = Schema.is(Schema.instanceOf(Drawing))

/** All the drawings to mount for the final material, including named shader inputs. */
const drawingsIn = (material: unknown) => {
  const found: Array<Drawing> = []
  if (Predicate.hasProperty(material, "texture") && isDrawing(material.texture)) {
    found.push(material.texture)
  }
  if (Predicate.hasProperty(material, "normalMap") && isDrawing(material.normalMap)) {
    found.push(material.normalMap)
  }
  if (Predicate.hasProperty(material, "shader") && isCall(material.shader)) {
    for (const binding of Object.values(material.shader.bindings ?? {})) {
      if (isMounted(binding) && isDrawing(binding.picture)) found.push(binding.picture)
    }
  }
  return found
}

// The drawings the surfaces below a group are painted with, each once, in the order they come.
class Drawings {
  readonly all: ReadonlyArray<Sized>
  constructor(all: ReadonlyArray<Sized>) {
    this.all = all
  }
}
const isPostList = Schema.is(Schema.Array(Schema.instanceOf(Call)))
const isDrawings = Schema.is(Schema.instanceOf(Drawings))
const drawingsProp = "corte/drawings"
const none: ReadonlyArray<Sized> = []

/** The element of a boolean: its operation, its paint and placement, and its operands as children. */
export const solidTag = "space-solid"
/** A level of `h.detail`: what it shows, and how tall a view's picture is at most when it draws it. */
export const levelTag = "space-level"

/** The element that holds a root with its drawings beside it. It isn't a part: what it holds is. */
export const besideTag = "space-beside"

/** Lights affect every camera and contribute no geometry of their own. */
export const isLightTag = (tag: string) =>
  tag === "space-point" || tag === "space-spot" || tag === "space-rect-area" || tag === "space-lights"
// What a slot was given, as nodes: a part, a list of them, or a video drawing, which paints nothing here.
const slotNodes = (value: unknown): ReadonlyArray<View.Node<unknown, unknown>> =>
  Array.isArray(value)
    ? value.flatMap(slotNodes)
    : isContent(value)
      ? [View.isElementBuilder(value) ? View.build(value, []) : value]
      : []
// What a part is painted with: a surface's own materials say, and a group keeps what its parts said.
// A view placed as a part is painted with what the parts in its slots are: they were written where
// the call was, so the view that calls holds their drawings.
const drawingsOf = (node: View.Node<unknown, unknown>): ReadonlyArray<Sized> => {
  if (node._tag === "Child") {
    const slots: unknown = Predicate.hasProperty(node, "slots") ? node.slots : undefined
    if (!Predicate.isObject(slots)) return none
    let found: Array<Sized> | undefined
    for (const part of Object.values(slots).flatMap(slotNodes)) {
      for (const drawing of drawingsOf(part)) if (found?.includes(drawing) !== true) (found ??= []).push(drawing)
    }
    return found ?? none
  }
  if (node._tag !== "Element") return none
  const kept = node.props[drawingsProp]
  // A boolean keeps its operands' drawings and is painted with its own.
  const solid = node.tag === solidTag
  if (isDrawings(kept) && !solid) return kept.all
  if (node.tag !== "space-mesh" && node.tag !== "space-text" && !solid) return none
  let out: Array<Sized> | undefined = solid && isDrawings(kept) ? [...kept.all] : undefined
  const read = (material: unknown) => {
    for (const { texture } of drawingsIn(material)) {
      if (out?.includes(texture) !== true) (out ??= []).push(texture)
    }
  }
  read(node.props["material"])
  const named = node.props["materials"]
  if (Predicate.isObject(named)) Object.values(named).forEach(read)
  return out ?? none
}

// The slots a drawing places, in what it draws and in what it passes on to a child's slots.
const outlets = (input: unknown, found: Array<string>): void => {
  if (Array.isArray(input)) {
    for (const each of input) outlets(each, found)
  } else if (View.isElementBuilder(input)) {
    outlets(input.content, found)
  } else if (Predicate.hasProperty(input, "_tag")) {
    if (input._tag === "Outlet" && Predicate.hasProperty(input, "name") && typeof input.name === "string") {
      found.push(input.name)
    } else if (input._tag === "Element" && Predicate.hasProperty(input, "children")) {
      outlets(input.children, found)
    } else if (input._tag === "Child" && Predicate.hasProperty(input, "slots") && Predicate.isObject(input.slots)) {
      outlets(Object.values(input.slots), found)
    }
  }
}

/**
 * A root with the drawings its surfaces are painted with. Effect UI tells the children of one view
 * apart by name and key, and what a drawing shares with what it draws, its size, is a child's to
 * share. A surface is an element, though, told apart by its place. So a surface only names its
 * drawings, and the root of the tree it was written in holds them, each once: a view's root or an
 * inline world. A part given to another view's slot and a variant of a batch were written in that
 * tree too, so one drawing on several of them is made once, where it was written.
 */
export const rooted = (
  input: NonText<unknown, unknown>,
  part: "view" | "space" = "view",
  key = "",
): Exclude<View.Node<unknown, unknown>, View.Text> => {
  const node = View.isElementBuilder(input) ? View.build(input, []) : input
  const drawings = drawingsOf(node)
  if (drawings.length === 0) return node
  const placed: Array<string> = []
  for (const drawing of drawings) outlets(drawing.content, placed)
  const twice = placed.find((name, index) => placed.indexOf(name) !== index)
  if (twice !== undefined) {
    throw new Error(
      `The slot "${twice}" is placed in two drawings. A slot is placed once: make one drawing of it with Video.texture and paint each surface with that drawing.`,
    )
  }
  // Beside the root and before it, never among its children: a batch's are its variants, a
  // surface's its text, and a root may be another view's call.
  const holder = View.toNode(hold(part, key, drawings))
  return View.build(View.withContent(new View.ElementBuilder<never>(besideTag), [holder, node]), [])
}

const fields = (previous: unknown, next: unknown) => ({ ...fieldsOf(previous), ...fieldsOf(next) })
const layerKeys = ["coat", "anisotropy", "iridescence", "sheen"] as const
// A material's setters merge its layers field by field too, as a thing's material goes over a
// model's: a field given as `undefined` takes back what came before, and the layer as `undefined`
// takes the whole layer back.
const painted = (previous: unknown, next: unknown) => {
  const merged: Record<string, unknown> = fields(previous, next)
  for (const key of layerKeys) {
    const layer = Predicate.hasProperty(next, key) ? next[key] : undefined
    if (layer === undefined) continue
    const before = Predicate.hasProperty(previous, key) ? previous[key] : undefined
    merged[key] = Record.filter(fields(before, layer), Predicate.isNotUndefined)
  }
  return merged
}
const decodePoints = Schema.decodeUnknownResult(Clouds.PointsInput)

export const vocabulary = (binding: WorldBindings): Vocabulary => {
  const part = (item: Part | Joint) => item && item[content]
  const input = (x: BodyChildren[number]) => (!x || content in x ? part(x) : x.map(part))
  // A group keeps what the parts it takes are painted with, for the root to hold.
  const keep = <B extends View.ElementBuilder<never, unknown>>(
    parent: B,
    nodes: ReadonlyArray<View.Node<unknown, unknown>>,
  ): B => {
    let all: Set<Sized> | undefined
    for (const node of nodes) {
      const drawings = drawingsOf(node)
      if (drawings.length === 0) continue
      if (all === undefined) {
        const before = parent.elementProps[drawingsProp]
        all = new Set(isDrawings(before) ? before.all : none)
      }
      for (const drawing of drawings) all.add(drawing)
    }
    return all === undefined ? parent : parent.prop(drawingsProp, new Drawings([...all]))
  }
  const take = <B extends View.ElementBuilder<never, unknown>>(
    parent: B,
    inputs: ReadonlyArray<View.Input<unknown, unknown>>,
  ): B => {
    const nodes = View.children(inputs)
    return keep(View.withContent(parent, nodes), nodes)
  }
  const root = (input: NonText<unknown, unknown>) => rooted(input)
  const children = (xs: Children) => xs.map(input)
  // A slot holds spatial parts or a video drawing. Unwrap the parts and pass a drawing as it is.
  // A part is built here, where it was written, so the view that passes it holds what it's painted with.
  const item = (x: unknown) => {
    if (!isEntry(x)) return isContent(x) ? x : undefined
    const part = unwrap(x)
    return View.isElementBuilder(part) ? View.build(part, []) : part
  }
  const held = (x: unknown): View.Input<unknown, unknown> => (Array.isArray(x) ? x.map(item) : item(x))
  const map = (value: Map, role: (typeof roles)[number]) => {
    const sampled = isSampled(value)
    const source = sampled ? value.source : value
    const sampling = sampled ? value.sampling : undefined
    return isSized(source) ? new Drawing(source, sampling) : picture(source, role, sampling)
  }
  // Keep drawings mounted with their owning surface. Resolve only the final paint at capture.
  const shaderPaint = (call: NonNullable<Painting["shader"]> | PostEffect["shader"]) => {
    const { program, bindings, params, maxDisplacement, issue } = call
    // A picture input's picture is mounted with the surface, as a texture is.
    const reads = new Map(
      program.inputs.flatMap((input) => (input.kind === "picture" ? [[input.name, input.read] as const] : [])),
    )
    const maps =
      bindings &&
      Record.map(bindings, (value, key) => {
        const read = reads.get(key)
        return read !== undefined && isPicture(value) ? new Mounted(map(value, mapRole(read)), read) : value
      })
    return new Call(call.target, program, maps, params, call.attributes, maxDisplacement, issue)
  }
  const paint = ({ texture, normalMap, shader, layer, ...value }: Painting) => ({
    ...(layer === undefined ? {} : { layer: layer.name }),
    ...value,
    ...(shader === undefined ? {} : { shader: shader === null ? null : shaderPaint(shader) }),
    ...(texture === undefined ? {} : { texture: map(texture, "texture") }),
    ...(normalMap === undefined ? {} : { normalMap: map(normalMap, "normalMap") }),
  })
  class Element<K extends Kind> extends View.ElementBuilder<never> {
    declare readonly [entryType]: Entry<never, K, never, never>[typeof entryType]
    get [owner]() {
      return binding
    }
    get [content]() {
      return this
    }
  }
  class Placed extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    anchor(value: Space.Vec3 | undefined) {
      return this.joint("anchor", value)
    }
    slide(value: Scene3D.Slide | undefined) {
      return this.joint("slide", value)
    }
    hinge(value: Scene3D.Hinge | undefined) {
      return this.joint("hinge", value)
    }
    // `undefined` takes a joint away, as `.animation(undefined)` takes a clip.
    private joint(key: "anchor" | "slide" | "hinge", value: unknown) {
      return value === undefined
        ? View.withFields(this, { elementProps: Record.remove(this.elementProps, key) })
        : this.prop(key, value)
    }
    rotation(value: Space.Vec3) {
      return this.prop("rotation", value)
    }
    scale(value: number | Space.Vec3) {
      return this.prop("scale", value)
    }
    target(value: Space.Vec3) {
      return this.prop("target", value)
    }
    up(value: Space.Vec3) {
      return this.prop("up", value)
    }
    placement(value: Scene3D.Placement) {
      let next = this
      for (const key of ["position", "anchor", "slide", "hinge", "rotation", "scale", "target", "up"] as const) {
        if (value[key] !== undefined) next = next.prop(key, value[key])
      }
      return next
    }
  }
  class Surface extends Placed {
    reflections(value: Scene3D.Reflections) {
      return this.prop("reflections", value)
    }
    ambient(value: Scene3D.Ambient) {
      return this.prop("ambient", value)
    }
    deform(value: Deform.Call | Deform.Grid) {
      if (!(definition in value)) {
        return this.prop("field", undefined).prop("deformationError", undefined).prop("deformation", value)
      }
      const owner = value[definition]
      const encoded = owner.encode(value.params)
      if (Result.isFailure(encoded)) return this.prop("deformationError", owner.name + ": " + encoded.failure.message)
      return this.prop("field", new Resource({ kind: "field", value: owner }))
        .prop("deformationError", undefined)
        .prop("deformation", { name: owner.name, params: encoded.success })
    }
    material(value: Painting) {
      return this.prop("material", painted(this.elementProps["material"], paint(value)))
    }
    materials(values: Readonly<Record<string, NamedPainting>>) {
      const previous = this.elementProps["materials"]
      const next = Record.map(values, paint)
      return this.prop(
        "materials",
        Record.map(Predicate.isObject(previous) ? Record.union(previous, next, painted) : next, (paint) =>
          painted(undefined, paint),
        ),
      )
    }
    shadow(value: Scene3D.Participation) {
      const previous = this.elementProps["shadow"]
      if (previous === undefined) return this.prop("shadow", value)
      return this.prop(
        "shadow",
        fields(
          typeof previous === "boolean" ? { cast: previous } : previous,
          typeof value === "boolean" ? { cast: value } : value,
        ),
      )
    }
  }
  class Mesh extends Surface {
    declare readonly "~With"?: Mesh
    declare readonly [solidOperand]: never
    children(value: Space.Mesh | ModelFile): Mesh {
      return this.prop("mesh", model(value))
    }
    camera(node: string, parents: ReadonlyArray<Scene3D.Placement> = []) {
      return { [selection]: true, model: this.elementProps, node, parents } satisfies CameraSelection
    }
    lights(names?: ReadonlyArray<string>) {
      const lamps = new Element<"node">("space-lights").prop("model", this.elementProps)
      return names === undefined ? lamps : lamps.prop("names", names)
    }
    animation(value: Play | undefined) {
      return value === undefined
        ? View.withFields(this, { elementProps: Record.remove(this.elementProps, "animation") })
        : this.prop("animation", value)
    }
    nodes(value: NodeEdits) {
      const previous = this.elementProps["nodes"]
      const next = new Map<string, unknown>(Predicate.isObject(previous) ? Object.entries(previous) : [])
      for (const [name, edit] of Object.entries(value)) {
        if (edit === undefined) {
          next.delete(name)
          continue
        }
        const before = next.get(name)
        let patch = edit
        if (edit.morphs !== undefined) {
          const prior = Predicate.hasProperty(before, "morphs") ? before.morphs : undefined
          const weights = Record.filter(fields(prior, edit.morphs), Predicate.isNotUndefined)
          patch = { ...edit, morphs: Record.isEmptyRecord(weights) ? undefined : weights }
        }
        const merged = Record.filter(fields(before, patch), Predicate.isNotUndefined)
        // Keep an explicitly named empty edit so a misspelled node still fails validation.
        if (Record.isEmptyRecord(merged) && Object.keys(edit).length > 0) next.delete(name)
        else next.set(name, merged)
      }
      return next.size === 0
        ? View.withFields(this, { elementProps: Record.remove(this.elementProps, "nodes") })
        : this.prop("nodes", Object.fromEntries(next))
    }
    pose({ animation, nodes }: Space.Pose) {
      const next = animation === undefined ? this : this.animation(animation)
      return nodes === undefined ? next : next.nodes(nodes)
    }
  }
  class Primitive extends Surface {
    declare readonly "~With"?: Primitive
    declare readonly [solidOperand]: never
    roll(value: number) {
      return this.prop("roll", value)
    }
    wall(value: Space.Wall | undefined) {
      const mesh = this.elementProps["mesh"]
      if (!Predicate.isObject(mesh)) return this
      if (value !== undefined) return this.prop("mesh", { ...mesh, wall: value })
      return View.withFields(this, {
        elementProps: Record.remove(this.prop("mesh", Record.remove(mesh, "wall")).elementProps, "materials"),
      })
    }
    geometry(value: Geometry<ShapeOf<Form>>) {
      const previous = this.elementProps["mesh"]
      const kind = Predicate.hasProperty(previous, "kind") ? previous.kind : undefined
      return this.prop("mesh", {
        ...value,
        kind,
        ...(Predicate.hasProperty(previous, "wall") ? { wall: previous.wall } : {}),
      })
    }
  }
  class Points extends Surface {
    declare readonly "~With"?: Points
    geometry(value: Clouds.PointsGeometry) {
      const decoded = decodePoints(value)
      if (Result.isFailure(decoded)) {
        return this.prop("mesh", { kind: "points" }).prop("pointsError", decoded.failure.message)
      }
      const { diameter, diameters, shape = "circle", positions, colors, opacities } = decoded.success
      const computed = [positions, colors, diameters, opacities].some(isComputed)
      if (computed) {
        const made = Clouds.packed({
          positions,
          ...(colors === undefined ? {} : { colors }),
          ...(diameters === undefined ? {} : { diameters }),
          ...(opacities === undefined ? {} : { opacities }),
        })
        if (Result.isFailure(made)) return this.prop("mesh", { kind: "points" }).prop("pointsError", made.failure)
        const { columns, ...seen } = made.success
        return this.prop("pointsError", undefined).prop("mesh", {
          kind: "points",
          shape,
          data: new PackedCloud(columns),
          diameter: diameter ?? 1,
          ...seen,
        })
      }
      const made = Clouds.cloud({
        positions: isComputed(positions) ? new Float32Array() : positions,
        ...(colors === undefined || isComputed(colors) ? {} : { colors }),
        ...(opacities === undefined || isComputed(opacities) ? {} : { opacities }),
        ...(diameters === undefined || isComputed(diameters) ? {} : { diameters }),
      })
      if (Result.isFailure(made)) return this.prop("mesh", { kind: "points" }).prop("pointsError", made.failure)
      const { buffer, ...seen } = made.success
      return this.prop("pointsError", undefined).prop("mesh", {
        kind: "points",
        shape,
        data: new PointCloud(buffer),
        diameter: diameter ?? 1,
        ...seen,
      })
    }
  }
  class Text extends Surface {
    declare readonly "~With"?: Text
    geometry({
      font,
      depth,
      spacing,
    }: {
      readonly font: FontFile
      readonly depth?: number
      readonly spacing?: number
    }) {
      if (!isFontFile(font)) return this.prop("fontError", "Give h.text a font from Assets.font or GoogleFonts")
      return this.prop("mesh", {
        kind: "text",
        font: font.name,
        ...(depth === undefined ? {} : { depth }),
        ...(spacing === undefined ? {} : { spacing }),
      }).prop("corte/bindings", new Bindings([font]))
    }
    children(text: string) {
      return View.withContent(this, [text])
    }
  }
  class RigidElement extends Element<"node"> {
    declare readonly "~With"?: RigidElement
    private setting(change: Rigid.Options) {
      const previous = this.elementProps["body"]
      return this.prop("body", new Rigid.Body({ ...(Rigid.isBody(previous) ? previous.options : {}), ...change }))
    }
    name(name: string) {
      return this.setting({ name })
    }
    type(kind: Rigid.Kind) {
      return this.setting({ kind })
    }
    collider(collider: Rigid.Colliders<Rigid.Shape>) {
      return this.setting({ collider })
    }
    position(position: Space.Vec3) {
      return this.setting({ position })
    }
    rotation(rotation: Space.Vec3) {
      return this.setting({ rotation })
    }
    placement(placement: NonNullable<Rigid.Options["placement"]>) {
      return this.setting({ placement })
    }
    friction(friction: number) {
      return this.setting({ friction })
    }
    bounce(bounce: number) {
      return this.setting({ bounce })
    }
    density(density: number) {
      return this.setting({ density })
    }
    drag(drag: number) {
      return this.setting({ drag })
    }
    velocity(velocity: Space.Vec3) {
      return this.setting({ velocity })
    }
    spin(spin: Space.Vec3) {
      return this.setting({ spin })
    }
    pushes(pushes: ReadonlyArray<Rigid.Push>) {
      return this.setting({ pushes })
    }
    children<const C extends BodyChildren>(...xs: C): this {
      return take(this, xs.map(input))
    }
  }
  class JointElement extends Element<"joint"> {
    hinge(value: Rigid.JointOptions<"hinge">) {
      return this.prop("joint", new Rigid.Linked({ ...value, kind: "hinge" }))
    }
    slide(value: Rigid.JointOptions<"slide">) {
      return this.prop("joint", new Rigid.Linked({ ...value, kind: "slide" }))
    }
    ball(value: Rigid.JointOptions<"ball"> = {}) {
      return this.prop("joint", new Rigid.Linked({ ...value, kind: "ball" }))
    }
    weld(value: Rigid.JointOptions<"weld"> = {}) {
      return this.prop("joint", new Rigid.Linked({ ...value, kind: "weld" }))
    }
  }
  class Cluster extends Placed {
    declare readonly "~With"?: Cluster
    reflections(value: Scene3D.Reflections) {
      return this.prop("reflections", value)
    }
    ambient(value: Scene3D.Ambient) {
      return this.prop("ambient", value)
    }
    children<const C extends Children>(...xs: C): this {
      return take(this, children(xs))
    }
  }
  // A list among a boolean's operands is one operand: the union of what it holds.
  const isList = (x: Input): x is ReadonlyArray<Part> => Array.isArray(x)
  const operand = (x: Input) => (isList(x) ? new Combined(solidTag).prop("operation", "union").children(...x) : x)
  class Combined extends Surface {
    declare readonly "~With"?: Combined
    declare readonly [solidOperand]: never
    children(...xs: Children): this {
      return take(this, children(xs.map(operand)))
    }
  }
  class Instances extends Placed {
    declare readonly "~With"?: Instances
    reflections(value: Scene3D.Reflections) {
      return this.prop("reflections", value)
    }
    ambient(value: Scene3D.Ambient) {
      return this.prop("ambient", value)
    }
    override key(key: string) {
      return super.key(key).prop("batchKey", key)
    }
  }
  class Detail extends Placed {
    declare readonly "~With"?: Detail
    reflections(value: Scene3D.Reflections) {
      return this.prop("reflections", value)
    }
    ambient(value: Scene3D.Ambient) {
      return this.prop("ambient", value)
    }
    levels(levels: ReadonlyArray<{ readonly pictureHeight?: number | undefined; readonly children: Input }>) {
      const each = levels.map(({ pictureHeight, children: shown }, index) => {
        const level = new Element<"node">(levelTag).key(String(index))
        return take(pictureHeight === undefined ? level : level.prop("pictureHeight", pictureHeight), [input(shown)])
      })
      // Levels given again replace the ones before, and what those were painted with.
      return take(View.withFields(this, { elementProps: Record.remove(this.elementProps, drawingsProp) }), each)
    }
  }
  class PointLight extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    style(value: Partial<Point>) {
      return this.props(value)
    }
  }
  class SpotLight extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    target(value: Target) {
      return this.prop("point", value)
    }
    style(value: Partial<Spot>) {
      return this.props(value)
    }
  }
  class RectAreaLight extends Element<"node"> {
    position(value: Space.Vec3) {
      return this.prop("position", value)
    }
    target(value: Target) {
      return this.prop("point", value)
    }
    up(value: Space.Vec3) {
      return this.prop("up", value)
    }
    style(value: Partial<Rect>) {
      return this.props(value)
    }
  }
  class WorldRoot extends Element<"world"> {
    camera(value: Lens) {
      return this.prop("camera", lens(value))
    }
    post(...effects: ReadonlyArray<PostInput>) {
      const added = effects.flat().flatMap((effect) => (effect ? [shaderPaint(effect.shader)] : []))
      if (added.length === 0) return this
      const previous = this.elementProps["post"]
      const kept = this.elementProps[drawingsProp]
      const all = new Set(isDrawings(kept) ? kept.all : none)
      for (const shader of added) {
        for (const drawing of drawingsIn({ shader })) all.add(drawing.texture)
      }
      const world = this.prop("post", [...(isPostList(previous) ? previous : []), ...added])
      return all.size ? world.prop(drawingsProp, new Drawings([...all])) : world
    }
    environment(value: Environment) {
      return this.prop(
        "environment",
        fields(
          this.elementProps["environment"],
          value.sky?.kind === "panorama"
            ? { ...value, sky: { ...value.sky, panorama: sky(value.sky.panorama) } }
            : value,
        ),
      )
    }
    children<const C extends Children>(...xs: C) {
      return take(this, children(xs))
    }
  }
  const mesh = new Mesh("space-mesh")
  const shape = (kind: Exclude<Space.Shape["kind"], "text">) => new Primitive("space-mesh").prop("mesh", { kind })
  const tags = {
    box: shape("box"),
    plane: shape("plane"),
    sprite: shape("sprite"),
    ribbon: shape("ribbon"),
    sphere: shape("sphere"),
    cylinder: shape("cylinder"),
    lathe: shape("lathe"),
    extrude: shape("extrude"),
    tube: shape("tube"),
    sweep: shape("sweep"),
    loft: shape("loft"),
    text: new Text("space-text"),
    points: new Points("space-mesh").prop("mesh", { kind: "points" }),
    rigidBody: new RigidElement("space-rigid-body"),
    joint: new JointElement("space-joint"),
    group: View.shorthand(new Cluster("space-group")),
    instances: builder<Input, Instances>(
      new Instances("instances").forward(finish),
      input,
      (parent, inputs) => take(parent, inputs),
      // A variant is built once, here, so the batch keeps what it's painted with for the root.
      (parent, variants) => keep(parent, View.children(variants)),
    ),
    union: View.shorthand(new Combined(solidTag).prop("operation", "union")),
    subtract: View.shorthand(new Combined(solidTag).prop("operation", "subtract")),
    intersect: View.shorthand(new Combined(solidTag).prop("operation", "intersect")),
    detail: new Detail("space-detail"),
    mesh: View.shorthand(mesh),
    scene: View.shorthand(mesh),
    pointLight: new PointLight("space-point"),
    spotLight: new SpotLight("space-spot"),
    rectAreaLight: new RectAreaLight("space-rect-area"),
    world: new WorldRoot("space-world"),
  } satisfies Tags
  const component = Component.withElements<Elements>({ name, tags, textParents: ["space-text"] })
  return {
    tags,
    view: <P, SR extends ViewReads, Sl extends string, C extends Root>(options: Options<P, SR, Sl, C>) => {
      // The call below checks the slots by name and by use. The component under it takes any.
      const names: ReadonlyArray<string> = options.slots ?? []
      const mount = stateless(component, {
        ...options,
        slots: names,
        view: (h: Component.ViewHelper<P, never, Elements, Empty, string, SR>) => {
          const slots = slotEntries<Sl>(options.slots ?? [], h.slots, binding)
          return root(unwrap(options.view(Object.assign(h, { slots }))))
        },
      })
      // The call's types check its slots against how the view uses each. Here they're what
      // they hold: parts to unwrap, or a drawing to pass on.
      return <Msg, const X extends object = never>(
        h: View.HelperBase<Msg, unknown>,
        args: Args<P> & SlotArgs<Sl, X, UsesOf<C>, NoInfer<Msg>>,
      ) => {
        const given: unknown = args.slots
        const rest: Args<P> = args
        const slots: Record<string, View.Input<unknown, unknown>> = Predicate.isObject(given)
          ? Object.fromEntries(Object.entries(given).map(([key, value]) => [key, held(value)]))
          : {}
        const from: View.HelperBase<unknown, unknown> = h
        return new Entry<
          Lift<X, UsesOf<C>>,
          KindOf<C>,
          Needs<C> | Component.SharedRequirements<SR> | SlotNeeds<X>,
          HasClock<ViewClock<C, SR, X>>
        >(binding, mount(from, Object.assign({}, rest, { slots, fallback: undefined })))
      }
    },
  }
}

function slotEntries<S extends string>(
  names: ReadonlyArray<S>,
  outlets: Readonly<Record<string, View.Outlet>> | undefined,
  binding: WorldBindings,
): { readonly [K in S]: Slot<K> }
function slotEntries(
  names: ReadonlyArray<string>,
  outlets: Readonly<Record<string, View.Outlet>> | undefined,
  binding: WorldBindings,
) {
  return Record.fromIterableWith(names, (key) => {
    const outlet = outlets?.[key]
    if (outlet === undefined) throw new Error(`Missing outlet for Space slot "${key}"`)
    return [key, new Held<string>(binding, outlet)]
  })
}
// A slot is the outlet itself, so a video drawing can hold it, with what a spatial parent unwraps.
class Held<N extends string> extends Entry<{ readonly places: N }, "node"> implements Slot<N> {
  declare readonly [slot]: N
  readonly _tag = "Outlet"
  readonly name: string
  constructor(binding: WorldBindings, outlet: View.Outlet) {
    super(binding, outlet)
    this.name = outlet.name
  }
}
