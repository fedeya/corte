import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import * as Schema from "effect/Schema"
import { type Clip, timeAt } from "../internal/footage-clip.ts"
import type * as Assets from "../render/assets.ts"
import * as Scene from "../scene.ts"
import type { Now } from "./shared.ts"

// The builders on `h`. As Effect UI's own, each method returns a copy of the builder, so the methods
// go in any order and a helper can return a builder for its caller to go on with. A group sets one
// property per method. What draws takes its geometry and its style apart, as SVG splits geometry
// properties from presentation ones: `h.rect.geometry(box).style({ fill })`.

/**
 * The vocabulary's name, as Effect UI knows it: `video`.
 *
 * @category views
 */
export const name = "video"

/** Where text may go: inside a label or a span, and nowhere else. */
const textParents = ["text", "tspan"]

/**
 * What a group, a stack, a layer, a mask, a pixels element or a texture holds: anything that draws,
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
 * A tag that can't draw yet: it still needs what `Missing` names, each given with the method of that
 * name, such as a rect's `geometry`, or with a method `Joint` says gives several at once, such as a
 * video's `clip`, its `source` and its `time`. Until then it takes those, a key and a style, in
 * any order, and isn't content, so a view that leaves one out doesn't compile. With all of them,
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
  : unknown) & {
    readonly [K in Missing]: (value: Argument<B[K]>) => Given<B, Exclude<Missing, K>, Joint, Closed>
  } & {
    readonly [M in keyof Joint as Joint[M] extends Missing ? M : never]: M extends keyof B
      ? (...args: Arguments<B[M]>) => Given<B, Exclude<Missing, Joint[M]>, Joint, Closed | (Joint[M] & keyof B)>
      : never
  }

/** Methods of a builder that each give several of what it needs, by name, and what each gives. */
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
type Done<B, Closed extends keyof B> = [Closed] extends [never] ? B : B & Pick<GivenByClip, Closed & keyof GivenByClip>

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
    return View.withNoTextContent(this, inputs, { name, textParents })
  }
}

class Group<Msg, R = never> extends Holder<Msg, R> {
  declare readonly "~With"?: Group<Msg, R | this["~Add"]>

  translateBy(translate: Scene.Translation): this {
    return this.prop("translate", translate)
  }

  transform(transform: Scene.Transform): this {
    return this.prop("transform", transform)
  }

  /** Fades the whole group, children included, as one layer. */
  opacity(opacity: number): this {
    return this.prop("opacity", opacity)
  }

  /** Draws only the part of the children inside this box or path, in the group's own coordinates. */
  clip(clip: Scene.Clip): this {
    return this.prop("clip", clip)
  }

  /** A Gaussian blur over everything the group draws, in pixels. */
  blur(blur: number): this {
    return this.prop("blur", blur)
  }

  /** A drop shadow cast by everything the group draws. */
  shadow(shadow: Scene.Shadow): this {
    return this.prop("shadow", shadow)
  }

  /** How the group mixes with what is drawn under it: `multiply`, `screen`, `overlay`, … */
  blend(blend: Scene.BlendMode): this {
    return this.prop("blend", blend)
  }

  /** More or less color: 0 is black and white, 1 untouched, 2 twice as vivid. */
  saturate(saturate: number): this {
    return this.prop("saturate", saturate)
  }

  /** 0 is black, 1 untouched, 2 twice as bright. */
  brightness(brightness: number): this {
    return this.prop("brightness", brightness)
  }

  /** 0 is flat gray, 1 untouched, 2 twice the contrast. */
  contrast(contrast: number): this {
    return this.prop("contrast", contrast)
  }

  /** Turns every hue around the color wheel, in degrees. */
  hueRotate(degrees: number): this {
    return this.prop("hueRotate", degrees)
  }
}

/**
 * A group that lays its children out one after another in a box, so nothing needs measuring. Its
 * layout is set with methods, as a group's other parts are: OpenTUI's `box` takes the same in one
 * `.style({ flexDirection, width, padding, flexGrow, … })`, where corte's stack already had
 * `.row()`, `.gap()`, `.align()` and `.justify()`.
 */
class Stack<Msg, R = never> extends Group<Msg, R> {
  declare readonly "~With"?: Stack<Msg, R | this["~Add"]>

  /** Lays the children out side by side instead of top to bottom. */
  row(): this {
    return this.prop("direction", "row")
  }

  /** Lays the children out top to bottom, as a stack does unless `row` says otherwise. */
  column(): this {
    return this.prop("direction", "column")
  }

  gap(gap: number): this {
    return this.prop("gap", gap)
  }

  /**
   * Places the children across the box, and the box across the origin: `center` centers them in
   * the box and the box on the origin. `stretch` sizes a child stack, rect, image or video to the
   * box across: its width in a column, its height in a row.
   */
  align(align: NonNullable<Scene.Stack["align"]>): this {
    return this.prop("align", align)
  }

  /**
   * Places the children along the box, and the box along the origin: `center` centers them in the
   * box and the box on the origin. `between`, `around` and `evenly` spread them over the space a
   * size along leaves, and place the box as `start` does.
   */
  justify(justify: NonNullable<Scene.Stack["justify"]>): this {
    return this.prop("justify", justify)
  }

  /**
   * The size of the stack's box, over what earlier calls set: `undefined` unsets one. Along an axis
   * without one, the box is as big as what it holds.
   */
  size(size: { readonly width?: number | undefined; readonly height?: number | undefined }): this {
    let sized = this
    if (Object.hasOwn(size, "width")) sized = sized.prop("width", size.width)
    if (Object.hasOwn(size, "height")) sized = sized.prop("height", size.height)
    return sized
  }

  /**
   * Space inside the stack's box, around its children: the same on every side, or by axis and by
   * side, `{ x, y }`, `{ top, left }`, a side's own over its axis's, the rest 0.
   */
  padding(padding: Scene.Padding): this {
    return this.prop("padding", padding)
  }

  /**
   * Inside a stack with a size along its direction, the share of the space its siblings leave that
   * this stack takes along it, whatever it holds, as CSS's `flex: n`: two with `grow(1)` are the
   * same size.
   */
  grow(share: number): this {
    return this.prop("grow", share)
  }

  /**
   * Draws the stack's box behind its children, as a rect is drawn, over what earlier calls set:
   * `undefined` unsets a field.
   */
  box(box: Input<typeof Scene.StackBox>): this {
    const held = this.elementProps["box"]
    const merged: Record<string, unknown> = typeof held === "object" && held !== null ? { ...held } : {}
    const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(box)
    for (const [key, value] of entries) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    }
    return this.prop("box", merged)
  }
}

/**
 * A group drawn to pixels of its own before it joins the frame: `h.layer.resolution(1 / 3).pixelated()`
 * draws its children with a third of the frame's pixels across, as big squares. Transforms on the
 * layer move and scale its pixels; transforms inside it move what is drawn on them.
 */
class Layer<Msg, R = never> extends Group<Msg, R> {
  declare readonly "~With"?: Layer<Msg, R | this["~Add"]>

  /** How finely the layer is drawn, as a share of the frame's pixels: 1, the default, is as sharp as the frame. */
  resolution(share: number): this {
    return this.prop("resolution", share)
  }

  /** Scales the layer's pixels back up as hard-edged squares instead of blending them. */
  pixelated(): this {
    return this.prop("sampling", "pixelated")
  }

  /**
   * What happens to the layer's pixels once they're drawn, in order:
   * `.filters(Scene.Filter.Grain({ amount: 0.1, seed: frame }), Scene.Filter.Dither({ palette: [ink, paper] }))`.
   */
  filters(...filters: ReadonlyArray<Scene.Filter>): this {
    return this.prop("filters", filters)
  }
}

/** Shows its group's other children only where its own children draw, through their alpha. */
class Mask<Msg, R = never> extends Holder<Msg, R> {
  declare readonly "~With"?: Mask<Msg, R | this["~Add"]>
}

/** A rect, an ellipse or a path: its geometry, which it can't draw without, and its style. */
class Shape<Msg, R, Geometry extends object, Style extends object> extends View.ElementBuilder<Msg, R> {
  /** Where it is and what shape it has. Its coordinates are its group's. */
  geometry(geometry: Geometry): this {
    return merge(this, geometry)
  }

  /**
   * How it's painted: its fill, its stroke, their opacities and the figure's. Without a fill the
   * inside stays clear, and without a stroke so does the outline. Later calls add to earlier ones.
   */
  style(style: Style): this {
    return merge(this, style)
  }
}

class Rect<Msg, R = never> extends Shape<Msg, R, Input<typeof Scene.RectGeometry>, Input<typeof Scene.ShapeStyle>> {
  declare readonly "~With"?: Rect<Msg, R | this["~Add"]>
}

class Ellipse<Msg, R = never> extends Shape<
  Msg,
  R,
  Input<typeof Scene.EllipseGeometry>,
  Input<typeof Scene.ShapeStyle>
> {
  declare readonly "~With"?: Ellipse<Msg, R | this["~Add"]>
}

class Path<Msg, R = never> extends Shape<Msg, R, Input<typeof Scene.PathGeometry>, Input<typeof Scene.PathStyle>> {
  declare readonly "~With"?: Path<Msg, R | this["~Add"]>
}

/** Text, as its children: strings, and `h.span`s for stretches in a style of their own. */
class Label<Msg, R = never> extends View.ContainerBuilder<Msg, R> {
  declare readonly "~With"?: Label<Msg, R | this["~Add"]>

  /** Where the text runs: in lines from `x` and `y`, or along a curve when it has a `path`. */
  geometry(geometry: Input<typeof Scene.TextGeometry> | Input<typeof Scene.TextPathGeometry>): this {
    return merge(this, geometry)
  }

  /**
   * How the text looks: size, font, fill, outline, spacing. `lineHeight`, `maxWidth`, `baseline` and
   * `box` lay out lines, so text along a curve takes none of them. Later calls add to earlier ones.
   */
  style(style: WithFont<Input<typeof Scene.TextStyle>>): this {
    return merge(this, "font" in style ? withFamily(style) : style)
  }
}

/** A stretch inside a label in a style of its own: `h.label.geometry(at).children("a ", h.span.style({ fill }).children("b"))`. */
class Span<Msg, R = never> extends View.ContainerBuilder<Msg, R> {
  declare readonly "~With"?: Span<Msg, R | this["~Add"]>

  /** What sets the stretch apart; the rest it takes from its label. Later calls add to earlier ones. */
  style(style: WithFont<Input<typeof Scene.RunStyle>>): this {
    return merge(this, "font" in style ? withFamily(style) : style)
  }
}

/** A picture the composition declares in its assets, in a box. */
class Image<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: Image<Msg, R | this["~Add"]>

  /** The picture: an image file made with `Assets.image`, declared in the composition's `assets.images`. */
  source(file: Assets.ImageFile): this {
    return merge(this, { asset: file.name })
  }

  /** The box it's drawn in. */
  geometry(box: Input<typeof Scene.Box>): this {
    return merge(this, box)
  }

  /** How it fills its box (`fit`), how its pixels scale (`sampling`), and how much of it shows. */
  style(style: Input<typeof Scene.PictureStyle>): this {
    return merge(this, style)
  }
}

/** A frame of a video the composition declares in its assets, in a box. */
class VideoClip<Msg, R = never> extends View.ElementBuilder<Msg, R> {
  declare readonly "~With"?: VideoClip<Msg, R | this["~Add"]>

  /** The video: a file made with `Assets.video`, declared in the composition's `assets.videos`. */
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

  /** The box it's drawn in. */
  geometry(box: Input<typeof Scene.Box>): this {
    return merge(this, box)
  }

  /** How it fills its box (`fit`), how its pixels scale (`sampling`), and how much of it shows. */
  style(style: Input<typeof Scene.PictureStyle>): this {
    return merge(this, style)
  }
}

/**
 * Pixels drawn by a declared source: `h.pixels.source(Rings.with({ phase })).geometry(box)`.
 * Its children are `h.texture`s, drawn first and handed to the source by name.
 */
class Pixels<Msg, R = never> extends Holder<Msg, R> {
  declare readonly "~With"?: Pixels<Msg, R | this["~Add"]>

  /** What draws them: a source the composition declares, with its params, as `Rings.with({ phase })` gives it. */
  source(source: Scene.PixelsSource): this {
    return merge(this, source)
  }

  /** The box the source fills. */
  geometry(box: Input<typeof Scene.Box>): this {
    return merge(this, box)
  }

  /** How finely the source draws (`resolution`), how its pixels scale (`sampling`), and how much of them shows. */
  style(style: Input<typeof Scene.PixelsStyle>): this {
    return merge(this, style)
  }
}

/**
 * A texture for the source of the `h.pixels` it's in: its children drawn to pixels of their own,
 * `width` by `height`, under its name. A 3D source paints a thing with it as with any texture:
 * `h.pixels.source(World.with(world)).geometry(box).children(h.texture.name("screen").geometry({ width: 1080, height: 1920 }).children(...))`.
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
    return merge(this, size)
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
    // One child goes in as it is, so its path is what it was; several, in a group.
    const [only] = inputs
    const held =
      inputs.length === 1 && isContent(only)
        ? only
        : View.withNoTextContent(new Group<Msg>("group"), inputs, { name, textParents })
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
    return View.withNoTextContent(
      this,
      [SizeProvider(drawing.h, { key, props: { size: { width, height } }, view: () => held })],
      { name, textParents },
    )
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
  readonly stack: View.Shorthand<Stack<Msg>>
  readonly layer: View.Shorthand<Layer<Msg>>
  readonly mask: View.Shorthand<Mask<Msg>>
  readonly rect: Needs<Rect<Msg>, "geometry">
  readonly ellipse: Needs<Ellipse<Msg>, "geometry">
  readonly path: Needs<Path<Msg>, "geometry">
  readonly label: Needs<Label<Msg>, "geometry">
  readonly span: Span<Msg>
  readonly image: Needs<Image<Msg>, "source" | "geometry">
  readonly video: Needs<VideoClip<Msg>, "source" | "time" | "geometry", { readonly clip: "source" | "time" }>
  readonly pixels: Needs<Pixels<Msg>, "source" | "geometry">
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
    stack: View.shorthand(new Stack("stack")),
    layer: View.shorthand(new Layer("layer")),
    mask: View.shorthand(new Mask("mask")),
    rect: new Rect("rect"),
    ellipse: new Ellipse("ellipse"),
    path: new Path("path"),
    label: new Label("text"),
    span: new Span("tspan"),
    image: new Image("image"),
    video: new VideoClip("video"),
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

/**
 * The size of the frame, in pixels: `reads: { size: Video.Size }`, then `h.reads.size`. VideoUI
 * puts it above everything it draws, so one view lays out a 16:9 and a 9:16 version of a film
 * from its size alone.
 *
 * ```ts
 * import { Video } from "corte"
 *
 * // A title that sits a tenth of the way up from the bottom, in the middle, at any size.
 * export const Lower = Video.view({
 *   name: "Lower",
 *   reads: { size: Video.Size },
 *   view: (h) => {
 *     const { width, height } = h.reads.size
 *     return h.label
 *       .geometry({ x: width / 2, y: height * 0.9 })
 *       .style({ fontSize: Math.min(width, height) / 12, anchor: "middle", maxWidth: width * 0.8 })
 *       .children("corte")
 *   },
 * })
 * ```
 *
 * @category shared state
 */
export const Size = Component.sharedKey({ name: "SizeProvider", schema: Scene.Viewport })
export type Size = Scene.Viewport

/** Shares the frame's size with everything below it, or a texture's with what it holds. */
export const SizeProvider = component({
  name: "SizeProvider",
  props: Schema.Struct({ size: Scene.Viewport }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Size, schema: Scene.Viewport, value: ({ props }) => props.size },
}).make({ init: () => ({}), update: {} })

// The prop a view's root element carries its name in, to name the view in an error about what it drew.
export const viewProp = "corte/view"

/**
 * The view helper `h`, for helpers that build parts of a view outside it:
 * `const Card = (h: Video.H, title: string) => h.group(…)`, named in CapitalCase and returning
 * the builder, as Effect UI's view functions do.
 *
 * @category views
 */
export type H<Msg = never> = View.WithTags<Msg, unknown, Elements>
