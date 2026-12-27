import * as Deform from "../deform.ts"
import { definition } from "../scene/deformation.ts"
import * as Result from "effect/Result"
import * as Repetition from "./instances.ts"
import type * as Copies from "../scene/instances.ts"
import * as Spatial from "./world.ts"
import { type ShutterOptions, decodeShutter } from "./samples.ts"
import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { type Clip, timeAt } from "../film/footage-clip.ts"
import type * as Pixel from "../pixels.ts"
import * as Sources from "../pixels/sources.ts"
import * as VectorPath from "../path.ts"
import type * as Assets from "../assets/assets.ts"
import * as Scene from "../scene.ts"
import type * as Text from "../text.ts"
import type { Now, Provided } from "./shared.ts"
import type { ViewReads } from "./vocabulary.ts"

// The builders on `h`. As Effect UI's own, each method returns a copy of the builder, so the methods
// go in any order and a helper can return a builder for its caller to go on with. Every node takes
// its geometry and its style apart, where it goes and how it looks, as SVG splits geometry
// properties from presentation ones: `h.rect.geometry({ height: 3 }).style({ fill })`. A group
// takes how it places its children too: `h.group.row({ gap: 24 })`.

/**
 * The vocabulary's name, as Effect UI knows it: `video`.
 *
 * @category views
 */
export const name = "video"

/** Where text may go: inside a label or a span, and nowhere else. */
const textParents = ["text", "tspan"]

// Effect UI keeps a builder's tag until it becomes a node. A component,
// outlet or built element reveals what it draws only when rendered.
type DrawingTag =
  | "group"
  | "camera"
  | "layer"
  | "rect"
  | "ellipse"
  | "path"
  | "linked-path"
  | "text"
  | "image"
  | "video"
  | "instances"
  | "pixels"
  | "space"
  | "slot"
/** @internal A root in either vocabulary, including spans and masks. */
export type NonText<Msg, R> = Exclude<View.Content<Msg, R>, View.Text>
type Child<Msg, R, Tag extends string> = NonText<Msg, R> & { readonly "~Tag"?: Tag }
type InputList<C> = C | false | null | undefined | ReadonlyArray<C | false | null | undefined>

/**
 * A drawing or a child component. Put spans in a label and masks in a group, layer or camera.
 *
 * @category views
 */
export type Drawn<Msg, R = never> = Child<Msg, R, DrawingTag>

/**
 * A drawing, a hole (`false`, `null`, `undefined`), or an array of them.
 *
 * @category views
 */
export type DrawnInput<Msg, R = never> = InputList<Drawn<Msg, R>>

/**
 * The input of a method that sets part of a paint, from the Scene schema it's checked by. A key
 * that may be left out may also be `undefined`, which leaves it unset or unsets what an earlier call
 * set: `.style({ stroke: selected ? ring : undefined })`.
 */
type Input<S extends { readonly Encoded: unknown }> = Settable<S["Encoded"]>
type Settable<T> = { readonly [K in keyof T]: Record<never, never> extends Pick<T, K> ? T[K] | undefined : T[K] }

/**
 * A text style as a view gives it: the face is a font value, made with `Assets.font` or
 * `GoogleFonts` and loaded when used. The frame keeps its name, `family`.
 */
type WithFont<S> = Omit<S, "family"> & {
  /** Not set in a view: give `font`, a face, and the frame keeps its name here. */
  readonly family?: never
  /**
   * The face to set the text in: `.style({ font: Bold })`. Text without one is set in its label's,
   * or the film’s default font. A face is whole, weight and slant both: a bold stretch inside
   * italic text is a face of its own, `GoogleFonts.Inter({ weight: 700, style: "italic" })`.
   */
  readonly font?: Assets.FontFile | undefined
}

// A live tile belongs to the UI until its children have been mounted. Only its
// decoded drawing ever goes into the Scene. Carry the children's requirements.
const tileId = Symbol("corte/Pattern")
class Tile<Msg, R> {
  readonly [tileId] = tileId
  declare readonly requirements: R
  readonly content: DrawnInput<Msg, unknown>
  readonly size: Scene.Viewport
  readonly options: TileOptions
  constructor(size: Scene.Viewport, options: TileOptions, content: DrawnInput<Msg, unknown>) {
    this.size = size
    this.options = options
    this.content = content
  }
}

type TileOptions = Pick<Extract<Scene.Paint, { readonly _tag: "Pattern" }>, "transform" | "repeat">
type Painted<S, Msg, R> = {
  [K in keyof S]: K extends "fill" | "paint"
    ? S[K] | Tile<Msg, R>
    : K extends "stroke" | "box"
      ? Painted<S[K], Msg, R>
      : S[K]
}
type Styled<B, R> = [R] extends [never] ? B : View.WithRequirements<B, R>

interface PatternStart<Msg> {
  /** The repeating drawing's own frame, in pixels. */
  geometry(size: Scene.Viewport): PatternReady<Msg>
  /** How the repetition is turned (`transform`) and spaced (`repeat`, the tile's size by default). */
  style(options: TileOptions): PatternStart<Msg>
}
interface PatternReady<Msg> extends PatternStart<Msg> {
  style(options: TileOptions): PatternReady<Msg>
  /** Lay these drawings out in the tile and use it as a fill or stroke paint. */
  children<const C extends ReadonlyArray<DrawnInput<Msg, unknown>>>(
    ...children: C
  ): Tile<Msg, Exclude<View.Requirements<C[number]>, Component.Shared<"SizeProvider">>>
}
class PatternBuilder<Msg> extends View.ElementBuilder<Msg> {
  readonly size: Scene.Viewport | undefined
  readonly options: TileOptions
  constructor(size?: Scene.Viewport, options: TileOptions = {}) {
    super("pattern")
    this.size = size
    this.options = options
  }
  geometry(size: Scene.Viewport): PatternReady<Msg> {
    return new PatternBuilder<Msg>(size, this.options)
  }
  style(options: TileOptions): PatternReady<Msg> {
    return new PatternBuilder<Msg>(this.size, { ...this.options, ...options })
  }
  children<const C extends ReadonlyArray<DrawnInput<Msg, unknown>>>(...children: C) {
    if (this.size === undefined) throw new Error("Give the pattern a tile size with .geometry({ width, height })")
    return new Tile<Msg, Exclude<View.Requirements<C[number]>, Component.Shared<"SizeProvider">>>(
      this.size,
      this.options,
      withDrawings(new Group<Msg>("group").overlap({ fit: "expand" }), children),
    )
  }
}

const isTile = (value: unknown): value is Tile<unknown, unknown> => Predicate.hasProperty(value, tileId)
const tileEntries = (paint: unknown) => {
  const entries: Array<readonly [string, Tile<unknown, unknown>]> = []
  const collect = (style: unknown, prefix: string) => {
    if (Predicate.hasProperty(style, "fill") && isTile(style.fill)) entries.push([prefix + "fill", style.fill])
    if (
      Predicate.hasProperty(style, "stroke") &&
      Predicate.hasProperty(style.stroke, "paint") &&
      isTile(style.stroke.paint)
    ) {
      entries.push([prefix + "stroke", style.stroke.paint])
    }
  }
  collect(paint, "")
  if (Predicate.hasProperty(paint, "box")) collect(paint.box, "box.")
  return entries
}

// Defer mounting until the builder has its final key and style. An overwritten
// pattern must not mount its component, run a source or keep an asset alive.
const attachTiles = <Msg, R>(node: View.ElementBuilder<Msg, R>) => {
  const paint = node.elementProps["paint"]
  const entries = tileEntries(paint)
  if (entries.length === 0) return node
  const owner = Predicate.hasProperty(paint, "key") ? paint.key : node.elementKey
  const inputs = entries.map(([field, tile]) =>
    new InputNode("pattern-input")
      .prop("field", field)
      .prop("options", tile.options)
      .pipe((wrapper) =>
        View.withContent(wrapper, [
          inputNode(field, texture(tile.size, tile.content), JSON.stringify(["pattern", node.tag, owner, field])),
        ]),
      ),
  )
  return View.withContent(node, inputs)
}

/** The style with its font value turned into the name the frame keeps. */
const withFamily = ({ font, ...style }: { readonly font?: Assets.FontFile | undefined }) =>
  font === undefined ? { ...style, family: undefined } : { ...style, family: font.name }

/** The builder with `fields` set in its paint, over what earlier calls set; `undefined` unsets a field. */
// Any builder: its handlers and host node are invariant, so only any matches every kind.
// oxlint-disable-next-line typescript/no-explicit-any
function merge<B extends View.ElementBuilder<unknown, unknown, any, any>>(builder: B, fields: object): B
function merge(builder: View.ElementBuilder<unknown, unknown>, fields: object): unknown {
  const held = builder.elementProps["paint"]
  const paint: Record<string, unknown> = typeof held === "object" && held !== null ? { ...held } : {}
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(fields)
  for (const [key, value] of entries) {
    if (value === undefined) delete paint[key]
    else paint[key] = value
  }
  const next = builder.prop("paint", paint)
  if (
    builder.elementProps["corte/tiles"] !== undefined ||
    !("fill" in fields || "stroke" in fields || "box" in fields) ||
    tileEntries(paint).length === 0
  ) {
    return next
  }
  return next.prop("corte/tiles", true).forward(attachTiles)
}

/**
 * The builder with the file it draws kept by its value, beside the name the frame keeps: the film
 * it's drawn for checks that its assets hold that file under the name, where a name alone would
 * draw whichever file they hold.
 */
// Any builder: its handlers and host node are invariant, so only any matches every kind.
// oxlint-disable-next-line typescript/no-explicit-any
const bound = <B extends View.ElementBuilder<unknown, unknown, any, any>>(
  builder: B,
  file: Assets.ImageFile | Assets.VideoFile,
): B => builder.prop("corte/bindings", new Sources.Bindings([file]))

/**
 * Where a node goes and how big it is, in its group: pinned at a point (`at`) or aligned
 * (`align`), each with an `anchor`; its size in pixels, a percentage of its group's inside, or
 * `"fill"`; its least and most; its `grow` in a row or a column; its `span` in a grid; its `aspect`. A node is pinned at
 * a point or aligned, not both. An `at` from `Video.ref` puts the drawing outside its group's
 * flow, so `grow` and `span` apply to the children the group places. A box such as
 * `{ x, y, width, height }` goes in `at` and `width`/`height`.
 */
type GeometryInput = Settable<Omit<typeof Scene.Geometry.Encoded, "at" | "align">> &
  (
    | {
        /**
         * Pins it at a point of its group's inside, `{ x, y }` in pixels or `"%"`, or at a
         * `Video.ref` point, by its `anchor`, its top left by default. Pinned, it's out of its
         * group's flow: in a row, a column or a grid, a plain point has no say
         * (`layout_ignored`), and a reference places it after layout, taking no room. Keep it for
         * what moves on a path of its own or follows a point; a frame laid out by pixels breaks at
         * another aspect.
         */
        readonly at?: (typeof Scene.Geometry.Encoded)["at"]
        /**
         * Where its group places it, `"center"` or `{ x: "start", y: "end" }`, over the group's own
         * `align`: `h.label.geometry({ align: "center" })` centers a title in the frame. A node is
         * pinned `at` a point or aligned, not both.
         */
        readonly align?: undefined
      }
    | {
        /**
         * Where its group places it, `"center"` or `{ x: "start", y: "end" }`, over the group's own
         * `align`: `h.label.geometry({ align: "center" })` centers a title in the frame.
         */
        readonly align?: typeof Scene.Align.Encoded | undefined
        readonly at?: undefined
      }
  ) &
  (
    | { readonly grow?: undefined; readonly span?: undefined }
    | { readonly at?: typeof Scene.Position.Encoded | undefined }
  ) & {
    /** Not a field of geometry: a corner goes in `at`, `.geometry({ at: { x, y }, width, height })`. */
    readonly x?: AtCorner
    /** Not a field of geometry: a corner goes in `at`, `.geometry({ at: { x, y }, width, height })`. */
    readonly y?: AtCorner
  }

// What the type checker prints for a box given as `{ x, y }`: the message is the type.
type AtCorner = "a node's corner goes in at: .geometry({ at: { x, y }, width, height })"

/** The builder with its geometry set: `at` given unsets `align`, and `align` given unsets `at`. */
// oxlint-disable-next-line typescript/no-explicit-any
const place = <B extends View.ElementBuilder<unknown, unknown, any, any>>(builder: B, geometry: GeometryInput): B =>
  merge(builder, {
    ...geometry,
    ...(geometry.at !== undefined && !Object.hasOwn(geometry, "align") ? { align: undefined } : {}),
    ...(geometry.align !== undefined && !Object.hasOwn(geometry, "at") ? { at: undefined } : {}),
  })

/** What every node's style takes: how it fades, moves, turns, clips, blurs, casts, blends and stacks up. */
type EffectsInput = Input<typeof Scene.Effects>

/**
 * A tag that can't draw yet: it still needs what `Missing` names, each given with the method of that
 * name, or with a method `Joint` says gives the same input or several at once, such as a
 * video's `clip`, its `source` and its `time`. Until then it takes those, a key, a geometry and a
 * style, in any order, and isn't content, so a view that leaves one out doesn't compile. With all of them,
 * it's the builder, without the methods of what a joint method gave, `Closed`: a video drawn from
 * a clip can't be given another time or video after it.
 */
type Needs<
  B,
  Missing extends keyof B,
  Joint extends Joints<B> = Record<never, never>,
  Closed extends keyof B = never,
> = {
  /** Keeps its node when its siblings move, unique among them; `corte inspect` names the node by it. */
  key(key: string): Needs<B, Missing, Joint, Closed>
} & (B extends { style(style: infer Style): unknown }
  ? {
      /** How it's drawn, and how it fades, moves, turns and clips. Later calls add to earlier ones. */
      style(style: Style): Needs<B, Missing, Joint, Closed>
    }
  : unknown) &
  ("geometry" extends Missing
    ? unknown
    : B extends { geometry(geometry: infer Geometry): unknown }
      ? {
          /** Where it goes in its group, and how big it is. */
          geometry(geometry: Geometry): Needs<B, Missing, Joint, Closed>
        }
      : unknown) &
  (B extends { id(id: string): unknown }
    ? {
        /** Names its box for `Video.ref`, typically with an `h.id` from the view that places it. */
        id(id: string): Needs<B, Missing, Joint, Closed>
      }
    : unknown) & {
    readonly [K in Missing]: (...args: Arguments<B[K]>) => Given<B, Exclude<Missing, K>, Joint, Closed>
  } & {
    readonly [M in keyof Joint as Joint[M] extends Missing ? M : never]: M extends keyof B
      ? (...args: Arguments<B[M]>) => Given<B, Exclude<Missing, Joint[M]>, Joint, Closed | (Joint[M] & keyof B)>
      : never
  }

/** Other methods that supply a builder's required inputs, and which inputs each gives. */
type Joints<B> = { readonly [M in keyof B]?: keyof B }

type Arguments<Method> = Method extends (...args: infer Values) => unknown ? Values : never
type Given<
  B,
  Missing extends keyof B,
  Joint extends Joints<B> = Record<never, never>,
  Closed extends keyof B = never,
> = [Missing] extends [never] ? Done<B, Closed> : Needs<B, Missing, Joint, Closed>

/**
 * A builder with all it needs, less what a joint method gave: its methods return the builder as it's
 * called on, so they stay closed after `geometry` or `style`.
 */
type Done<B, Closed extends keyof B> = [Closed & keyof GivenByClip] extends [never]
  ? B
  : B & Pick<GivenByClip, Closed & keyof GivenByClip>

/** What `h.video.clip` gives, which can't be given again after it. */
interface GivenByClip {
  /** `clip` gave its video: draw another one with `h.video.source(Video).time(seconds)`, without `clip`. */
  readonly source: never
  /** `clip` gave its time, from the clip's mapping, which its sound follows too: change the clip, not the time. */
  readonly time: never
}

/** A builder that holds only drawings: text in it is rejected when the view compiles and when it runs. */
class Holder<Msg, R = never, Tag extends string = DrawingTag | "mask"> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Holder<Msg, R | this["~Add"], Tag>

  /** Adds drawings and child components after the ones it holds. Text goes in an `h.label`. */
  children<This, const C extends ReadonlyArray<InputList<Child<Msg, unknown, Tag>>>>(
    this: This,
    ...inputs: C
  ): View.WithRequirements<This, View.Requirements<C[number]>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    return withDrawings(this, inputs)
  }
}

// A view only needs the framing at this instant. The plan owns how to get there.
interface FramingSource {
  readonly sample: (now: Now) => Result.Result<Scene.Framing, { readonly message: string }>
}
// A target is untagged. A sampled Hold or Move puts its targets inside the sample.
type CameraFrame =
  | (Scene.FrameTarget & { readonly _tag?: never })
  | (Scene.Framing & Partial<Record<keyof Scene.FrameTarget, never>>)
type FramingInput = [target: CameraFrame] | [plan: FramingSource, now: Now]
type CameraStyle = Omit<EffectsInput, "clip">

class CameraBuilder<Msg, R = never> extends Holder<Msg, R> {
  declare readonly "~Tag"?: "camera"
  declare readonly "~With"?: CameraBuilder<Msg, R | this["~Add"]>

  id(id: string): this {
    return merge(this, { id })
  }
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }
  style(style: CameraStyle): this {
    return merge(this, style)
  }
  /**
   * Fit a target, draw a sampled framing, or sample a plan with the view’s clock.
   * A failed sample reports its message on the view. Call the plan's sample method
   * directly to handle its typed error before drawing.
   */
  frame(...input: FramingInput): this {
    if (input.length === 1) {
      const [target] = input
      const sampled = Predicate.hasProperty(target, "_tag") && (target._tag === "Hold" || target._tag === "Move")
      return this.prop("framing", sampled ? target : { _tag: "Hold", target })
    }
    const framing = input[0].sample(input[1])
    return this.prop("framing", Result.isFailure(framing) ? framing.failure.message : framing.success)
  }
}

const withDrawings = <Msg, B extends View.ElementBuilder<Msg, unknown>>(
  builder: B,
  inputs: ReadonlyArray<View.Input<Msg, unknown>>,
): B => {
  // A drawing-only outlet in Effect UI replaces text with an empty marker and queues a failure.
  // The zero-budget render can finish before that failure. Keep outlet content for the scene
  // converter to check in export and preview, and check direct children here as usual.
  const drawn = View.withContent(builder, inputs)
  if (drawn.content?.some((child) => child._tag === "Text")) {
    throw new Error(
      `<${builder.tag}> can't hold text in the ${name} vocabulary; text goes inside ${textParents.join(", ")}`,
    )
  }
  return drawn
}

/** What each layout takes, besides its direction. */
type LayoutInput<L extends { readonly direction: string }> = Settable<Omit<L, "direction">>
interface Layouts {
  readonly overlap: typeof Scene.Overlap.Encoded
  readonly row: typeof Scene.Row.Encoded
  readonly column: typeof Scene.Column.Encoded
  readonly grid: typeof Scene.Grid.Encoded
}

// A layout choice stays on the builder when Effect UI adds requirements from children or paint.
type LayoutMode = keyof Layouts | undefined
type CanChoose<D extends keyof Layouts> = { readonly "~Layout": D | undefined }
type LaidOut<B, Msg, R, D extends keyof Layouts> = B extends { readonly "~Tag"?: "layer" }
  ? Layer<Msg, R, D>
  : Group<Msg, R, D>
type GridInput = LayoutInput<Layouts["grid"]>

const isGap = Schema.is(Schema.toEncoded(Scene.Gap))

/** An axis given again replaces its spacing; a number sets both axes. */
const gapOver = (previous: unknown, next: unknown) => {
  if (!isGap(previous) || !isGap(next) || typeof next === "number") return next
  return { ...(typeof previous === "number" ? { x: previous, y: previous } : previous), ...next }
}

/** A second call refines the same layout. A different layout needs its own group. */
function laidOut(builder: View.ElementBuilder<unknown, unknown>, direction: keyof Layouts, options: object): unknown {
  if (builder.elementProps["layoutError"] !== undefined) return builder
  const paint = builder.elementProps["paint"]
  const held = Predicate.hasProperty(paint, "layout") ? paint.layout : undefined
  const previous = Predicate.hasProperty(held, "direction") ? held.direction : undefined
  if (typeof previous === "string" && previous !== direction) {
    return builder.prop(
      "layoutError",
      `This ${builder.tag} already uses .${previous}(). Choose .${previous}() or .${direction}(), or nest another group to use both.`,
    )
  }
  const layout: Record<string, unknown> = Predicate.isObject(held) ? { ...held } : {}
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(options)
  for (const [key, value] of entries) {
    if (value === undefined) delete layout[key]
    else layout[key] = key === "gap" ? gapOver(layout[key], value) : value
  }
  return merge(builder, { layout: { ...layout, direction } })
}

type GroupStyle = EffectsInput &
  Input<typeof Scene.ShapeStyle> & {
    /** Rounds its box's corners, in pixels, or `{ x, y }` for elliptical ones; a `clip: "box"` follows them. */
    readonly radius?: typeof Scene.Radius.Encoded | undefined
  }

/**
 * Nodes drawn together, placed as its layout says: over each other, the default, in a row, in a
 * column, or in a grid. Choose one layout per group. Repeat it to refine its options,
 * or nest groups to combine layouts. Its box can be painted behind them, as a card's.
 */
export class Group<Msg, R = never, D extends LayoutMode = undefined> extends Holder<Msg, R> {
  declare readonly "~Layout": D
  declare readonly "~Tag"?: "group" | "layer"
  declare readonly "~With"?: Group<Msg, R | this["~Add"], D>

  /** Warp the group's box, including its background and children. The layout stays at rest.
   * Fields sample the centered unit square, y up. A drawing ignores depth. */
  deform(sheet: Deform.Grid | Deform.Perspective): this
  deform(field: Deform.Call, resolution: typeof Deform.Resolution.Encoded): this
  deform(value: Deform.Grid | Deform.Perspective | Deform.Call, resolution?: typeof Deform.Resolution.Encoded): this {
    if (!(definition in value)) return merge(this.prop("deformationError", undefined), { deformation: value })
    const owner = value[definition]
    if (resolution === undefined) return this.prop("deformationError", "Supply the field's columns and rows")
    const grid = Deform.grid(resolution, value)
    return Result.isFailure(grid)
      ? this.prop("deformationError", owner.name + ": " + grid.failure.message)
      : merge(this.prop("deformationError", undefined), { deformation: grid.success })
  }

  /** Identifies its box for `Video.ref`, typically with an `h.id` from the view that places it. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /**
   * Its children over each other, the first at the back. A plain group already draws this way.
   * `align` places the children at the top left by default. `fit: "expand"` hands each placed child
   * the whole inside, which is how a parent makes a component fill; one with an `align` of its own
   * is placed there at its own size.
   */
  overlap(this: CanChoose<"overlap">, options?: LayoutInput<Layouts["overlap"]>): LaidOut<this, Msg, R, "overlap">
  overlap(options: LayoutInput<Layouts["overlap"]> = {}): unknown {
    return laidOut(this, "overlap", options)
  }

  /** Its children side by side. With `wrap`, `gap: { x, y }` sets space between children and lines. */
  row(this: CanChoose<"row">, options?: LayoutInput<Layouts["row"]>): LaidOut<this, Msg, R, "row">
  row(options: LayoutInput<Layouts["row"]> = {}): unknown {
    return laidOut(this, "row", options)
  }

  /** Its children one under another, `gap` apart, placed along by `justify` and across by `align`. */
  column(this: CanChoose<"column">, options?: LayoutInput<Layouts["column"]>): LaidOut<this, Msg, R, "column">
  column(options: LayoutInput<Layouts["column"]> = {}): unknown {
    return laidOut(this, "column", options)
  }

  /** Its children in cells, left to right and then down, honoring each child's geometry `span`.
   * Set `columns` on the first call. Later calls can adjust spacing alone. */
  grid(
    this: CanChoose<"grid">,
    options: [D] extends ["grid"] ? Partial<GridInput> : GridInput,
  ): LaidOut<this, Msg, R, "grid">
  grid(options: Partial<GridInput>): unknown {
    return laidOut(this, "grid", options)
  }

  /** Where it goes in its group, and how big it is. Without a size, it's as big as what it holds. */
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }

  /**
   * How its box is painted behind its children (`fill`, `stroke`, `radius`), and how it fades,
   * moves, turns, clips, blurs, casts a shadow and blends, children and all, as one. Later calls
   * add to earlier ones.
   */
  style<This, R2 = never>(this: This, style: Painted<GroupStyle, Msg, R2>): Styled<This, R2>
  style(style: Painted<GroupStyle, Msg, unknown>): unknown {
    return merge(this, style)
  }
}

/**
 * A group drawn to pixels of its own before it joins the frame:
 * `h.layer.style({ resolution: 1 / 3, sampling: "pixelated" })` draws its children with a third of
 * the frame's pixels across, as big squares. Its `translate` and `transform` move and scale its
 * pixels; those inside it move what is drawn on them.
 */
class Layer<Msg, R = never, D extends LayoutMode = undefined> extends Group<Msg, R, D> {
  declare readonly "~Tag"?: "layer"
  declare readonly "~With"?: Layer<Msg, R | this["~Add"], D>

  /**
   * Draw at `resolution`, a share of the frame's pixels, apply `filters` in order, then enlarge
   * with `sampling: "pixelated"` for hard squares. Set `antialias: false` to turn off the default
   * smoothing of 2D shapes and text inside the layer. Nested layers and 3D worlds each have their
   * own `antialias` setting.
   *
   * Use `linear: {}` for linear light or `linear: { exposure: -1, tone: "agx" }` to
   * halve the mixed light before one curve. Keep camera exposure on each Space view,
   * move its tone here and use normal or plus inside. Put filters and titles outside.
   */
  override style<This, R2 = never>(
    this: This,
    style: Painted<GroupStyle & LayerStyle<Msg, R2>, Msg, R2>,
  ): Styled<This, R2>
  override style(style: Painted<GroupStyle & LayerStyle<Msg, unknown>, Msg, unknown>): unknown {
    const { filters } = style
    if (filters === undefined) {
      const styled = merge(this, style)
      return "filters" in style ? styled.prop("corte/bindings", undefined).prop("corte/pictures", undefined) : styled
    }
    const calls = filters.flat().filter((value) => value !== false && value !== null && value !== undefined)
    const styled = merge(this, { ...style, filters: calls.map(({ filter, params }) => ({ filter, params })) }).prop(
      "corte/bindings",
      new Sources.Bindings(calls.map((call) => call[Sources.Owner])),
    )
    const pictures = calls.flatMap((call, pass) =>
      Object.entries(call[Sources.Pictures] ?? {}).map(([name, drawing]) => ({ name, pass, drawing })),
    )
    const next = styled.prop("corte/pictures", pictures.length === 0 ? undefined : new FilterPictures(pictures))
    if (pictures.length === 0 || this.elementProps["corte/filterInputs"]) return next
    return next.prop("corte/filterInputs", true).forward(attachPictures)
  }
}

/**
 * A filter as a layer's style takes it: one, or a hole (`false`, `null`, `undefined`), so a filter
 * that only some frames have is written in place: `worn && Filters.Holes.with({ ... })`.
 *
 * @category views
 */
export type FilterInput<Msg = never, R = never> =
  | Pixel.FilterCall<Readonly<Record<string, Texture<Msg, R | Component.Shared<"SizeProvider">>>>>
  | false
  | null
  | undefined

/**
 * How a layer's pixels are drawn, as its style takes it. Its `filters` are filters or lists of
 * them, such as a `Look`, run in order: `filters: [Look.chalk(), Look.sepia()]`.
 */
type LayerStyle<Msg, R> = Omit<Input<typeof Scene.Layer>, "filters" | "composite"> & {
  /**
   * Filters run in order on the previous result. Use a built-in such as
   * `Filters.Grain.with({ amount: 0.08 })`, a film's own `Pixels.filter` or a list such as
   * `Look.chalk()`. A conditional filter can go in place, `worn && Filters.Holes.with({ … })`.
   */
  readonly filters?: ReadonlyArray<FilterInput<Msg, R> | ReadonlyArray<FilterInput<Msg, R>>> | undefined
}

/** Shows its group's other children only where its own children draw, through their alpha. */
class Mask<Msg, R = never> extends Holder<Msg, R, DrawingTag> {
  declare readonly "~Tag"?: "mask"
  declare readonly "~With"?: Mask<Msg, R | this["~Add"]>
}

/** What draws in a box of its own: its geometry, and its style. */
class Leaf<Msg, R, Style extends object> extends View.ElementBuilder<Msg, R> {
  /** Identifies its box for `Video.ref`. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }
  /**
   * Where it goes in its group, and how big it is. Its coordinates, such as a path's, are its
   * own box's.
   */
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }

  /** How it's painted, and how it fades, moves and turns. Later calls add to earlier ones. */
  style<This, R2 = never>(this: This, style: Painted<Style, Msg, R2>): Styled<This, R2>
  style(style: Painted<Style, Msg, unknown>): unknown {
    return merge(this, style)
  }
}

type ShapeStyleInput = EffectsInput & Input<typeof Scene.ShapeStyle>
type LaidLabelStyle = Omit<ShapeStyleInput, "fillOpacity">

/** A rect: without a width or a height it fills its group that way, as a shape has no content to size it. */
class Rect<Msg, R = never> extends Leaf<
  Msg,
  R,
  ShapeStyleInput & {
    /** Rounds its corners, in pixels, or `{ x, y }` for elliptical ones. */
    readonly radius?: typeof Scene.Radius.Encoded | undefined
  }
> {
  declare readonly "~Tag"?: "rect"
  declare readonly "~With"?: Rect<Msg, R | this["~Add"]>
}

/** An ellipse filling its box, a circle in a square one. Without a size it fills its group, as a rect. */
class Ellipse<Msg, R = never> extends Leaf<Msg, R, ShapeStyleInput> {
  declare readonly "~Tag"?: "ellipse"
  declare readonly "~With"?: Ellipse<Msg, R | this["~Add"]>
}

/**
 * A path: its outline as SVG path data in its own box. Without a `viewBox` its box spans from
 * (0, 0) to its outline's far edges; with one, it's stretched to its box.
 */
type PathStyle = EffectsInput & Input<typeof Scene.PathStyle>
type PathPoint = VectorPath.LinkedCommands[0][1]

class Path<Msg, R = never> extends Leaf<Msg, R, PathStyle> {
  declare readonly "~Tag"?: "path"
  declare readonly "~With"?: Path<Msg, R | this["~Add"]>

  /** Its outline, as a measured path, filled region, or SVG path data, in its own box's coordinates. */
  source(path: VectorPath.Drawing | VectorPath.Region | string): this {
    return merge(this, { d: typeof path === "string" ? path : VectorPath.toSvg(path) })
  }

  /** Alias for supplying SVG path data to `source`. */
  d(path: string): this {
    return this.source(path)
  }

  /** The part of its coordinates its box shows, stretched to the box: `undefined` unsets it. */
  viewBox(viewBox: typeof Scene.ViewBox.Encoded | undefined): this {
    return merge(this, { viewBox })
  }
}

/** A path whose points are resolved in its group's coordinates, after layout. */
class LinkedPath<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~Tag"?: "linked-path"
  declare readonly "~With"?: LinkedPath<Msg, R | this["~Add"]>
  override readonly elementProps: Readonly<Record<string, unknown>>
  private readonly pathCommands: VectorPath.LinkedCommands

  constructor(commands: VectorPath.LinkedCommands, props: Readonly<Record<string, unknown>>) {
    super("linked-path")
    this.pathCommands = [...commands]
    this.elementProps = { ...props, pathCommands: this.pathCommands }
  }

  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /** Starts another contour at `to`. */
  moveTo(to: PathPoint): this {
    return this.append([VectorPath.moveTo(to)])
  }

  /** Draws a straight segment to `to`. */
  lineTo(to: PathPoint): this {
    return this.append([VectorPath.lineTo(to)])
  }

  /** Draws a quadratic Bézier curve with one control point. */
  quadraticTo(curve: Parameters<typeof VectorPath.quadraticTo>[0]): this {
    return this.append([VectorPath.quadraticTo(curve)])
  }

  /** Draws a cubic Bézier curve with one control point at each end. */
  cubicTo(curve: Parameters<typeof VectorPath.cubicTo>[0]): this {
    return this.append([VectorPath.cubicTo(curve)])
  }

  /** Draws an elliptical arc to the endpoint, in the parent group's coordinates. */
  ellipticalArcTo(arc: Parameters<typeof VectorPath.ellipticalArcTo>[0]): this {
    return this.append([VectorPath.ellipticalArcTo(arc)])
  }

  /** Closes the current contour and returns its current point to the start. */
  closePath(): this {
    return this.append([VectorPath.closePath()])
  }

  /** Continues this path with `Path.LinkedCommand` values. An empty list leaves it as it is. */
  append(commands: ReadonlyArray<VectorPath.LinkedCommand>): this {
    if (commands.length === 0) return this
    const pathCommands: VectorPath.LinkedCommands = [...this.pathCommands, ...commands]
    return Object.assign(this.prop("pathCommands", pathCommands), { pathCommands })
  }

  /** How the resulting path is painted, moved, turned and clipped. */
  style<This, R2 = never>(this: This, style: Painted<PathStyle, Msg, R2>): Styled<This, R2>
  style(style: Painted<PathStyle, Msg, unknown>): unknown {
    return merge(this, style)
  }
}

/** Either setter supplies the path data required before this builder can draw. */
interface PathWithoutSource<Msg, R = never> {
  key(key: string): PathWithoutSource<Msg, R>
  id(id: string): PathWithoutSource<Msg, R>
  geometry(geometry: GeometryInput): PathWithoutSource<Msg, R>
  style<R2 = never>(style: Painted<PathStyle, Msg, R2>): PathWithoutSource<Msg, R | R2>
  d(d: string): Path<Msg, R>
  source(path: VectorPath.Drawing | VectorPath.Region | string): Path<Msg, R>
}

/** The common options before choosing a fitted SVG path or a path drawn after layout. */
class PathStart<Msg> extends View.ElementBuilder<Msg> {
  override key(key: string): this {
    return merge(super.key(key), { key })
  }
  style<This, R2 = never>(this: This, style: Painted<PathStyle, Msg, R2>): Styled<This, R2>
  style(style: Painted<PathStyle, Msg, unknown>): unknown {
    return merge(this, style)
  }
  source(path: VectorPath.Drawing | VectorPath.Region | string): Path<Msg> {
    return this.fitted().source(path)
  }
  d(path: string): Path<Msg> {
    return this.source(path)
  }
  moveTo(to: PathPoint): LinkedPath<Msg> {
    return this.commands([VectorPath.moveTo(to)])
  }
  commands(commands: VectorPath.LinkedCommands): LinkedPath<Msg> {
    const path = View.withFields(new LinkedPath<Msg>(commands, this.elementProps), { elementKey: this.elementKey })
    return this.elementProps["corte/tiles"] === undefined ? path : path.forward((node) => attachTiles(node))
  }
  id(id: string): PathWithoutSource<Msg> {
    return this.fitted().id(id)
  }
  geometry(geometry: GeometryInput): PathWithoutSource<Msg> {
    return this.fitted().geometry(geometry)
  }
  private fitted(): Path<Msg> {
    const path = View.withFields(new Path<Msg>("path"), {
      elementProps: this.elementProps,
      elementKey: this.elementKey,
    })
    return this.elementProps["corte/tiles"] === undefined ? path : path.forward((node) => attachTiles(node))
  }
}

interface PathChoices<Msg, R = never> {
  /** Keeps its node when its siblings move, unique among them; `corte inspect` names the node by it. */
  key(key: string): PathChoices<Msg, R>
  /**
   * How it's painted: `fill`, `stroke` (`{ paint, width }`, a width that changes along it, a
   * `range` to draw it on), `fillRule`, and how it fades, moves and turns. Later calls add to
   * earlier ones.
   */
  style<R2 = never>(style: Painted<PathStyle, Msg, R2>): PathChoices<Msg, R | R2>
  /**
   * Draws a measured path, filled region, or SVG path data, laid out in a box. Strings are checked
   * when the view builds its scene. To validate and measure one at setup, decode `Path.Path` first.
   */
  source(path: VectorPath.Drawing | VectorPath.Region | string): Path<Msg, R>
  /** Alias for supplying SVG path data to `source`. */
  d(path: string): Path<Msg, R>
  /** Starts a path in the parent group's coordinates after layout, taking no space in its layout. */
  moveTo(to: PathPoint): LinkedPath<Msg, R>
  /** Draws a complete `Path.LinkedCommands` list, starting with a move, after layout. */
  commands(commands: VectorPath.LinkedCommands): LinkedPath<Msg, R>
  /** Identifies the box of a fitted SVG path. */
  id(id: string): PathWithoutSource<Msg, R>
  /** Places a fitted SVG path in a box. */
  geometry(geometry: GeometryInput): PathWithoutSource<Msg, R>
}

type Words<Msg> = string | View.Text | View.Outlet | View.Child<Msg, unknown>

class TextParent<Msg, R, C> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: TextParent<Msg, R | this["~Add"], C>

  /**
   * Its text, in reading order: in a label, strings and `h.span`s for stretches in a style of their
   * own; in a span, strings only, since spans don't nest. Two styles side by side are sibling spans.
   */
  children<This, const Inputs extends ReadonlyArray<InputList<C>>>(
    this: This,
    ...inputs: Inputs
  ): View.WithRequirements<This, View.Requirements<Inputs[number]>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    return View.withContent(this, inputs)
  }
}

/** Text, as its children: strings, and `h.span`s for stretches in a style of their own. */
class Label<Msg, R = never> extends TextParent<Msg, R, Words<Msg> | Child<Msg, unknown, "tspan">> {
  declare readonly "~Tag"?: "text"
  declare readonly "~With"?: Label<Msg, R | this["~Add"]>

  /** Identifies its box for `Video.ref`. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /**
   * Where it goes in its group, and how big it is: it wraps at its width, or its room's. With a
   * `path`, it runs along that curve, in its own box, and doesn't wrap.
   */
  geometry(
    geometry: GeometryInput & {
      /**
       * A curve to run along, `{ d, offset }`: SVG path data in its own box, and how far along it,
       * 0 to 1, its `textAlign` point sits. Along a curve it doesn't wrap.
       */
      readonly path?: typeof Scene.TextCurve.Encoded | undefined
    },
  ): this {
    return place(this, geometry)
  }

  /**
   * How the text looks: size, font, fill, outline, spacing, and where its lines sit in its box
   * (`textAlign`). `lineHeight`, `maxLines` and `minFontSize` lay out lines, so text along a curve
   * takes none of them. Later calls add to earlier ones.
   */
  style<This, R2 = never>(
    this: This,
    style: Painted<EffectsInput & WithFont<Input<typeof Scene.TextStyle>>, Msg, R2>,
  ): Styled<This, R2>
  style(style: Painted<EffectsInput & WithFont<Input<typeof Scene.TextStyle>>, Msg, unknown>): unknown {
    if (!("font" in style)) return merge(this, style)
    return merge(this, withFamily(style)).prop(
      "corte/bindings",
      new Sources.Bindings(style.font === undefined ? [] : [style.font]),
    )
  }

  /**
   * Sets text laid out with `Text.layout`: its text, its faces and sizes, its line style and the
   * width it wraps at, so the label draws each letter where the layout says and what a view draws
   * from the layout stays on its letters. Its children, if it's given any, split the layout's text
   * into spans that paint and move. After it, its style takes only how it's painted and moves, and
   * its geometry only where it goes.
   */
  layout(layout: Text.Layout): LaidLabel<Msg, R> {
    const { text, runs, style, wrap, width, clusters, fontSize } = layout
    // Set as the layout resolved it, so nothing where it's placed lays it out again: at the size a
    // `minFontSize` shrank it to, its runs and tracking with it, and no smaller for a shorter box;
    // its lines where it put them, at its start without a `textAlign`, whatever its group aligns;
    // and at the width it wraps at or, laid out without one, the width it took.
    const scale = style.fontSize > 0 ? fontSize / style.fontSize : 1
    // A line `maxLines` cut ends in a "…" the text doesn't have: an empty cluster where it was cut,
    // wherever the line's direction draws it.
    const cut = clusters.find((cluster) => cluster.text === "…" && cluster.start === cluster.end)?.start
    const { minFontSize: _shrunk, maxLines: _cut, ...kept } = style
    const laid = merge(this.prop("corte/bindings", new Sources.Bindings(layout.faces ?? [])), {
      ...textLayoutUnset,
      ...kept,
      fontSize,
      ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * scale }),
      textAlign: style.textAlign ?? "start",
      width: wrap ?? width,
      minWidth: undefined,
      maxWidth: undefined,
      laid: {
        text,
        ...(runs === undefined
          ? {}
          : {
              runs: runs.map((run) =>
                run.fontSize === undefined || scale === 1 ? run : { ...run, fontSize: run.fontSize * scale },
              ),
            }),
        // The letters the shaper drew as one glyph, which a span can't cut.
        joined: clusters.flatMap(({ start, end }) => (end - start > 1 ? [[start, end] as const] : [])),
        // Where `maxLines` cut it, its "…" there: the label draws the text up to it and the "…",
        // however its spans split it, and cuts nothing again.
        ...(cut === undefined ? {} : { cut }),
      },
    })
    // The same builder, its methods narrowed to what doesn't move a letter: builders copy
    // themselves by their prototype, as Effect UI's `withFields` does.
    // oxlint-disable-next-line typescript/no-unsafe-return
    return Object.assign(Object.create(LaidLabel.prototype), laid)
  }
}

/** Every field of a label's style that moves a letter, unset: a layout says each one it sets. */
const textLayoutUnset = {
  fontSize: undefined,
  family: undefined,
  letterSpacing: undefined,
  lineHeight: undefined,
  textAlign: undefined,
  maxLines: undefined,
  minFontSize: undefined,
}

/**
 * A label drawn from a `Text.layout`: it takes how it's painted and how it moves, and where it
 * goes, but not what would move its letters off the layout.
 */
class LaidLabel<Msg, R = never> extends Label<Msg, R> {
  declare readonly "~With"?: LaidLabel<Msg, R | this["~Add"]>

  /** Where it goes in its group. Its width is its layout's. */
  override geometry(
    geometry: GeometryInput & {
      readonly width?: undefined
      readonly minWidth?: undefined
      readonly maxWidth?: undefined
      readonly path?: undefined
    },
  ): this {
    return place(this, geometry)
  }

  /** How it's painted, its fill and its outline, and how it moves, fades and blurs as a whole. */
  override style<This, R2 = never>(this: This, style: Painted<LaidLabelStyle, Msg, R2>): Styled<This, R2>
  override style(style: Painted<LaidLabelStyle, Msg, unknown>): unknown {
    return merge(this, style)
  }
}

/** A stretch inside a label in a style of its own: `h.label.geometry(at).children("a ", h.span.style({ fill }).children("b"))`. */
class Span<Msg, R = never> extends TextParent<Msg, R, Words<Msg>> {
  declare readonly "~Tag"?: "tspan"
  declare readonly "~With"?: Span<Msg, R | this["~Add"]>

  /**
   * Names its box for `Video.ref`, where layout put it and as it moves: underline or circle a word.
   * A stretch with an id never wraps.
   */
  id(id: string): this {
    return merge(this, { id })
  }

  /** What sets the stretch apart; the rest it takes from its label. Later calls add to earlier ones. */
  style<This, R2 = never>(this: This, style: Painted<WithFont<Input<typeof Scene.RunStyle>>, Msg, R2>): Styled<This, R2>
  style(style: Painted<WithFont<Input<typeof Scene.RunStyle>>, Msg, unknown>): unknown {
    if (!("font" in style)) return merge(this, style)
    return merge(this, withFamily(style)).prop(
      "corte/bindings",
      new Sources.Bindings(style.font === undefined ? [] : [style.font]),
    )
  }
}

/** A picture loaded from the file the view selects. */
class Image<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~Tag"?: "image"
  declare readonly "~With"?: Image<Msg, R | this["~Add"]>

  /** Identifies its box for `Video.ref`. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /**
   * Draws an `Assets.image`, loaded on first use. Another file or a different list of SVG fonts
   * under the same image name fails with `Assets.UndeclaredAssetError`.
   */
  source(file: Assets.ImageFile): this {
    return bound(merge(this, { asset: file.name, points: file.points }), file)
  }

  /** Where it goes and how big it is: without a size, its natural size, scaled down into its room. */
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }

  /** How it fills its box (`fit`), how its pixels scale (`sampling`), and how it fades and moves. */
  style(style: EffectsInput & Input<typeof Scene.PictureStyle>): this {
    return merge(this, style)
  }
}

/** A frame of the video the view selects. */
class VideoClip<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~Tag"?: "video"
  declare readonly "~With"?: VideoClip<Msg, R | this["~Add"]>

  /** Identifies its box for `Video.ref`. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /**
   * Draws an `Assets.video`, probed on first use. If the film already uses another file
   * under the same name, the frame fails
   * with `Assets.UndeclaredAssetError`, which names this view and both files.
   */
  source(file: Assets.VideoFile): this {
    return bound(merge(this, { asset: file.name, playback: undefined }), file)
  }

  /**
   * Seconds into the video: `frame / fps` plays it from the start. Past its end, the last frame holds.
   * A Lottie shows that very time, between two of its own frames as often as not.
   */
  time(seconds: number): this {
    return merge(this, { time: seconds })
  }

  /**
   * A clip `Footage.play` placed, on the frame `now` is at, `h.reads.time`: its video and the
   * video's time then, from the one mapping its sound follows too, so a view does no trim or speed
   * math. It gives both `source` and `time`. Before its start, its first frame; past its end, its
   * last, held, as over a transition. A recording holds the original picture on screen just
   * before `clip.to`. A loop wraps to `clip.from` at that cut. A Lottie evaluates its keyframes
   * at the requested time and holds on the last film-frame boundary before the cut.
   *
   * A clip of a nest draws the nest's frame at that time, clipped to its canvas and fitted into
   * the box as `.style({ fit, opacity })` say; it's drawn as shapes, so `sampling` doesn't apply.
   */
  clip(clip: Clip, now: Now): this & GivenByClip
  clip(clip: Clip, now: Now): this {
    // The clip gives the video, by the name `Footage.play` found it under: a file an earlier
    // `source` asked for is no longer what's drawn, so it's no longer what's checked.
    return merge(this, { asset: clip.video, time: timeAt(clip, now), playback: clip.playback })
      .prop("corte/clip", { clip, now })
      .prop("corte/bindings", undefined)
  }

  /** Where it goes and how big it is: without a size, its natural size, scaled down into its room. */
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }

  /** How it fills its box (`fit`), how its pixels scale (`sampling`), and how it fades and moves. */
  style(style: EffectsInput & Input<typeof Scene.PictureStyle>): this {
    return merge(this, style)
  }
}

// A fixed-size texture is a source input or a surface's picture. A name belongs to the source call.
const fixedSize = Symbol.for("corte/Video/texture")
/**
 * A drawing with a size of its own, made by `Video.texture`: an input of a pixel source, or
 * what a spatial material paints a surface with.
 *
 * @category views
 */
export interface SizedTexture<C> {
  readonly [fixedSize]: Scene.Viewport
  readonly content: C
}

/**
 * Lays a drawing out at a size of its own, in pixels. The drawing reads this size through
 * `Video.Size`. Give it to a spatial material to paint a surface with it, or to a pixel source
 * as an input. A source input passed without it follows the source's box and resolution.
 *
 * ```ts
 * import { Space, Video } from "corte-video"
 *
 * export const screen = (h: Video.H) =>
 *   Video.texture({ width: 640, height: 360 }, h.label.children("Live"))
 *
 * // A sign that draws its own face.
 * export const sign = Space.tags.plane
 *   .geometry({ width: 3.2, height: 1.8 })
 *   .material({ texture: Video.texture({ width: 640, height: 360 }, Video.tags.label.children("OPEN")), unlit: true })
 * ```
 *
 * @also precomp, render to texture, ui on a screen, screen texture
 * @category views
 */
export const texture = <const C extends DrawnInput<unknown, unknown>>(
  size: Scene.Viewport,
  content: C,
): SizedTexture<C> => ({ [fixedSize]: size, content })

/**
 * One named input of a pixel source, either a drawing or a drawing with its own size.
 *
 * @category views
 */
export type Texture<Msg = never, R = Provided> = DrawnInput<Msg, R> | SizedTexture<DrawnInput<Msg, R>>

type InputKeys<X> = X extends unknown ? keyof X : never
type ContentOf<T> = T extends SizedTexture<infer C> ? C : T
type TextureRequirements<X> = X extends unknown
  ? Exclude<View.Requirements<ContentOf<X[keyof X]>>, Component.Shared<"SizeProvider">>
  : never
type InputsOf<K extends string, X> = X & { [N in InputKeys<X>]?: N extends K ? unknown : never }

// Keep source generic. Needs maps single-argument setters and would erase the input names.
interface PixelsStart<Msg> extends Pick<PixelsBuilder<Msg>, "source"> {
  /** Keeps its node when its siblings move; two of one source with the same inputs in a view need one each. */
  key(key: string): this
  /** Names its box for `Video.ref`. */
  id(id: string): this
  /** Where its box goes and how big it is: without a size, it fills its group. */
  geometry(geometry: GeometryInput): this
  /** How finely it draws (`resolution`, 0.5 for half the pixels), how its pixels scale (`sampling`), and how they fade and move. */
  style(style: EffectsInput & Input<typeof Scene.PixelsStyle>): this
}

interface BatchStyle {
  /** Keeps its node, and the batch of copies, when its siblings move. */
  key(key: string): this
  /** Names its box for `Video.ref`. */
  id(id: string): this
  /** Where the copies' box goes and how big it is: without a size, it fills its group. */
  geometry(geometry: GeometryInput): this
  /** How the copies fade, move and turn as one. */
  style(style: EffectsInput & Input<typeof Scene.InstancesStyle>): this
}
type Batch<Msg, R = never, K extends string | undefined = undefined, Placed extends boolean = false> = BatchStyle & {
  /** Place one copy of the selected drawing per row, in order. */
  placements<const A extends ReadonlyArray<Scene.Placement<Exclude<K, undefined>>>>(
    rows: Copies.Rows<Scene.Placement<Exclude<K, undefined>>, A>,
  ): Batch<Msg, R, K, true>
} & Copies.Stage<
    K,
    Placed,
    {
      /** The drawing each copy is: one drawing, or several, drawn together at every placement. */
      children<const C extends readonly [DrawnInput<Msg, unknown>, ...Array<DrawnInput<Msg, unknown>>]>(
        ...children: C
      ): Batch<Msg, R | View.Requirements<C[number]>, never, Placed>
    },
    {
      /** Give each alternative a name. Select one with variant on each row. */
      variants<const X extends Readonly<Record<string, DrawnInput<Msg, unknown>>>>(
        templates: Copies.Choices<X>,
      ): Batch<Msg, R | View.Requirements<X[keyof X]>, keyof X & string, false>
    },
    Instances<Msg, R>
  >

class Textured<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Textured<Msg, R | this["~Add"]>

  /** Identifies its box for `Video.ref`. */
  id(id: string): this {
    return merge(this, { id })
  }

  /**
   * Keeps its node when its siblings move, unique among them. The frame keeps it too, so a layout
   * error and `corte inspect` name the node by it: `Card › group[1] "row" › rect[0]`.
   */
  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /** Where its box goes and how big it is: without a size, it fills its group, as a shape. */
  geometry(geometry: GeometryInput): this {
    return place(this, geometry)
  }
}

class Instances<Msg, R = never> extends Textured<Msg, R> {
  declare readonly "~Tag"?: "instances"
  declare readonly "~With"?: Instances<Msg, R | this["~Add"]>
  override key(key: string) {
    return super.key(key).prop("batchKey", key)
  }
  style(style: EffectsInput & Input<typeof Scene.InstancesStyle>): this {
    return merge(this, style)
  }
}

class Pixels<Msg, R = never> extends Textured<Msg, R> {
  declare readonly "~Tag"?: "pixels" | "space"
  declare readonly "~With"?: Pixels<Msg, R | this["~Add"]>

  /** How finely the source draws (`resolution`), how its pixels scale (`sampling`), and how they fade and move. */
  style(style: EffectsInput & Input<typeof Scene.PixelsStyle>): this {
    return merge(this, style)
  }
}

class PixelsBuilder<Msg> extends Pixels<Msg> {
  /**
   * Draws the source with a drawing for each named input. Give repeated instances
   * of a source with the same inputs in one view distinct keys with `.key(...)`.
   */
  source<
    K extends string,
    Y extends Readonly<Record<string, Texture<Msg, unknown>>>,
    const X extends { readonly [N in keyof X]: Texture<Msg, unknown> } = Record<never, never>,
  >(
    call: Pixel.SourceCall<K, Y>,
    ...args: [K] extends [never]
      ? []
      : string extends K
        ? [inputs?: InputsOf<NoInfer<K>, X>]
        : [inputs: InputsOf<NoInfer<K>, X> & Record<NoInfer<K>, unknown>]
  ): Pixels<Msg, TextureRequirements<X> | TextureRequirements<Y>>
  source<K extends string>(
    call: Pixel.SourceCall<K, Readonly<Record<string, Texture<Msg, unknown>>>>,
    inputs: Readonly<Record<string, Texture<Msg, unknown>>> = {},
  ) {
    const node = merge(this, call).prop("corte/bindings", new Sources.Bindings([call[Sources.Owner]]))
    return withInputs(node, call.source, call[Sources.Pictures] ?? inputs)
  }
}

interface SpaceTag<Msg> {
  /** A spatial world. Its materials hold the video drawings its surfaces are painted with. */
  <R, Clock extends boolean>(world: Spatial.Picture<R, Clock>): SpaceDrawing<Msg, R, Clock>
}

// Keep the clock through both fluent layout helpers and Effect UI's forward.
type SpaceDrawing<Msg, R, Clock extends boolean> = SpaceLayer<Msg, R, Clock> &
  ([Clock] extends [never] ? unknown : [Clock] extends [true] ? Pick<SpacePicture<Msg, R>, "shutter"> : unknown)
interface SpaceLayer<Msg, R, Clock extends boolean> extends Pixels<Msg, R> {
  readonly "~With"?: SpaceDrawing<Msg, R | this["~Add"], Clock>
}
class SpacePicture<Msg, R = never> extends Pixels<Msg, R> {
  declare readonly "~Tag"?: "space"
  declare readonly "~With"?: SpacePicture<Msg, R | this["~Add"]>
  /**
   * Sample the world at the film's exposure times before tone mapping. What its surfaces show is
   * sampled with it: a view that reads the clock inside a drawing, one a slot holds included, is
   * drawn at each sample's moment, and a drawing that holds still is drawn once. A value its
   * caller computed from the frame's time before making the drawing stays the frame's.
   */
  shutter(options: typeof ShutterOptions.Encoded): SpacePicture<Msg, R | Component.Shared<"TimeProvider">> {
    return this.prop("exposure", decodeShutter(options))
  }
}
// Each call binds one world. The returned builder holds the video layout and
// exposure, including properties chained after the call.
class SpaceBuilder<Msg> extends SpacePicture<Msg> {
  children<R>(world: Spatial.Picture<R, boolean>) {
    const binding = world[Spatial.owner]
    const node = merge(this, { source: binding.source.name }).prop("corte/bindings", binding)
    return node.forward((finished) => {
      const paint = finished.elementProps["paint"]
      const key = Predicate.hasProperty(paint, "key") && typeof paint.key === "string" ? paint.key : ""
      const exposure = finished.elementProps["exposure"]
      const root = binding.root(
        world[Spatial.content],
        key,
        exposure === undefined ? undefined : decodeShutter(exposure),
      )
      return View.withContent(finished, [root])
    })
  }
}

class FilterPictures {
  readonly values: ReadonlyArray<{
    readonly name: string
    readonly pass: number
    readonly drawing: Texture<unknown, unknown>
  }>
  constructor(values: FilterPictures["values"]) {
    this.values = values
  }
}

const isFilterPictures = Schema.is(Schema.instanceOf(FilterPictures))

// Resolve the last style and key only, just as for pattern paint.
const attachPictures = <M, R>(node: View.ElementBuilder<M, R>) => {
  const pictures = node.elementProps["corte/pictures"]
  if (!isFilterPictures(pictures)) return node
  const paint = node.elementProps["paint"]
  const owner = Predicate.hasProperty(paint, "key") ? paint.key : node.elementKey
  return View.withContent(
    node,
    pictures.values.map(({ name, pass, drawing }) =>
      View.withContent(new InputNode("filter-input").prop("pass", pass), [
        inputNode(name, drawing, JSON.stringify(["filter", owner, pass, name])),
      ]),
    ),
  )
}

const withInputs = <Msg, B extends View.ElementBuilder<Msg, unknown>>(
  node: B,
  source: string,
  inputs: Readonly<Record<string, Texture<Msg, unknown>>>,
) => {
  const entries = Object.entries(inputs)
  if (entries.length === 0) return node
  // A helper can add .key after binding the inputs. Effect UI forwards the key to the
  // wrapper, leaving the finished builder's own key in its paint.
  return node.forward((finished) => {
    const paint = finished.elementProps["paint"]
    const owner = typeof paint === "object" && paint !== null && "key" in paint ? paint.key : undefined
    const textures = entries.map(([name, input]) =>
      inputNode(name, input, JSON.stringify([node.tag, source, owner, name])),
    )
    return View.withContent(finished, textures)
  })
}

// The texture element is private to the UI adapter. Its children see the local size.
class InputNode<Msg> extends View.ElementBuilder<Msg> {}

export const inputNode = <Msg>(name: string, input: Texture<Msg, unknown>, key: string) => {
  const [size, content] =
    typeof input === "object" && input !== null && fixedSize in input
      ? ([input[fixedSize], input.content] as const)
      : ([undefined, input] as const)
  const held = isContent(content)
    ? content
    : withDrawings(new Group<Msg>("group").overlap({ fit: "expand" }), [content])
  return InputScope.view(null, { name, key, size, held })
}

// A single drawing keeps its own path. Lists need a group to hold them.
export const isContent = (input: unknown): input is NonText<unknown, unknown> =>
  View.isElementBuilder(input) ||
  (typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    (input._tag === "Element" || input._tag === "Child" || input._tag === "Outlet"))

interface Tags<Msg> {
  /** A clipped viewport. Frame one target, or move between targets with a plan and the current clock. */
  readonly camera: Needs<CameraBuilder<Msg>, "frame">
  /**
   * Drawings together: over each other by default, the first at the back, or laid out with
   * `.row(...)`, `.column(...)` or `.grid({ columns })`. Its style paints its box behind them
   * (`fill`, `stroke`, `radius`), and moves, fades and clips them all as one.
   *
   * Called with children, `h.group(a, b)`, it's `h.group.children(a, b)`. Without a size it's as big
   * as what it holds, so an empty group is 0 × 0, and its `fill` paints the box it has: give it a
   * size, or put an `h.rect` in it, for a background. One layout per group: nest groups to combine
   * them. A shot's root group has the picture's size.
   *
   * ```ts
   * import { Video } from "corte-video"
   *
   * // A card: a column of two labels, 48 pixels in from its rounded box.
   * export const Card = Video.view({
   *   name: "Card",
   *   view: (h) =>
   *     h.group
   *       .geometry({ align: "center", width: 720 })
   *       .column({ padding: 48, gap: 16 })
   *       .style({ fill: "#1D1A2E", radius: 24 })
   *       .children(
   *         h.label.style({ fontSize: 64, fill: "#FFFAED" }).children("Brief"),
   *         h.label.style({ fontSize: 32, fill: "#BDB6D9" }).children("Three shots, one voice."),
   *       ),
   * })
   * ```
   */
  readonly group: View.Shorthand<Group<Msg>>
  /**
   * A group drawn to pixels of its own first, then through its `filters` in order, then into the
   * frame: `.style({ resolution, sampling: "pixelated", antialias, filters })`.
   *
   * Filters are `Filters.Grain.with(...)` and corte's others, a `Pixels.filter` of the film's own,
   * `Own.with(params)`, or a `Look` that chains several, `filters: Look.chalk()`. For pixel art,
   * draw the whole picture, background included, into a layer at the art's resolution with
   * `antialias: false` and `sampling: "pixelated"`, and keep sharp titles outside it.
   *
   * ```ts
   * import { Filters, Video } from "corte-video"
   *
   * // A sunset in three colors, each square four frame pixels wide.
   * const palette = ["#0E0E10", "#872434", "#FFDB94"]
   * export const Sunset = Video.view({
   *   name: "Sunset",
   *   view: (h) =>
   *     h.layer
   *       .geometry({ width: "fill", height: "fill" })
   *       .style({
   *         fill: "#872434",
   *         resolution: 1 / 4,
   *         antialias: false,
   *         sampling: "pixelated",
   *         filters: [Filters.Dither.with({ palette, pattern: "none" })],
   *       })
   *       .children(h.ellipse.geometry({ width: 180, height: 180 }).style({ fill: "#FFDB94" })),
   * })
   * ```
   *
   * @also effects stack, offscreen buffer
   */
  readonly layer: View.Shorthand<Layer<Msg>>
  /**
   * Inside a group, shows the group's other children only where the mask's own children draw,
   * through their alpha: `h.group(picture, h.mask(h.path.source(region)))`. An empty region in it
   * hides the picture; a mask with no children at all still shows it.
   *
   * @also track matte, clipping mask, alpha matte
   */
  readonly mask: View.Shorthand<Mask<Msg>>
  /**
   * A rectangle, sized by `.geometry({ width, height })`, painted by `.style({ fill, stroke, radius })`.
   * Without a width or a height it fills its group that way, so `h.rect.style({ fill })` is a
   * background for a group that has a size. Without a `fill` it's clear inside; with only a
   * `stroke`, an outline.
   */
  readonly rect: Rect<Msg>
  /**
   * An ellipse filling its box, a circle in a square one; sized and painted as `h.rect` is.
   *
   * @also oval
   */
  readonly ellipse: Ellipse<Msg>
  /**
   * A vector path, started one of two ways. `.source(path)` draws SVG path data, a measured
   * `Path.Path` or a filled `Path.Region` in a box of its own, from (0, 0) to its far edges, placed
   * by its geometry as any drawing. `.moveTo(point)` or `.commands(list)` draws in the parent
   * group's coordinates after layout, taking no room in it, and its points may be `Video.ref`
   * points, so a line joins two drawings and follows them: `h.path.moveTo(a.point({ x: "end" })).lineTo(b.point({ x: "start" }))`.
   * `.append(steps.map(Path.lineTo))` adds generated steps. `corte inspect --json` gives where it
   * landed, in `path.d` and `path.transform`.
   *
   * @also shape layer, bezier shape
   */
  readonly path: PathChoices<Msg>
  /**
   * Text, in lines: `h.label.children("Hello ", h.span.style({ fill: "gold" }).children("world"))`.
   * Text goes nowhere else. Without a style it's 16 pixels and black, as in CSS, so give it a
   * `fontSize` and a `fill`.
   *
   * It wraps at its width or its room's (`textAlign`, `lineHeight`, `\n`); `minFontSize` shrinks it
   * to fit and `maxLines` cuts with "…", which `corte check` reports. Pinned `at` a point it sits there
   * by its top left; `anchor: { y: "baseline" }` puts its baseline on the point. Along a curve:
   * `.geometry({ path: { d, offset } })`. Drawn from a `Text.layout`: `.layout(laid)`.
   *
   * @also text layer
   */
  readonly label: Label<Msg>
  /**
   * A stretch inside a label in a style of its own: a color, a face, a size, a badge
   * (`box: { fill, padding, radius }`), or a motion of its own. It moves from where the label's
   * layout put it, so kerning and line breaks stay; one that wraps moves as one box.
   *
   * For kinetic type, split the text into spans by letter with `Intl.Segmenter` (never
   * `[...text]`, which splits accents and emoji), by word with `{ granularity: "word" }`, or, in a
   * font with ligatures, by `Text.layout`'s clusters, and give each its own `translate`,
   * `transform`, `blur` and `opacity`. `.id("word")` names its box for `Video.ref`.
   *
   * @also rich text, inline styling
   */
  readonly span: Span<Msg>
  /**
   * A picture from an `Assets.image`: `h.image.source(Logo)`, loaded on first use, fitted into its
   * box by `.style({ fit, sampling })`. Without a size it's its natural size, scaled down into its
   * room. An SVG file is an image too, drawn as vectors.
   */
  readonly image: Needs<Image<Msg>, "source">
  /**
   * A frame of a video, silent. `h.video.clip(clip, h.reads.time)` draws a clip `Footage.play`
   * placed, in step with its sound; `h.video.source(Demo).time(seconds)` draws an `Assets.video` at
   * a time the view works out itself. It needs both, or a clip. A Lottie is drawn as vectors, at
   * that very time, so `sampling` doesn't apply.
   */
  readonly video: Needs<
    VideoClip<Msg>,
    "source" | "time",
    {
      /**
       * A clip `Footage.play` placed, on the frame `h.reads.time` is at: its video and its time,
       * from the one mapping its sound follows, so the view does no trim or speed math. Before
       * its start, its first frame; past its end, its last, held.
       */
      readonly clip: "source" | "time"
    }
  >
  /**
   * One drawing repeated at many places, drawn once for all of them: `.placements(rows)` gives a
   * `Scene.Placement` a copy, `.children(drawing)` what each copy is. With
   * `.variants({ a, b })` instead, each row picks one by `variant: "a"`. Size each drawing by its
   * content, its geometry or `Video.sized`.
   *
   * @also repeater, sprite batch
   */
  readonly instances: Batch<Msg>
  /**
   * What a `Pixels.source` draws, by code or by a shader: `h.pixels.source(Source.with(params))`.
   * For a shader, supply pictures alongside parameters in `.with`. For a JavaScript source,
   * pass drawings as a second argument to `.source`. Without a size its box fills its group.
   * `.style({ resolution: 0.5 })` draws it at half the pixels,
   * cheaper while you iterate.
   */
  readonly pixels: PixelsStart<Msg>
  /**
   * A 3D world, drawn in the frame: `h.space(World(h, {}))` with a `Space.view` that draws
   * `h.world`. Placed and sized as any drawing; without a size it fills its group.
   * `.shutter({ samples, open })` gives it motion blur.
   */
  readonly space: SpaceTag<Msg>
  /**
   * A repeating drawing to paint a fill or a stroke with:
   * `fill: h.pattern.geometry({ width: 24, height: 24 }).children(dot)`. `.geometry` is its tile;
   * `.style({ transform, repeat })` turns and spaces the repetition.
   *
   * @also tiled fill
   */
  readonly pattern: PatternStart<Msg>
}

/**
 * The vocabulary's elements, for Effect UI: what `h` builds in a video view.
 *
 * @category views
 */
export interface Elements extends View.Elements {
  readonly Tags: Tags<this["Msg"]>
  readonly Host: never
}

const vocabulary: View.Vocabulary<Elements> & { readonly tags: Tags<never> } = {
  name,
  tags: {
    camera: new CameraBuilder<never>("camera").geometry({ width: "fill", height: "fill" }),
    group: View.shorthand(new Group<never>("group")),
    layer: View.shorthand(new Layer<never>("layer")),
    mask: View.shorthand(new Mask<never>("mask")),
    rect: new Rect<never>("rect"),
    ellipse: new Ellipse<never>("ellipse"),
    path: new PathStart<never>("path"),
    label: new Label<never>("text"),
    span: new Span<never>("tspan"),
    image: new Image<never>("image"),
    video: new VideoClip<never>("video"),
    instances: Repetition.builder<DrawnInput<never, unknown>, Instances<never>>(
      new Instances<never>("instances").forward(Repetition.finish),
      (child) => child,
    ),
    pixels: new PixelsBuilder<never>("pixels"),
    space: View.shorthand(new SpaceBuilder<never>("space")),
    pattern: new PatternBuilder<never>(),
  } satisfies Tags<never>,
  textParents,
}

/**
 * The drawing builders on `h`, available outside a view. Styling a drawing leaves
 * the original unchanged, so views can reuse it independently. Use the view's
 * `h` for props, shared reads, slots and instance IDs.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * const dot = Video.tags.ellipse.geometry({ width: 12, height: 12 })
 *
 * export const Lights = Video.view({
 *   name: "Lights",
 *   view: (h) => h.group.row({ gap: 4 }).children(
 *     dot.style({ fill: "#E74C3C" }),
 *     dot.style({ fill: "#27AE60" }),
 *   ),
 * })
 * ```
 *
 * @category views
 */
export const tags: Tags<never> = vocabulary.tags

/**
 * Defines a video component with a Model and messages, such as one that replays recorded edits.
 *
 * @category views
 */
export const component = Component.withElements(vocabulary)

// A width and a height in pixels, whole or not: a room's can be a fraction of one, or 0.
export const SizeSchema = Schema.Struct({
  width: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  height: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
})

/**
 * The size of what a view draws in, in pixels: `reads: { size: Video.Size }`, then `h.reads.size`.
 * At a shot's root it's the picture's, the film's or a nest's; under a `Video.room`, a
 * `Video.sized` or a texture, the nearest one's, and a room's can be a fraction of a pixel, or 0.
 * Groups lay a view out at any size without it; read it for what layout doesn't decide, such as a
 * type size that follows the space it has. A view under a room that needs the picture's size too
 * gets it as a prop from the shot's root, which reads it here.
 *
 * ```ts
 * import { Video } from "corte-video"
 *
 * // A title in the bottom middle, a tenth of the frame's height up, set to the frame's size.
 * export const Lower = Video.view({
 *   name: "Lower",
 *   reads: { size: Video.Size },
 *   view: (h) => {
 *     const { width, height } = h.reads.size
 *     return h.group
 *       .overlap({ padding: { bottom: height / 10 }, align: { x: "center", y: "end" } })
 *       .children(
 *         h.label
 *           .geometry({ maxWidth: width * 0.8 })
 *           .style({ fontSize: Math.min(width, height) / 12 })
 *           .children("corte"),
 *       )
 *   },
 * })
 * ```
 *
 * @category shared state
 */
export const Size = Component.sharedKey({ name: "SizeProvider", schema: SizeSchema })
export type Size = typeof SizeSchema.Type

/** Shares the frame's size with everything below it, or a texture's, a `Video.sized`'s or a room's. */
export const SizeProvider = component({
  name: "SizeProvider",
  props: Schema.Struct({ size: SizeSchema }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Size, schema: SizeSchema, value: ({ props }) => props.size },
}).make({ init: () => ({}), update: {} })

const PointSchema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
/**
 * A point in pixels, as `Video.measure` reads it.
 *
 * @category layout
 */
export type Point = typeof PointSchema.Type
/** What layout found for a frame's `Video.room`s and `Video.measure`s, by the id each one's box goes by. */
const RoomSchema = Schema.Struct({ ...SizeSchema.fields, points: Schema.Record(Schema.String, PointSchema) })
export type Room = typeof RoomSchema.Type
export const RoomsSchema = Schema.Record(Schema.String, RoomSchema)
export type Rooms = typeof RoomsSchema.Type
const Rooms = Component.sharedKey({ name: "RoomsProvider", schema: RoomsSchema })

/** The ids a `Video.room`'s box goes by: the renderer finds its room in the laid frame by it. */
export const roomPrefix = "corte/room:"

/** Shares the rooms a frame's layout found with everything below it. VideoUI puts it at every root. */
export const RoomsProvider = component({
  name: "RoomsProvider",
  props: Schema.Struct({ rooms: RoomsSchema }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Rooms, schema: RoomsSchema, value: ({ props }) => props.rooms },
}).make({ init: () => ({}), update: {} })

const RoomPart = component({
  name: "Room",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { rooms: { owner: Rooms, optional: true } },
}).make({
  init: () => ({}),
  update: {},
  parts: (p) => {
    const id = `${roomPrefix}${p.id("room")}`
    return { id, room: p.reads.rooms?.[id] }
  },
})

/** @internal Shared layout pass for Video.room and source inputs that fill their box. */
export const measured = <Msg, R>(
  h: View.HelperBase<Msg, unknown>,
  key: string,
  draw: (room: Size) => NonText<Msg, R>,
): View.Child<Msg, Exclude<R, Component.Shared<"SizeProvider">>> => {
  return RoomPart(h, {
    key,
    props: {},
    // The box keeps taking all it's offered once its room is known, so every layout says what the
    // room is now, and a layout that can't give it any still says so. What it draws sits in a box of
    // the room's size inside, which what it draws can't grow.
    view: ({ id, room }) => {
      const box = new Group<Msg>("group").id(id).geometry({ width: "fill", height: "fill" })
      if (room === undefined) return box
      const size = { width: room.width, height: room.height }
      return box.children(
        new Group<Msg>("group")
          .geometry(size)
          .overlap({ fit: "expand" })
          .children(SizeProvider(h, { props: { size }, view: () => draw(size) })),
      )
    },
  })
}

// Every point a measure asked for, once layout found them all.
const hasAll = <K extends string>(
  found: Readonly<Record<string, Point>>,
  asked: { readonly [Name in K]: unknown },
): found is { readonly [Name in K]: Point } => Object.keys(asked).every((name) => Object.hasOwn(found, name))

/** @internal Video.measure: the points layout found, once it found every one. */
export const measuredPoints = <Msg, K extends string, R>(
  h: View.HelperBase<Msg, unknown>,
  key: string,
  points: { readonly [Name in K]: Scene.DrawingPoint },
  draw: (points: { readonly [Name in K]: Point }) => Drawn<Msg, R>,
): View.Child<Msg, R> =>
  RoomPart(h, {
    key,
    props: {},
    // Its group covers its parent's inside without taking any of it, so what it draws is placed in
    // its parent's axes, where the points are read.
    view: ({ id, room }) => {
      const box = merge(new Group<Msg>("group").id(id).geometry({ width: "fill", height: "fill" }), {
        measures: points,
        key,
      })
      if (room === undefined || !hasAll(room.points, points)) return box
      const drawn: Drawn<Msg, R> = draw(room.points)
      return box.children(drawn)
    },
  })

// Materialize the provider with Effect UI's own helper, even when the pixels
// builder comes from a stateful component or a view part. Only the provider is
// mounted. The input's drawing already belongs to the caller.
const InputScope = component({
  name: "InputScope",
  model: Schema.Null,
  message: Schema.Never,
  props: Schema.Struct({
    name: Schema.String,
    key: Schema.String,
    size: Schema.UndefinedOr(SizeSchema),
    held: Schema.declare(isContent),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { name, key, size, held } = h.props
    const paint =
      size === undefined ? { name, width: "fill", height: "fill" } : { name, width: size.width, height: size.height }
    const provider =
      size === undefined
        ? measured<unknown, unknown>(h, key, () => held)
        : SizeProvider<unknown, unknown>(h, { key, props: { size }, view: () => held })
    // What it draws, by identity: a surface painted with the same drawing shares its texture.
    return View.withContent(merge(new InputNode<never>("texture"), paint).prop(heldProp, held), [provider])
  },
})

/** The prop a texture element keeps the drawing it was given under. */
export const heldProp = "corte/held"

export const isSized = (value: unknown): value is SizedTexture<DrawnInput<never, unknown>> =>
  typeof value === "object" && value !== null && fixedSize in value

// The prop a view's root element carries its name in, to name the view in an error about what it drew.
export { viewProp } from "./stateless.ts"
// The prop a transition's root element carries its name in, for error attribution without listing it as a view.
export const transitionProp = "corte/transition"

/** Internal placeholder for a pre-rendered shot picture placed inside a `Transition.make` view. */
class Slot extends View.ElementBuilder<never, never> {
  declare readonly "~Tag"?: "slot"
  declare readonly "~With"?: Slot
}

/** @internal The `outgoing` and `incoming` slot elements passed to a `Transition.make` view. */
export const transitionSlots = () => ({
  outgoing: new Slot("slot").prop("slot", "outgoing"),
  incoming: new Slot("slot").prop("slot", "incoming"),
})

/**
 * @internal Builds a transition's inner Effect UI component: `Transition.make`'s overloads
 * check what it reads and its props' type, as `Video.view` checks a view's.
 */
export const transitionView = <Props, const SR extends ViewReads = Record<never, never>>(options: {
  readonly name: string
  readonly props: Schema.Codec<Props, unknown>
  readonly reads?: SR | undefined
  readonly view: (
    h: H & Component.SharedHelpers<SR>,
    frame: { readonly outgoing: Drawn<never>; readonly incoming: Drawn<never>; readonly progress: number },
    props: Props,
  ) => Drawn<never, unknown>
}): Component.Component<
  string,
  { readonly progress: number; readonly props: Props },
  null,
  never,
  never,
  Provided | Component.Shared<"CutProvider">,
  Elements
> => {
  const { name, props: propsSchema, reads, view: draw } = options
  const internalProps = Schema.Struct({ progress: Schema.Finite, props: propsSchema })
  const definition = {
    name,
    props: internalProps,
    ...(reads === undefined ? {} : { reads }),
    model: Schema.Null,
    message: Schema.Never,
  }
  // As `Video.view`: `component` can't re-infer `reads` from a generic, and `Transition.make`'s
  // overloads already checked that the view reads only `Provided | CutProvider`.
  // oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return
  return (component as any)(definition).make({
    init: () => null,
    update: {},
    view: (
      h: H & Component.SharedHelpers<SR> & { readonly props: { readonly progress: number; readonly props: Props } },
    ) => {
      const slots = transitionSlots()
      const drawn = draw(
        h,
        { outgoing: slots.outgoing, incoming: slots.incoming, progress: h.props.progress },
        h.props.props,
      )
      return View.isElementBuilder(drawn) ? drawn.prop(transitionProp, name) : drawn
    },
  })
}

/**
 * The view helper `h`, for helpers that build parts of a view outside it:
 * `const Card = (h: Video.H, title: string) => h.group(…)`, named in CapitalCase and returning
 * the builder, as Effect UI's view functions do.
 *
 * @category views
 */
export type H<Msg = never> = View.WithTags<Msg, unknown, Elements>
