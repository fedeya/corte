import { Component, View } from "@effect/ui"
import { Schema } from "effect"
import type {
  BlendMode, Clip, EllipsePaint, Filter, ImagePaint, PathPaint, PixelsPaint, RectPaint, Run, Shadow, ShapePaint, Stack as StackLayout, TextPaint,
  TextPathPaint, Transform, Translation, VideoPaint,
} from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

class Group<Msg> extends View.ContainerBuilder<Msg> {
  translateBy(translate: Translation): this {
    return this.prop("translate", translate)
  }

  transform(transform: Transform): this {
    return this.prop("transform", transform)
  }

  /** Fades the whole group, children included, as one layer. */
  opacity(opacity: number): this {
    return this.prop("opacity", opacity)
  }

  /** Draws only the part of the children inside this box or path, in the group's own coordinates. */
  clip(clip: Clip): this {
    return this.prop("clip", clip)
  }

  /** A Gaussian blur over everything the group draws, in pixels. */
  blur(blur: number): this {
    return this.prop("blur", blur)
  }

  /** A drop shadow cast by everything the group draws. */
  shadow(shadow: Shadow): this {
    return this.prop("shadow", shadow)
  }

  /** How the group mixes with what is drawn under it: `multiply`, `screen`, `overlay`, … */
  blend(blend: BlendMode): this {
    return this.prop("blend", blend)
  }

  /** More or less color: 0 is black and white, 1 untouched, 2 twice as vivid. */
  saturate(saturate: number): this {
    return this.prop("saturate", saturate)
  }

  /** Black and white: 1 takes all the color out, 0.5 half of it. */
  grayscale(amount = 1): this {
    return this.prop("saturate", 1 - Math.max(0, Math.min(1, amount)))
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

/** A group that lays its children out one after another, so nothing needs measuring. */
class Stack<Msg> extends Group<Msg> {
  /** Lays the children out side by side instead of top to bottom. */
  row(): this {
    return this.prop("direction", "row")
  }

  gap(gap: number): this {
    return this.prop("gap", gap)
  }

  /** Places the children across the stack, the way `anchor` places text: `center` centers them on the origin. */
  align(align: NonNullable<StackLayout["align"]>): this {
    return this.prop("align", align)
  }

  /** Places the whole stack along its direction: `center` centers it on the origin. */
  justify(justify: NonNullable<StackLayout["justify"]>): this {
    return this.prop("justify", justify)
  }
}

/**
 * A group drawn to pixels of its own before it joins the frame: `h.layer.resolution(1 / 3).pixelated()`
 * draws its children with a third of the frame's pixels across, as big squares. Transforms on the
 * layer move and scale its pixels; transforms inside it move what is drawn on them.
 */
class Layer<Msg> extends Group<Msg> {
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
   * `.filters({ kind: "grain", amount: 0.1, seed: frame }, { kind: "dither", palette: [ink, paper] })`.
   */
  filters(...filters: ReadonlyArray<Filter>): this {
    return this.prop("filters", filters)
  }
}

/** Shows its group's other children only where its own children draw, through their alpha. */
class Mask<Msg> extends View.ContainerBuilder<Msg> {}

type StyleKeys = keyof ShapePaint | "fillRule"
type Geometry<Paint> = Omit<Paint, StyleKeys>
type Style<Paint> = Pick<Paint, Extract<keyof Paint, StyleKeys>>

/** A shape needs geometry before it can be used as content. */
interface Shape<Msg, Paint> {
  key(key: string): Shape<Msg, Paint>
  /** Sets the shape's geometry. The element is ready to draw, with optional `.style(...)`. */
  geometry(geometry: Geometry<Paint>): StyledShape<Msg, Paint>
  /** Sets geometry and style together. */
  paint(paint: Paint): View.Element<Msg>
}

interface StyledShape<Msg, Paint> extends View.Element<Msg> {
  /** Sets the figure's fill, stroke and opacity. Omit either fill or stroke to leave it unpainted. */
  style(style: Style<Paint>): View.Element<Msg>
}

class ShapeBuilder<Msg, Paint> extends View.ElementBuilder<Msg> implements Shape<Msg, Paint> {
  geometry(geometry: Geometry<Paint>): StyledShape<Msg, Paint> {
    const builder = this.prop("paint", geometry)
    return {
      ...View.build(builder, []),
      style: (style) => View.build(builder.prop("paint", { ...style, ...geometry }), []),
    }
  }

  paint(paint: Paint): View.Element<Msg> {
    return View.build(this.prop("paint", paint), [])
  }
}

class Label<Msg> extends View.ContainerBuilder<Msg> {
  /** How the text looks and where it runs: in lines from `x` and `y`, or along a curve when it has a `path`. */
  paint(paint: TextPaint | TextPathPaint): this {
    return this.prop("paint", paint)
  }
}

class Image<Msg> extends View.ElementBuilder<Msg> {
  paint(paint: ImagePaint): this {
    return this.prop("paint", paint)
  }
}

class Video<Msg> extends View.ElementBuilder<Msg> {
  paint(paint: VideoPaint): this {
    return this.prop("paint", paint)
  }
}

/**
 * Pixels drawn by a declared source: `h.pixels.paint(Rings.paint({ phase }, { x, y, width, height }))`.
 * Its children are `h.texture`s, drawn first and handed to the source by name.
 */
class Pixels<Msg> extends View.ContainerBuilder<Msg> {
  paint(paint: PixelsPaint): this {
    return this.prop("paint", paint)
  }
}

/**
 * A texture for the source of the `h.pixels` it's in: its children drawn to pixels of their own,
 * `width` by `height`, under `name`. A 3D source paints a thing with it as with any texture:
 * `h.pixels.paint(World.paint(world, box)).children(h.texture.paint({ name: "screen", width: 1080, height: 1920 }).children(...))`.
 */
class Texture<Msg> extends View.ContainerBuilder<Msg> {
  paint(paint: { readonly name: string; readonly width: number; readonly height: number }): this {
    return this.prop("paint", paint)
  }
}

/** A styled stretch inside a label: `h.label.paint(...).children("a ", h.span.paint({ fill }).children("b"))`. */
class Span<Msg> extends View.ContainerBuilder<Msg> {
  paint(paint: Omit<Run, "text">): this {
    return this.prop("paint", paint)
  }
}

interface Tags<Msg> {
  readonly group: View.Shorthand<Group<Msg>>
  readonly stack: View.Shorthand<Stack<Msg>>
  readonly layer: View.Shorthand<Layer<Msg>>
  readonly mask: View.Shorthand<Mask<Msg>>
  readonly rect: Shape<Msg, RectPaint>
  readonly label: Label<Msg>
  readonly span: Span<Msg>
  readonly image: Image<Msg>
  readonly video: Video<Msg>
  readonly pixels: Pixels<Msg>
  readonly texture: Texture<Msg>
  readonly ellipse: Shape<Msg, EllipsePaint>
  readonly path: Shape<Msg, PathPaint>
}

export interface Elements extends View.Elements {
  readonly Tags: Tags<this["Msg"]>
  readonly Host: never
}

export const name = "video"

const vocabulary: View.Vocabulary<Elements> = {
  name,
  tags: {
    group: View.shorthand(new Group("group")),
    stack: View.shorthand(new Stack("stack")),
    layer: View.shorthand(new Layer("layer")),
    mask: View.shorthand(new Mask("mask")),
    rect: new ShapeBuilder<never, RectPaint>("rect"),
    label: new Label("text"),
    span: new Span("tspan"),
    image: new Image("image"),
    video: new Video("video"),
    pixels: new Pixels("pixels"),
    texture: new Texture("texture"),
    ellipse: new ShapeBuilder<never, EllipsePaint>("ellipse"),
    path: new ShapeBuilder<never, PathPaint>("path"),
  },
  textParents: ["text", "tspan"],
}

/** Defines a video component with a Model and messages, such as one that replays recorded edits. */
export const component = Component.withElements(vocabulary)

/**
 * The view helper `h`, for helpers that build parts of a view outside it:
 * `const card = (h: Video.H, title: string) => h.group(…)`.
 */
export type H<Msg = never> = View.WithTags<Msg, unknown, Elements>

/** What a view or a view helper returns: an element, or a builder still taking children. */
export type Content<Msg = never> = View.Content<Msg>

/**
 * A component that draws its props and nothing else, which is what most video components are:
 * `frame` comes in as a prop, so the caller owns it and nothing is stored between frames.
 *
 * ```ts
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ frame: Composition.FrameIndex, text: Schema.String }),
 *   view: (h, { frame, text }) => h.label.paint({ x: 960, y: 540, fontSize: 96, fill: "#FFFFFF", anchor: "middle" })
 *     .children(text),
 * })
 * ```
 */
export const view = <const Name extends string, Props>({ name, props, view: draw }: {
  readonly name: Name
  readonly props: Schema.Codec<Props, any>
  readonly view: (h: H, props: Props) => View.Content<never>
}) => component({ name, props, model: Schema.Struct({}), message: Schema.Never }).make({
  init: () => ({}),
  update: {},
  view: (h) => draw(h, h.props),
})

/**
 * The metrics of a composition's fonts, as a sequence hands them to each shot in `at.fonts`.
 * It is plain data, so a component takes it as a prop: `Schema.Struct({ frame, fonts: Video.Fonts })`.
 */
export const Fonts = Metrics.Fonts
export type Fonts = Metrics.Fonts

/**
 * Width of `text` at `fontSize`, in `family` or the default font, in pixels. Kerning isn't applied.
 * Reach for it only where boxes, badges, wrapping and stacks don't already lay the text out.
 */
export const textWidth = (fonts: Fonts, text: string, fontSize: number, family?: string): number =>
  Metrics.width(fonts, text, fontSize, family)
