import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { type Clip, timeAt } from "../internal/footage-clip.ts"
import * as VectorPath from "../path.ts"
import type * as Assets from "../render/assets.ts"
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

/**
 * What a group, a layer, a mask, a pixels element or a texture holds: anything that draws,
 * and child components. Text goes inside a label, so a bare string doesn't compile here.
 *
 * @category views
 */
export type Drawn<Msg, R = never> =
  | View.Element<Msg, R>
  | View.Child<Msg, R>
  | View.Outlet
  // A builder's handlers and host node are invariant, so only any matches every kind, as in View.Content.
  // oxlint-disable-next-line typescript/no-explicit-any
  | View.ElementBuilder<Msg, R, any, any>

/**
 * A child of what holds only drawings: one, a hole (`false`, `null`, `undefined`), or an array of
 * them.
 *
 * @category views
 */
export type DrawnInput<Msg, R = never> =
  | Drawn<Msg, R>
  | false
  | null
  | undefined
  | ReadonlyArray<Drawn<Msg, R> | false | null | undefined>

/**
 * The input of a method that sets part of a paint, from the Scene schema it's checked by. A key
 * that may be left out may also be `undefined`, which leaves it unset or unsets what an earlier call
 * set: `.style({ stroke: selected ? ring : undefined })`.
 */
type Input<S extends { readonly Encoded: unknown }> = Settable<S["Encoded"]>
type Settable<T> = { readonly [K in keyof T]: Record<never, never> extends Pick<T, K> ? T[K] | undefined : T[K] }

/**
 * A text style as a view gives it: the face is a font value, made with `Assets.font` or
 * `GoogleFonts` and declared in `assets.fonts`, where the frame keeps its name, `family`.
 */
type WithFont<S> = Omit<S, "family"> & {
  /**
   * The face to set the text in: `.style({ font: Bold })`. Text without one is set in its label's,
   * or the first of `assets.fonts`. A face is whole, weight and slant both: a bold stretch inside
   * italic text is a face of its own, `GoogleFonts.Inter({ weight: 700, style: "italic" })`.
   */
  readonly font?: Assets.FontFile | undefined
}

/** The style with its font value turned into the name the frame keeps. */
const withFamily = ({ font, ...style }: { readonly font?: Assets.FontFile | undefined }) =>
  font === undefined ? { ...style, family: undefined } : { ...style, family: font.name }

/** The builder with `fields` set in its paint, over what earlier calls set; `undefined` unsets a field. */
// Any builder: its handlers and host node are invariant, so only any matches every kind.
// oxlint-disable-next-line typescript/no-explicit-any
const merge = <B extends View.ElementBuilder<unknown, unknown, any, any>>(builder: B, fields: object): B => {
  const held = builder.elementProps["paint"]
  const paint: Record<string, unknown> = typeof held === "object" && held !== null ? { ...held } : {}
  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(fields)
  for (const [key, value] of entries) {
    if (value === undefined) delete paint[key]
    else paint[key] = value
  }
  return builder.prop("paint", paint)
}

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
    | { readonly at?: (typeof Scene.Geometry.Encoded)["at"]; readonly align?: undefined }
    | { readonly align?: typeof Scene.Align.Encoded | undefined; readonly at?: undefined }
  ) &
  (
    | { readonly grow?: undefined; readonly span?: undefined }
    | { readonly at?: typeof Scene.Position.Encoded | undefined }
  ) & { readonly x?: AtCorner; readonly y?: AtCorner }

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
> = { key(key: string): Needs<B, Missing, Joint, Closed> } & (B extends { style(style: infer Style): unknown }
  ? { style(style: Style): Needs<B, Missing, Joint, Closed> }
  : unknown) &
  ("geometry" extends Missing
    ? unknown
    : B extends { geometry(geometry: infer Geometry): unknown }
      ? { geometry(geometry: Geometry): Needs<B, Missing, Joint, Closed> }
      : unknown) &
  (B extends { id(id: string): unknown } ? { id(id: string): Needs<B, Missing, Joint, Closed> } : unknown) & {
    readonly [K in Missing]: (value: Argument<B[K]>) => Given<B, Exclude<Missing, K>, Joint, Closed>
  } & {
    readonly [M in keyof Joint as Joint[M] extends Missing ? M : never]: M extends keyof B
      ? (...args: Arguments<B[M]>) => Given<B, Exclude<Missing, Joint[M]>, Joint, Closed | (Joint[M] & keyof B)>
      : never
  }

/** Other methods that supply a builder's required inputs, and which inputs each gives. */
type Joints<B> = { readonly [M in keyof B]?: keyof B }

type Argument<Method> = Method extends (value: infer Value) => unknown ? Value : never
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
class Holder<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Holder<Msg, R | this["~Add"]>

  /** Adds drawings and child components after the ones it holds. Text goes in an `h.label`. */
  children<This, const C extends ReadonlyArray<DrawnInput<Msg, unknown>>>(
    this: This,
    ...inputs: C
  ): View.WithRequirements<This, View.Requirements<C[number]>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    return withDrawings(this, inputs)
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

/** Each layout's Schema, which says what a switch to it keeps. */
const layouts = { overlap: Scene.Overlap, row: Scene.Row, column: Scene.Column, grid: Scene.Grid }

const isGap = Schema.is(Schema.toEncoded(Scene.Gap))

/** An axis given again replaces its spacing; a number sets both axes. */
const gapOver = (previous: unknown, next: unknown) => {
  if (!isGap(previous) || !isGap(next) || typeof next === "number") return next
  return { ...(typeof previous === "number" ? { x: previous, y: previous } : previous), ...next }
}

/**
 * The builder laid out as `direction` says, over what earlier calls set: the same layout merges,
 * another switches and keeps what it takes too, so a row flipped to a column keeps its `gap`, and
 * drops what it doesn't take, a row's `align: "baseline"` in a column.
 */
// oxlint-disable-next-line typescript/no-explicit-any
const laidOut = <B extends View.ElementBuilder<unknown, unknown, any, any>>(
  builder: B,
  direction: keyof Layouts,
  options: object,
): B => {
  const paint = builder.elementProps["paint"]
  const held: unknown = typeof paint === "object" && paint !== null && "layout" in paint ? paint.layout : undefined
  const before: ReadonlyArray<readonly [string, unknown]> =
    typeof held === "object" && held !== null ? Object.entries(held) : []
  const given: ReadonlyArray<readonly [string, unknown]> = Object.entries(options)
  const fields: Readonly<Record<string, Schema.Top>> = layouts[direction].fields
  // What earlier calls set is as given, not yet decoded: a negative padding a spring overshoots
  // to is still one, which decoding clamps.
  const takes = (key: string, value: unknown) => {
    const field = key === "direction" ? undefined : fields[key]
    return field !== undefined && Schema.is(Schema.toEncoded(field))(value)
  }
  const isGiven = (key: string) => given.some(([name]) => name === key)
  const previousGap = before.find(([key]) => key === "gap")?.[1]
  // What the new layout takes too, unless given again, then what's given, but for what it unsets.
  const layout = Object.fromEntries([
    ["direction", direction],
    ...before.filter(([key, value]) => value !== undefined && takes(key, value) && !isGiven(key)),
    ...given.flatMap<readonly [string, unknown]>(([key, value]) =>
      value === undefined ? [] : [[key, key === "gap" ? gapOver(previousGap, value) : value]],
    ),
  ])
  return merge(builder, { layout })
}

type GroupStyle = EffectsInput &
  Input<typeof Scene.ShapeStyle> & { readonly radius?: typeof Scene.Radius.Encoded | undefined }

/**
 * Nodes drawn together, placed as its layout says: over each other, the default, in a row, in a
 * column, or in a grid. Its box can be painted behind them, as a card's.
 */
export class Group<Msg, R = never> extends Holder<Msg, R> {
  declare readonly "~With"?: Group<Msg, R | this["~Add"]>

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
   * Its children over each other, the first at the back, each placed by `align`, top-left by
   * default: the layout a group has until another is set. `fit: "expand"` hands each placed child
   * the whole inside, which is how a parent makes a component fill; one with an `align` of its own
   * is placed there at its own size.
   */
  overlap(options: LayoutInput<Layouts["overlap"]> = {}): this {
    return laidOut(this, "overlap", options)
  }

  /** Its children side by side. With `wrap`, `gap: { x, y }` sets space between children and lines. */
  row(options: LayoutInput<Layouts["row"]> = {}): this {
    return laidOut(this, "row", options)
  }

  /** Its children one under another, `gap` apart, placed along by `justify` and across by `align`. */
  column(options: LayoutInput<Layouts["column"]> = {}): this {
    return laidOut(this, "column", options)
  }

  /** Its children in cells, left to right and then down, honoring each child's geometry `span`. */
  grid(options: LayoutInput<Layouts["grid"]>): this {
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
  style(style: GroupStyle): this {
    return merge(this, style)
  }
}

/**
 * A group drawn to pixels of its own before it joins the frame:
 * `h.layer.style({ resolution: 1 / 3, sampling: "pixelated" })` draws its children with a third of
 * the frame's pixels across, as big squares. Its `translate` and `transform` move and scale its
 * pixels; those inside it move what is drawn on them.
 */
class Layer<Msg, R = never> extends Group<Msg, R> {
  declare readonly "~With"?: Layer<Msg, R | this["~Add"]>

  /**
   * A group's style, and how its pixels are drawn: `resolution`, a share of the frame's pixels;
   * `sampling`, `"pixelated"` for hard-edged squares; `filters`, what happens to them once drawn, in
   * order.
   */
  override style(style: GroupStyle & LayerStyle): this {
    const { filters } = style
    return merge(this, filters === undefined ? style : { ...style, filters: filters.flat().filter(Predicate.isObject) })
  }
}

/**
 * A filter as a layer's style takes it: one, or a hole (`false`, `null`, `undefined`), so a filter
 * that only some frames have is written in place: `worn && Scene.Filter.Holes({ ... })`.
 *
 * @category views
 */
export type FilterInput = typeof Scene.Filter.Encoded | false | null | undefined

/**
 * How a layer's pixels are drawn, as its style takes it. Its `filters` are filters or lists of
 * them, such as a `Look`, run in order: `filters: [Look.chalk(), Look.sepia()]`.
 */
type LayerStyle = Omit<Input<typeof Scene.Layer>, "filters" | "composite"> & {
  readonly filters?: ReadonlyArray<FilterInput | ReadonlyArray<FilterInput>> | undefined
}

/** Shows its group's other children only where its own children draw, through their alpha. */
class Mask<Msg, R = never> extends Holder<Msg, R> {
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
  style(style: Style): this {
    return merge(this, style)
  }
}

type ShapeStyleInput = EffectsInput & Input<typeof Scene.ShapeStyle>

/** A rect: without a width or a height it fills its group that way, as a shape has no content to size it. */
class Rect<Msg, R = never> extends Leaf<
  Msg,
  R,
  ShapeStyleInput & { readonly radius?: typeof Scene.Radius.Encoded | undefined }
> {
  declare readonly "~With"?: Rect<Msg, R | this["~Add"]>
}

/** An ellipse filling its box, a circle in a square one. Without a size it fills its group, as a rect. */
class Ellipse<Msg, R = never> extends Leaf<Msg, R, ShapeStyleInput> {
  declare readonly "~With"?: Ellipse<Msg, R | this["~Add"]>
}

/**
 * A path: its outline as SVG path data in its own box. Without a `viewBox` its box spans from
 * (0, 0) to its outline's far edges; with one, it's stretched to its box.
 */
type PathStyle = EffectsInput & Input<typeof Scene.PathStyle>
type PathPoint = Scene.PathCommands[0][1]

class Path<Msg, R = never> extends Leaf<Msg, R, PathStyle> {
  declare readonly "~With"?: Path<Msg, R | this["~Add"]>

  /** Its outline, as a measured path, filled region, or SVG path data, in its own box's coordinates. */
  source(path: VectorPath.Path | VectorPath.Region | string): this {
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
  declare readonly "~With"?: LinkedPath<Msg, R | this["~Add"]>
  override readonly elementProps: Readonly<Record<string, unknown>>
  private readonly pathCommands: Scene.PathCommands

  constructor(commands: Scene.PathCommands, props: Readonly<Record<string, unknown>>) {
    super("linked-path")
    this.pathCommands = [...commands]
    this.elementProps = { ...props, pathCommands: this.pathCommands }
  }

  override key(key: string): this {
    return merge(super.key(key), { key })
  }

  /** Starts another contour at `to`. */
  moveTo(to: PathPoint): this {
    return this.append([Scene.PathCommand.MoveTo(to)])
  }

  /** Draws a straight segment to `to`. */
  lineTo(to: PathPoint): this {
    return this.append([Scene.PathCommand.LineTo(to)])
  }

  /** Draws a quadratic Bézier curve with one control point. */
  quadraticTo(curve: Parameters<typeof Scene.PathCommand.QuadraticTo>[0]): this {
    return this.append([Scene.PathCommand.QuadraticTo(curve)])
  }

  /** Draws a cubic Bézier curve with one control point at each end. */
  cubicTo(curve: Parameters<typeof Scene.PathCommand.CubicTo>[0]): this {
    return this.append([Scene.PathCommand.CubicTo(curve)])
  }

  /** Draws an elliptical arc to the endpoint, in the parent group's coordinates. */
  ellipticalArcTo(arc: Parameters<typeof Scene.PathCommand.EllipticalArcTo>[0]): this {
    return this.append([Scene.PathCommand.EllipticalArcTo(arc)])
  }

  /** Closes the current contour and returns its current point to the start. */
  closePath(): this {
    return this.append([Scene.PathCommand.ClosePath()])
  }

  /** Continues this path with `Scene.PathCommand` values. An empty list leaves it as it is. */
  append(commands: ReadonlyArray<Scene.PathCommand>): this {
    if (commands.length === 0) return this
    const pathCommands: Scene.PathCommands = [...this.pathCommands, ...commands]
    return Object.assign(this.prop("pathCommands", pathCommands), { pathCommands })
  }

  /** How the resulting path is painted, moved, turned and clipped. */
  style(style: PathStyle): this {
    return merge(this, style)
  }
}

/** Either setter supplies the path data required before this builder can draw. */
type PathWithoutSource<Msg> = Needs<Path<Msg>, "d", { readonly source: "d" }>

/** The common options before choosing a fitted SVG path or a path drawn after layout. */
class PathStart<Msg> extends View.ElementBuilder<Msg> implements PathChoices<Msg> {
  override key(key: string): this {
    return merge(super.key(key), { key })
  }
  style(style: PathStyle): this {
    return merge(this, style)
  }
  source(path: VectorPath.Path | VectorPath.Region | string): Path<Msg> {
    return this.fitted().source(path)
  }
  d(path: string): Path<Msg> {
    return this.source(path)
  }
  moveTo(to: PathPoint): LinkedPath<Msg> {
    return this.commands([Scene.PathCommand.MoveTo(to)])
  }
  commands(commands: Scene.PathCommands): LinkedPath<Msg> {
    return View.withFields(new LinkedPath<Msg>(commands, this.elementProps), { elementKey: this.elementKey })
  }
  id(id: string): PathWithoutSource<Msg> {
    return this.fitted().id(id)
  }
  geometry(geometry: GeometryInput): PathWithoutSource<Msg> {
    return this.fitted().geometry(geometry)
  }
  private fitted(): Path<Msg> {
    return View.withFields(new Path<Msg>("path"), { elementProps: this.elementProps, elementKey: this.elementKey })
  }
}

interface PathChoices<Msg> {
  key(key: string): PathChoices<Msg>
  style(style: PathStyle): PathChoices<Msg>
  /**
   * Draws a measured path, filled region, or SVG path data, laid out in a box. Strings are checked
   * when the view builds its scene. To validate and measure one at setup, decode `Path.Path` first.
   */
  source(path: VectorPath.Path | VectorPath.Region | string): Path<Msg>
  /** Alias for supplying SVG path data to `source`. */
  d(path: string): Path<Msg>
  /** Starts a path in the parent group's coordinates after layout, taking no space in its layout. */
  moveTo(to: PathPoint): LinkedPath<Msg>
  /** Draws a complete `Scene.PathCommands` list, starting with a move, after layout. */
  commands(commands: Scene.PathCommands): LinkedPath<Msg>
  /** Identifies the box of a fitted SVG path. */
  id(id: string): PathWithoutSource<Msg>
  /** Places a fitted SVG path in a box. */
  geometry(geometry: GeometryInput): PathWithoutSource<Msg>
}

/** Text, as its children: strings, and `h.span`s for stretches in a style of their own. */
class Label<Msg, R = never> extends View.ContainerBuilder<Msg, R> {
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
  geometry(geometry: GeometryInput & { readonly path?: typeof Scene.TextCurve.Encoded | undefined }): this {
    return place(this, geometry)
  }

  /**
   * How the text looks: size, font, fill, outline, spacing, and where its lines sit in its box
   * (`textAlign`). `lineHeight`, `maxLines` and `minFontSize` lay out lines, so text along a curve
   * takes none of them. Later calls add to earlier ones.
   */
  style(style: EffectsInput & WithFont<Input<typeof Scene.TextStyle>>): this {
    return merge(this, "font" in style ? withFamily(style) : style)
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
    const laid = merge(this, {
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
  override style(
    style: EffectsInput & {
      readonly fill?: typeof Scene.Fill.Encoded | undefined
      readonly stroke?: typeof Scene.Stroke.Encoded | undefined
    },
  ): this {
    return merge(this, style)
  }
}

/** A stretch inside a label in a style of its own: `h.label.geometry(at).children("a ", h.span.style({ fill }).children("b"))`. */
class Span<Msg, R = never> extends View.ContainerBuilder<Msg, R> {
  declare readonly "~With"?: Span<Msg, R | this["~Add"]>

  /**
   * Names its box for `Video.ref`, where layout put it and as it moves: underline or circle a word.
   * A stretch with an id never wraps.
   */
  id(id: string): this {
    return merge(this, { id })
  }

  /** What sets the stretch apart; the rest it takes from its label. Later calls add to earlier ones. */
  style(style: WithFont<Input<typeof Scene.RunStyle>>): this {
    return merge(this, "font" in style ? withFamily(style) : style)
  }
}

/** A picture the film declares in its assets. */
class Image<Msg, R = never> extends View.ElementBuilder<Msg, R> {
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

  /** The picture: an image file made with `Assets.image`, declared in the film's `assets.images`. */
  source(file: Assets.ImageFile): this {
    return merge(this, { asset: file.name })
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

/** A frame of a video the film declares in its assets. */
class VideoClip<Msg, R = never> extends View.ElementBuilder<Msg, R> {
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

  /** The video: a file made with `Assets.video`, declared in the film's `assets.videos`. */
  source(file: Assets.VideoFile): this {
    return merge(this, { asset: file.name })
  }

  /** Seconds into the video: `frame / fps` plays it from the start. Past its end, the last frame holds. */
  time(seconds: number): this {
    return merge(this, { time: seconds })
  }

  /**
   * A clip `Footage.play` placed, on the frame `now` is at, `h.reads.time`: its video and the
   * video's time then, from the one mapping its sound follows too, so a view does no trim or speed
   * math. It gives both `source` and `time`. Before its start, its first frame; past its end, its
   * last, held, as over a transition.
   *
   * A clip of a nest draws the nest's frame at that time, clipped to its canvas and fitted into
   * the box as `.style({ fit, opacity })` say; it's drawn as shapes, so `sampling` doesn't apply.
   */
  clip(clip: Clip, now: Now): this {
    return merge(this, { asset: clip.video, time: timeAt(clip, now) })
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

/** A texture, a view or slot that supplies one, or a hole in a list of textures. @category views */
export type TextureInput<Msg = never, R = Provided> =
  | Texture<Msg, R>
  | View.Child<Msg, R>
  | View.Outlet
  | View.Element<Msg, R>
  | false
  | null
  | undefined
type Textures<Msg> = TextureInput<Msg, unknown> | ReadonlyArray<TextureInput<Msg, unknown>>

class Textured<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Textured<Msg, R | this["~Add"]>

  /** Textures to draw once each. A view or slot can supply a texture too. */
  children<This, const C extends ReadonlyArray<Textures<Msg>>>(
    this: This,
    ...inputs: C
  ): View.WithRequirements<This, View.Requirements<C[number]>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    return withDrawings(this, inputs)
  }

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

/** Many copies of one or more textures. Its box clips the copies and fills its group by default. */
class Instances<Msg, R = never> extends Textured<Msg, R> {
  declare readonly "~With"?: Instances<Msg, R | this["~Add"]>

  /** Each copy's center in this box, in drawing order. Give a texture name when drawing several. */
  placements(placements: ReadonlyArray<Scene.Placement>): this {
    return merge(this, { placements })
  }

  /** Sampling and blendCopies apply to individual copies. Other effects apply to the batch. */
  style(style: EffectsInput & Input<typeof Scene.InstancesStyle>): this {
    return merge(this, style)
  }
}

// The first texture completes the batch. A slot or a view may supply it, so check names and
// nonemptiness again in the scene. Like Needs, keep the other setters available in any order.
interface Batch<Msg> {
  key(key: string): this
  id(id: string): this
  geometry(geometry: GeometryInput): this
  style(style: EffectsInput & Input<typeof Scene.InstancesStyle>): this
  placements(placements: ReadonlyArray<Scene.Placement>): this
  children<const C extends readonly [Textures<Msg>, ...Array<Textures<Msg>>]>(
    ...inputs: C
  ): View.WithRequirements<Instances<Msg>, View.Requirements<C[number]>>
}

/** Pixels drawn by a declared source, filling its box: `h.pixels.source(Rings.with({ phase }))`. */
class Pixels<Msg, R = never> extends Textured<Msg, R> {
  declare readonly "~With"?: Pixels<Msg, R | this["~Add"]>

  /** What draws them: a source the film declares, with its params, as `Rings.with({ phase })` gives it. */
  source(source: Scene.PixelsSource): this {
    return merge(this, source)
  }

  /** How finely the source draws (`resolution`), how its pixels scale (`sampling`), and how they fade and move. */
  style(style: EffectsInput & Input<typeof Scene.PixelsStyle>): this {
    return merge(this, style)
  }
}

/**
 * A texture for `h.pixels` or `h.instances`: its children drawn to pixels of their own,
 * `width` by `height`, under its name. A 3D source paints a thing with it as with any texture:
 * `h.pixels.source(World.with(world)).children(h.texture.name("screen").geometry({ width: 1080, height: 1920 }).children(...))`.
 */
class Texture<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Texture<Msg, R | this["~Add"]>

  /** The name the source knows it by. */
  name(name: string): this {
    return merge(this, { name })
  }

  /**
   * How many pixels it has across and down. What it holds is drawn in them, from its top-left
   * corner, and a view inside that reads `Video.Size` gets this size: the texture is its frame.
   */
  geometry<This extends Texture<Msg, R>>(
    this: This & { readonly "~filled"?: undefined },
    size: Pick<Scene.PixelsInput<never>, "width" | "height">,
  ): This {
    return merge(this, { width: size.width, height: size.height })
  }

  /**
   * Its key among its siblings, given before its children: what it holds is placed under it, so it
   * keeps what it holds when textures of its name come and go before it.
   */
  override key<This extends Texture<Msg, R>>(this: This & { readonly "~filled"?: undefined }, key: string): This {
    return View.withFields(this, { elementKey: key })
  }

  /**
   * What it draws, laid out in its own pixels: `Video.Size` inside is the texture's. Its size is
   * given first and stays: what it holds is laid out at that size, so `geometry` can't follow.
   * Textures of one name in one view are told apart in the order it draws them; one keyed before
   * its children keeps what it holds when another of its name comes or goes before it.
   */
  children<This, const C extends ReadonlyArray<DrawnInput<Msg, unknown>>>(
    this: This,
    ...inputs: C
  ): Filled<View.WithRequirements<This, Exclude<View.Requirements<C[number]>, Component.Shared<"SizeProvider">>>>
  children(...inputs: ReadonlyArray<View.Input<Msg, unknown>>): unknown {
    // `Needs` gives `children` only once `geometry` is given, so the size is here.
    const paint = this.elementProps["paint"]
    const { width, height } = sizeOf(paint)
    // One child goes in as it is, so its path is what it was; several, in a group that lays them out
    // as the texture lays one: each but an aligned one takes the whole of it.
    const [only] = inputs
    const held =
      inputs.length === 1 && isContent(only)
        ? only
        : withDrawings(new Group<Msg>("group").overlap({ fit: "expand" }), inputs)
    // Elements aren't in the path of the components under them, so every texture a view draws keys
    // its provider apart: by the key given, or by its name, which `Needs` gives first, and how many of
    // that name the view drew before it, as a world in a world draws its textures twice.
    // The provider is placed by the view drawing the texture, with that view's helper, as a call written
    // in it would be.
    if (drawing === undefined) {
      throw new Error(
        "A texture is drawn by a Video.view, or a part Video.during, Video.at or Video.sized draws: draw this one in a Video.view, and place that view where it goes",
      )
    }
    const named = typeof paint === "object" && paint !== null && "name" in paint ? String(paint.name) : ""
    const before = drawing.drawn.get(named) ?? 0
    drawing.drawn.set(named, before + 1)
    const key = this.elementKey ?? (before === 0 ? `texture ${named}` : `texture ${named} ${before + 1}`)
    return withDrawings(this, [SizeProvider(drawing.h, { key, props: { size: { width, height } }, view: () => held })])
  }
}

// A texture with what it holds: its contents were laid out at its size, under its key, so both are
// settled. A `geometry` after `children` would draw the texture at one size and lay out what it holds
// at another, and a `key` after them wouldn't reach what it holds. The mark a filled texture carries,
// which `geometry` and `key` refuse: the message is what the type checker prints. Methods that hand
// the texture back, such as `name`, keep it.
type Filled<B> = B & {
  readonly "~filled": "a texture's size and key are given before its children, which are laid out at that size under that key"
}

// An element or a node, as a view returns one: not a list, text or nothing.
const isContent = <Msg>(input: View.Input<Msg, unknown> | undefined): input is View.Content<Msg, unknown> =>
  View.isElementBuilder(input) || (typeof input === "object" && input !== null && "_tag" in input)

const sizeOf = (paint: unknown): Scene.Viewport =>
  typeof paint === "object" && paint !== null && "width" in paint && "height" in paint
    ? { width: Number(paint.width), height: Number(paint.height) }
    : { width: 0, height: 0 }

// The view drawing now: its helper, and the textures of each name it has drawn so far.
interface Drawing {
  readonly h: View.HelperBase<unknown, unknown>
  readonly drawn: Map<string, number>
}
let drawing: Drawing | undefined

/** @internal Draws with `h` as the helper of what's drawn, and a count of its own of the textures drawn. */
export const countingTextures = <A>(h: View.HelperBase<unknown, unknown>, draw: () => A): A => {
  const outer = drawing
  drawing = { h, drawn: new Map() }
  try {
    return draw()
  } finally {
    drawing = outer
  }
}

interface Tags<Msg> {
  readonly group: View.Shorthand<Group<Msg>>
  readonly layer: View.Shorthand<Layer<Msg>>
  readonly mask: View.Shorthand<Mask<Msg>>
  readonly rect: Rect<Msg>
  readonly ellipse: Ellipse<Msg>
  readonly path: PathChoices<Msg>
  readonly label: Label<Msg>
  readonly span: Span<Msg>
  readonly image: Needs<Image<Msg>, "source">
  readonly video: Needs<VideoClip<Msg>, "source" | "time", { readonly clip: "source" | "time" }>
  readonly instances: Needs<Batch<Msg>, "placements">
  readonly pixels: Needs<Pixels<Msg>, "source">
  readonly texture: Needs<Texture<Msg>, "name" | "geometry">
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

const vocabulary: View.Vocabulary<Elements> = {
  name,
  tags: {
    group: View.shorthand(new Group("group")),
    layer: View.shorthand(new Layer("layer")),
    mask: View.shorthand(new Mask("mask")),
    rect: new Rect("rect"),
    ellipse: new Ellipse("ellipse"),
    path: new PathStart("path"),
    label: new Label("text"),
    span: new Span("tspan"),
    image: new Image("image"),
    video: new VideoClip("video"),
    instances: new Instances("instances"),
    pixels: new Pixels("pixels"),
    texture: new Texture("texture"),
  },
  textParents,
}

/**
 * Defines a video component with a Model and messages, such as one that replays recorded edits.
 * Its view draws textures through a `Video.view` it places, which tells a view's textures of one
 * name apart: drawn in its own view, a texture fails, saying so.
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

// The prop a view's root element carries its name in, to name the view in an error about what it drew.
export const viewProp = "corte/view"
// The prop a transition's root element carries its name in, for error attribution without listing it as a view.
export const transitionProp = "corte/transition"

/** Internal placeholder for a pre-rendered shot picture placed inside a `Transition.make` view. */
class Slot extends View.ElementBuilder<never, never> {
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
      const drawn = countingTextures(h, () =>
        draw(h, { outgoing: slots.outgoing, incoming: slots.incoming, progress: h.props.progress }, h.props.props),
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
