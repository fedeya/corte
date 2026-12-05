import * as Effect from "effect/Effect"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Css from "./internal/color.ts"
import * as Decoded from "./internal/decoded.ts"
import * as SvgPath from "./internal/path-data.ts"
import { taggedEnum } from "./internal/tagged-enum.ts"

// Animation lands on the edges of these ranges all the time: a spring starts at scale 0, an
// overshooting easing takes opacity to 1.04, a shrinking bar reaches a width of -0.0001. Decoding
// clamps such values instead of failing the frame, so a view can hand the IR its math as is.

const clampTo = (minimum: number, maximum: number) =>
  SchemaTransformation.transform({
    decode: (value: number) => Math.min(maximum, Math.max(minimum, value)),
    encode: (value: number) => value,
  })

/** A size: negative values decode to zero, which draws nothing. */
const Length = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)), clampTo(0, Number.POSITIVE_INFINITY)),
)
/** A share such as an opacity or a gradient offset, clamped to [0, 1]. */
const Unit = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })), clampTo(0, 1)),
)
const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const Dimension = Schema.Int.check(Schema.isGreaterThan(0))
/**
 * A color, as CSS writes opaque ones: `#rrggbb`, `#rgb`, `rgb(255 100 0)` or `hsl(320 90% 60%)`,
 * commas or not. Decoding turns each into `#rrggbb`, which is what every renderer draws, so a view
 * can turn a hue with the frame: `hsl(${frame * 3} 90% 60%)`. Transparency is `opacity`'s.
 *
 * @category style
 */
export const Color = Schema.String.check(
  Schema.makeFilter(
    (input) =>
      Css.parse(input) !== undefined ||
      `Expected a color, such as #FF00DC, #F0D, rgb(255 0 220) or hsl(308 100% 50%), without alpha; got ${JSON.stringify(input)}`,
  ),
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (input: string) => Css.parse(input) ?? input,
      encode: (color: string) => color,
    }),
  ),
)

// XML 1.0 text characters; markup is escaped separately by the SVG renderer.
/**
 * The text of a text node: any characters XML allows, which leaves out most control characters.
 *
 * @category nodes
 */
export const PlainText = Schema.String.check(
  Schema.isPattern(/^[\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]*$/u),
)

/**
 * How far a group moves its children: `x` across and `y` down.
 *
 * @category groups
 */
export const Translation = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type Translation = typeof Translation.Type

/** A slant in degrees, clamped short of a right angle, where it would stretch the group out of sight. */
const Skew = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: -89, maximum: 89 })), clampTo(-89, 89)),
)

/**
 * Scales, slants and turns a group around `origin`, in that order: a point is scaled, then slanted
 * by `skewX` and then `skewY`, then turned by `rotation`. Angles are in degrees. Nest groups for
 * another order: an isometric floor is a grid turned 45° inside a group with `scaleY: 0.5`.
 *
 * @category groups
 */
export const TransformParts = Schema.Struct({
  /** Any factor: 0 collapses the group, a negative one mirrors it. */
  scale: Schema.optional(Schema.Finite),
  /** Across, times `scale`: squash and stretch. */
  scaleX: Schema.optional(Schema.Finite),
  /** Down, times `scale`. */
  scaleY: Schema.optional(Schema.Finite),
  /** Slants what's upright: positive angles push what is lower to the right. */
  skewX: Schema.optional(Skew),
  /** Slants what's level: positive angles push what is further right down. */
  skewY: Schema.optional(Skew),
  rotation: Schema.optional(Schema.Finite),
  origin: Schema.optional(Translation),
})
export type TransformParts = typeof TransformParts.Type

/**
 * Any affine map, as SVG writes `matrix(a b c d e f)`: the point (x, y) goes to
 * (a x + c y + e, b x + d y + f). For a map worked out elsewhere, such as a projection.
 *
 * @category groups
 */
export const Matrix = Schema.Struct({
  matrix: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
})
export type Matrix = typeof Matrix.Type

/**
 * How a group maps its children, after its `translate`: by parts, or as a matrix.
 *
 * It has no tag, unlike a node: a view writes a transform on nearly every group it animates,
 * `{ scale, rotation }`, the two shapes share no key, and decoding rejects a value that mixes them.
 *
 * @category groups
 */
export const Transform = Schema.Union([TransformParts, Matrix])
export type Transform = typeof Transform.Type

const Stop = Schema.Struct({ offset: Unit, color: Color, opacity: Schema.optional(Unit) })

/**
 * A gradient's stops: an array, so stops worked out in a loop need no tuple, and at least one,
 * which decoding checks.
 */
const Stops = Schema.Array(Stop).check(Schema.isMinLength(1))

/**
 * A gradient, along a line from `from` to `to` or out from a `center`, in the coordinates the
 * painted node's own `x` and `y` are in, not its box: a rect at y 600 that fades from its top
 * starts `from` at y 600. Each is built with its constructor, which doesn't check it, or written
 * with its `_tag`:
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const sky = Scene.Gradient.Linear({
 *   from: { x: 0, y: 0 },
 *   to: { x: 0, y: 1080 },
 *   stops: [
 *     { offset: 0, color: "#1D2B53" },
 *     { offset: 1, color: "#FF77A8" },
 *   ],
 * })
 * const vignette: Scene.Gradient = {
 *   _tag: "Radial",
 *   center: { x: 960, y: 540 },
 *   radius: 1100,
 *   radiusY: 620,
 *   stops: [{ offset: 1, color: "#000000", opacity: 0.6 }],
 * }
 * ```
 *
 * @category style
 */
export const Gradient = taggedEnum(
  {
    Linear: { from: Translation, to: Translation, stops: Stops },
    Radial: {
      center: Translation,
      radius: Length,
      /** Vertical radius for an elliptical gradient, such as a vignette on a wide frame. */
      radiusY: Schema.optional(Length),
      stops: Stops,
    },
  },
  "a gradient, whose _tag is Linear or Radial",
)
export type Gradient = typeof Gradient.Type

/**
 * What fills a shape or text: a color or a gradient.
 *
 * @category style
 */
export const Fill = Schema.Union([Color, Gradient])
export type Fill = typeof Fill.Type

/**
 * An outline: its color and width, its ends, its corners and its dashes.
 *
 * @category style
 */
export const Stroke = Schema.Struct({
  color: Color,
  width: Length,
  cap: Schema.optional(Schema.Literals(["butt", "round", "square"])),
  join: Schema.optional(Schema.Literals(["miter", "round", "bevel"])),
  /** How far a miter join can extend, as a multiple of the stroke width. Defaults to 4. */
  miterLimit: Schema.optional(
    Schema.Finite.pipe(
      Schema.decodeTo(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)), clampTo(1, Number.POSITIVE_INFINITY)),
    ),
  ),
  /** Dash and gap lengths, repeated along the stroke: `[12, 8]`. */
  dash: Schema.optional(Schema.Array(Length).check(Schema.isMinLength(1))),
  /**
   * Where the dash pattern starts. Animate it with a single dash as long as the path to draw a
   * line on: `dash: [length, length], dashOffset: length * (1 - progress)`.
   */
  dashOffset: Schema.optional(Schema.Finite),
  opacity: Schema.optional(Unit),
})
export type Stroke = typeof Stroke.Type

// Every drawn thing is its geometry, which says where it is and what shape it has, and its style,
// which says how it looks. The split is SVG's: geometry properties (`x`, `cx`, `rx`, `d`, …) on one
// side, presentation properties (`fill`, `stroke`, `font-size`, …) on the other. The vocabulary sets
// them apart, `h.rect.geometry(box).style({ fill })`, and a node holds both side by side.

/**
 * How a rect or an ellipse is painted, whatever its geometry. With neither fill nor stroke it draws
 * nothing.
 *
 * @category style
 */
export const ShapeStyle = Schema.Struct({
  /** Omit to leave the interior unpainted. */
  fill: Schema.optional(Fill),
  /** Fades the fill without fading the stroke. Defaults to 1. */
  fillOpacity: Schema.optional(Unit),
  /** Omit to leave the outline unpainted. */
  stroke: Schema.optional(Stroke),
  /** Fades the painted figure as a whole. Defaults to 1. */
  opacity: Schema.optional(Unit),
})
export type ShapeStyle = typeof ShapeStyle.Type

/**
 * How a path is painted: as a rect or an ellipse is, and how its overlapping or nested contours
 * fill.
 *
 * @category style
 */
export const PathStyle = Schema.Struct({
  ...ShapeStyle.fields,
  /** `nonzero`, the default, or `evenodd`, which makes a nested contour a hole whichever way it runs. */
  fillRule: Schema.optional(Schema.Literals(["nonzero", "evenodd"])),
})
export type PathStyle = typeof PathStyle.Type

/**
 * A rectangle in its parent's coordinates: where a picture, a source's pixels or a clip goes.
 *
 * @category geometry
 */
export const Box = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: Length, height: Length })
export type Box = typeof Box.Type

/**
 * Where a rect is, and how round its corners are.
 *
 * @category geometry
 */
export const RectGeometry = Schema.Struct({
  ...Box.fields,
  /** Corner radius on both axes, or just the horizontal one when `radiusY` is set. */
  radius: Schema.optional(Length),
  /** Vertical corner radius. A single radius sets both axes; without either the corners are square. */
  radiusY: Schema.optional(Length),
})
export type RectGeometry = typeof RectGeometry.Type

/**
 * An ellipse's center and radii; a circle has equal radii.
 *
 * @category geometry
 */
export const EllipseGeometry = Schema.Struct({ cx: Schema.Finite, cy: Schema.Finite, rx: Length, ry: Length })
export type EllipseGeometry = typeof EllipseGeometry.Type

/**
 * SVG path data beginning with a move (`M` or `m`).
 *
 * @category geometry
 */
export const PathData = Schema.String.check(
  Schema.makeFilter(
    (d) =>
      SvgPath.scan(d) ||
      "Expected SVG path data beginning with a move (M or m), with complete commands and finite coordinates",
  ),
)

/**
 * A path's outline, as SVG path data.
 *
 * @category geometry
 */
export const PathGeometry = Schema.Struct({ d: PathData })
export type PathGeometry = typeof PathGeometry.Type

/**
 * A background drawn behind text, sized to it from the declared fonts' metrics.
 *
 * @category style
 */
export const TextBox = Schema.Struct({
  fill: Fill,
  /** Space around the text: one value for every side, or `{ x, y }`. */
  padding: Schema.optional(Schema.Union([Length, Schema.Struct({ x: Length, y: Length })])),
  radius: Schema.optional(Length),
  stroke: Schema.optional(Stroke),
  opacity: Schema.optional(Unit),
})
export type TextBox = typeof TextBox.Type

/**
 * How glyphs look, wherever they run: in lines, or along a curve. Like CSS, text without a size or
 * a fill is 16 pixels and black; a view gives both, as the frame is much bigger than a page.
 *
 * @category style
 */
export const GlyphStyle = Schema.Struct({
  fontSize: Length.pipe(Schema.withDecodingDefaultType(Effect.succeed(16))),
  fill: Fill.pipe(Schema.withDecodingDefaultType(Effect.succeed<Fill>("#000000"))),
  opacity: Schema.optional(Unit),
  /** A font key declared in the composition assets. Text without one uses the default font. */
  family: Schema.optional(Schema.NonEmptyString),
  /** Which point of the text sits at its place: at `x` on each line, or at `offset` along a curve. Defaults to `start`. */
  anchor: Schema.optional(Schema.Literals(["start", "middle", "end"])),
  /** Extra space after every character, in pixels: tracked-out titles and labels. */
  letterSpacing: Schema.optional(Schema.Finite),
  /** An outline around the glyphs. */
  stroke: Schema.optional(Stroke),
})
export type GlyphStyle = typeof GlyphStyle.Type

/**
 * How text in lines looks, wraps and sits on its place: its glyphs' style, and its lines'.
 *
 * @category style
 */
export const TextStyle = Schema.Struct({
  ...GlyphStyle.fields,
  /** Distance between baselines as a multiple of `fontSize`, for text on several lines. Defaults to 1.2. */
  lineHeight: Schema.optional(Positive),
  /** Wraps the text at spaces into lines no wider than this, measured with the declared fonts. */
  maxWidth: Schema.optional(Positive),
  /**
   * Fits the text in this height: while its lines are taller, or a word is wider than `maxWidth`,
   * its size shrinks, down to `minFontSize`. Still too big there, it overflows.
   */
  maxHeight: Schema.optional(Positive),
  /**
   * The smallest size fitting shrinks text to, half its `fontSize` by default. Set alone, the text
   * shrinks to keep each word inside `maxWidth`, and in a column with a height, to fit the height
   * the rest of the column leaves it.
   */
  minFontSize: Schema.optional(Positive),
  /**
   * Which line's baseline sits at `y`: the first (the default), or the last, so text that wraps
   * grows upward from `y`, as a subtitle does from the bottom of the frame.
   */
  baseline: Schema.optional(Schema.Literals(["first", "last"])),
  /** A background sized to the text, such as a caption pill or a badge. */
  box: Schema.optional(TextBox),
})
export type TextStyle = typeof TextStyle.Type

/**
 * Where text in lines starts: its first line's baseline at `y`, its `anchor` at `x`.
 *
 * @category geometry
 */
export const TextGeometry = Schema.Struct({
  x: Schema.Finite,
  /** The first line's baseline, or the last's with `baseline: "last"`. */
  y: Schema.Finite,
})
export type TextGeometry = typeof TextGeometry.Type

/**
 * A curve for text to run along: SVG path data, in the text's coordinates moved by its `x` and `y`.
 *
 * @category geometry
 */
export const TextCurve = Schema.Struct({
  d: PathData,
  /**
   * Where along the curve the text's `anchor` sits, as a share of the curve's length: 0, the
   * default, is its start and 1 its end. Animated, the text slides along the curve; what runs
   * past either end isn't drawn.
   */
  offset: Schema.optional(Schema.Finite),
})
export type TextCurve = typeof TextCurve.Type

/**
 * The curve text runs along, moved across by `x` and down by `y`.
 *
 * @category geometry
 */
export const TextPathGeometry = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, path: TextCurve })
export type TextPathGeometry = typeof TextPathGeometry.Type

/**
 * How a stretch of text differs from the rest of its label: its own fill, family, size, opacity or
 * box.
 *
 * @category style
 */
export const RunStyle = Schema.Struct({
  fill: Schema.optional(Fill),
  family: Schema.optional(Schema.NonEmptyString),
  opacity: Schema.optional(Unit),
  /** A size of its own, on the line's baseline: `FRAME 0165` then a smaller `/ 990`. */
  fontSize: Schema.optional(Length),
  /**
   * A background of its own, like a badge or a key cap inside the line. The renderer measures the
   * run, makes room for the padding and centers the badge on the line. A badge never wraps.
   */
  box: Schema.optional(TextBox),
})
export type RunStyle = typeof RunStyle.Type

/**
 * A stretch of text in its own style.
 *
 * @category style
 */
export const Run = Schema.Struct({ text: PlainText, ...RunStyle.fields })
export type Run = typeof Run.Type

/**
 * The key a declared image or video goes by in a scene: letters, digits, `_` and `-`.
 *
 * @category nodes
 */
export const AssetId = Schema.NonEmptyString.check(Schema.isPattern(/^[\w-]+$/)).pipe(Schema.brand("AssetId"))
export type AssetId = typeof AssetId.Type

/**
 * How a picture fills its box: whole and centered (`contain`, the default), cropped to cover it, or
 * stretched.
 *
 * @category style
 */
export const Fit = Schema.Literals(["contain", "cover", "fill"])
export type Fit = typeof Fit.Type

/**
 * How a picture's pixels are scaled to its box: `smooth`, the default, blends neighbors;
 * `pixelated` keeps each one a hard-edged square, for pixel art.
 *
 * @category style
 */
export const Sampling = Schema.Literals(["smooth", "pixelated"])
export type Sampling = typeof Sampling.Type

/**
 * How an image or a video clip fills its box, and how much of it shows.
 *
 * @category style
 */
export const PictureStyle = Schema.Struct({
  fit: Schema.optional(Fit),
  sampling: Schema.optional(Sampling),
  opacity: Schema.optional(Unit),
})
export type PictureStyle = typeof PictureStyle.Type

/**
 * What a pixels node draws: a source the composition declares, by name, and its params as data.
 *
 * @category style
 */
export const PixelsSource = Schema.Struct({
  /** The name of a declared source. */
  source: Schema.NonEmptyString,
  /** What the source draws, as data its own Schema decodes. */
  params: Schema.optional(Schema.Json),
})
export type PixelsSource = typeof PixelsSource.Type

/**
 * How finely a source's pixels are drawn, how they're scaled to the box, and how much of them
 * shows.
 *
 * @category style
 */
export const PixelsStyle = Schema.Struct({
  /** How finely it's drawn, as a share of the frame's pixels: 1, the default, is as sharp as the frame. */
  resolution: Schema.optional(Unit),
  sampling: Schema.optional(Sampling),
  opacity: Schema.optional(Unit),
})
export type PixelsStyle = typeof PixelsStyle.Type

/**
 * Children outside this rectangle, in the group's own coordinates, are not drawn.
 *
 * @category groups
 */
export const ClipRect = Schema.Struct({ ...Box.fields, radius: Schema.optional(Length) })
/**
 * Children outside this path, in the group's own coordinates, are not drawn.
 *
 * @category groups
 */
export const ClipPath = Schema.Struct({ d: PathData })
/**
 * What a group clips its children to: a rectangle or a path.
 *
 * It has no tag, unlike a node: the two shapes share no key, and decoding rejects a value that
 * mixes them.
 *
 * @category groups
 */
export const Clip = Schema.Union([ClipRect, ClipPath])
export type Clip = typeof Clip.Type

const Amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * Every color the group draws, adjusted as CSS filters do it. `saturate` 0 is black and white, 1
 * untouched, 2 twice as vivid; `brightness` 0 is black; `contrast` 0 is flat gray; `hueRotate`
 * turns every hue around the color wheel, in degrees.
 *
 * @category groups
 */
export const ColorAdjust = Schema.Struct({
  saturate: Schema.optional(Amount),
  brightness: Schema.optional(Amount),
  contrast: Schema.optional(Amount),
  hueRotate: Schema.optional(Schema.Finite),
})
export type ColorAdjust = typeof ColorAdjust.Type

/**
 * A drop shadow cast by everything a group draws: moved `x` across and `y` down, blurred, in a
 * color.
 *
 * @category groups
 */
export const Shadow = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  /** Blur radius, in pixels. */
  blur: Length,
  color: Color,
  opacity: Schema.optional(Unit),
})
export type Shadow = typeof Shadow.Type

/**
 * How a group mixes with what's under it. The last four take one quality from the group and the
 * rest from below: a gray rect with `saturation` turns everything under it black and white.
 *
 * @category groups
 */
export const BlendMode = Schema.Literals([
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
])
export type BlendMode = typeof BlendMode.Type

/**
 * Space inside a box, around what it lays out: the same on every side, or by axis and by side,
 * `{ x, y }`, `{ top, left }`, a side's own over its axis's, the rest 0.
 *
 * @category groups
 */
export const Padding = Schema.Union([
  Length,
  Schema.Struct({
    x: Schema.optional(Length),
    y: Schema.optional(Length),
    top: Schema.optional(Length),
    right: Schema.optional(Length),
    bottom: Schema.optional(Length),
    left: Schema.optional(Length),
  }),
])
export type Padding = typeof Padding.Type

/**
 * How a stack's box is drawn behind its children, as a rect is: its fill, stroke and corners.
 *
 * @category groups
 */
export const StackBox = Schema.Struct({
  ...ShapeStyle.fields,
  /** Corner radius on both axes, or just the horizontal one when `radiusY` is set. */
  radius: Schema.optional(Length),
  /** Vertical corner radius. */
  radiusY: Schema.optional(Length),
})
export type StackBox = typeof StackBox.Type

/**
 * Lays the children out one after another, top to bottom or side by side, in a box, so nothing
 * needs measuring.
 *
 * The box is `width` by `height`, and along an axis without one, as big as what it holds; `padding`
 * is inside it. `align` places the children across the box and `justify` along it, and each places
 * the box on the stack's origin the same way, as `anchor` places text: with `start` the origin is
 * the box's top-left corner, with `center` its middle. So a stack without a size, centered, centers
 * what it holds on its origin, and giving it a size keeps that middle where it was.
 *
 * In a box with a size along it, `justify` can spread the children, `between` with the space left
 * between them, `around` with half as much at either end, `evenly` with as much at the ends as
 * between; a child stack with `grow` takes that share of the space its siblings leave, whatever it
 * holds, as CSS's `flex: n`; and text with a `minFontSize` in a column fits the height they leave,
 * each text taking what it needs at its own size and those that need more sharing what's left.
 * `align: "stretch"` sizes a child stack, rect, image or video to the box across, and text in a
 * column with a width, without a `maxWidth` of its own, wraps at it.
 *
 * Children are placed by their own boxes: a child group's `translate` and `transform` move it from
 * its place without moving the others, as CSS transforms do, to animate it, and turn and scale it
 * about its middle unless it names an `origin`. What doesn't fit overflows, from where it's placed.
 * `box` draws the box behind the children, as a card's background.
 *
 * @category groups
 */
export const Stack = Schema.Struct({
  direction: Schema.optional(Schema.Literals(["column", "row"])),
  gap: Schema.optional(Length),
  align: Schema.optional(Schema.Literals(["start", "center", "end", "stretch"])),
  justify: Schema.optional(Schema.Literals(["start", "center", "end", "between", "around", "evenly"])),
  /** The box's width; without one, as wide as what it holds. */
  width: Schema.optional(Length),
  /** The box's height; without one, as tall as what it holds. */
  height: Schema.optional(Length),
  /** Space inside the box, around the children. */
  padding: Schema.optional(Padding),
  /** Inside a stack with a size along its direction, the share of the space left that this one takes. */
  grow: Schema.optional(Length),
  /** Draws the stack's box behind its children. */
  box: Schema.optional(StackBox),
})
export type Stack = typeof Stack.Type

/** A share from -1 to 1, clamped like the others. */
const Signed = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })), clampTo(-1, 1)),
)

/**
 * What a layer does to its pixels once they're drawn, each built with its constructor or written
 * with its `_tag`. `Dither` draws the layer with only a palette's colors, as a ramp from the one its
 * darkest pixels take to the one its lightest take: two for one-bit art, four greens for a Game Boy.
 * A shade in between becomes a pattern of the two colors around it, and a half-transparent pixel
 * becomes opaque or clear. `Grain` adds noise over the layer's colors, the same for the same `seed`:
 * give it the frame number for grain that moves.
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const filters: ReadonlyArray<Scene.Filter> = [
 *   Scene.Filter.Grain({ amount: 0.1, seed: 12 }),
 *   Scene.Filter.Dither({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], pattern: "bayer4" }),
 * ]
 * ```
 *
 * @category groups
 */
export const Filter = taggedEnum(
  {
    Dither: {
      /** Two colors or more: an array, so a palette worked out in code needs no tuple. */
      palette: Schema.Array(Color).check(Schema.isMinLength(2)),
      /**
       * What the shades in between become: an ordered grid of thresholds 2, 4 or 8 pixels across,
       * which holds still from frame to frame (`bayer4` by default), or `none`, the nearest color.
       */
      pattern: Schema.optional(Schema.Literals(["none", "bayer2", "bayer4", "bayer8"])),
      /** Pushes every pixel toward the palette's first color (-1) or its last (1): animated, it fades through the pattern. */
      bias: Schema.optional(Signed),
    },
    Grain: {
      /** How strong, from 0 to 1. */
      amount: Unit,
      seed: Schema.optional(Schema.Int),
    },
  },
  "a filter, whose _tag is Dither or Grain",
)
export type Filter = typeof Filter.Type

/**
 * Draws a group to pixels of its own before it joins the frame, as a precomposition does: a layer
 * at `resolution` 1/3 has a third of the frame's pixels across, which `sampling: "pixelated"`
 * scales back up as big squares, and `filters` work on those pixels. The pixels are in the group's
 * own coordinates, so transforms on the layer or above it move, scale and turn them, like an
 * image's, and transforms inside it move what is drawn on them. A layer is never drawn more
 * finely than the frame shows it.
 *
 * @category groups
 */
export const Layer = Schema.Struct({
  /** How finely the layer is drawn, as a share of the frame's pixels: 1, the default, is as sharp as the frame. */
  resolution: Schema.optional(Unit),
  sampling: Schema.optional(Sampling),
  /** What happens to the layer's pixels once they're drawn, in order. */
  filters: Schema.optional(Schema.Array(Filter)),
})
export type Layer = typeof Layer.Type

// Nodes. Each is the Schema of a tagged struct, its geometry and its style side by side, and is
// called as its constructor, as Effect UI's Canvas makes its shapes: `Scene.Rect({ x, y, width,
// height, fill })` adds the tag and checks nothing, so it costs what the literal does, and decoding
// the frame checks it.

/** Whether a constructor has a Schema's members, through its prototype. */
const inherits = <F extends (...args: never) => object, S>(construct: F, schema: S): construct is F & S =>
  Reflect.getPrototypeOf(construct) === schema

/** A Schema that's also called as a constructor: the constructor, with the Schema as its prototype. */
const callable = <S extends Schema.Top, F extends (...args: never) => object>(schema: S, construct: F): S & F => {
  Reflect.setPrototypeOf(construct, schema)
  if (inherits(construct, schema)) return construct
  throw new TypeError("A constructor can't take its Schema as its prototype")
}

// The equivalence derived for a union checks both values against each member before it compares
// them, which costs many times the comparison. The tag already says which member's applies.
const sameByTag = <S extends Schema.Top & { readonly Type: { readonly _tag: string } }>(
  cases: Record<S["Type"]["_tag"], Schema.Top>,
) =>
  Schema.overrideToEquivalence<S>(() => {
    const same: Record<string, (a: unknown, b: unknown) => boolean> = Record.map(cases, (schema) =>
      Schema.toEquivalence(schema),
    )
    return (a, b) => a._tag === b._tag && same[a._tag]?.(a, b) === true
  })

const RectSchema = Schema.TaggedStruct("Rect", { ...RectGeometry.fields, ...ShapeStyle.fields })

/**
 * A rect: where it is, how round its corners are, and how it's painted. Its export is its Schema
 * and its constructor, which doesn't check what it's given; decoding the frame does.
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const card = Scene.Rect({ x: 40, y: 40, width: 400, height: 240, radius: 24, fill: "#FFF1E8" })
 * ```
 *
 * @category nodes
 */
export const Rect: typeof RectSchema & ((fields: Omit<Rect, "_tag">) => Rect) = callable(
  RectSchema,
  (fields: Omit<Rect, "_tag">): Rect => ({ ...fields, _tag: "Rect" }),
)
export type Rect = (typeof RectSchema)["Type"]

const EllipseSchema = Schema.TaggedStruct("Ellipse", { ...EllipseGeometry.fields, ...ShapeStyle.fields })

/**
 * An ellipse, or a circle with equal radii: its center, its radii and how it's painted. Built with
 * `Scene.Ellipse({ cx, cy, rx, ry, fill })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export const Ellipse: typeof EllipseSchema & ((fields: Omit<Ellipse, "_tag">) => Ellipse) = callable(
  EllipseSchema,
  (fields: Omit<Ellipse, "_tag">): Ellipse => ({ ...fields, _tag: "Ellipse" }),
)
export type Ellipse = (typeof EllipseSchema)["Type"]

const PathSchema = Schema.TaggedStruct("Path", { ...PathGeometry.fields, ...PathStyle.fields })

/**
 * A path: its outline as SVG path data, and how it's painted. Built with `Scene.Path({ d, fill })`,
 * which doesn't check what it's given.
 *
 * @category nodes
 */
export const Path: typeof PathSchema & ((fields: Omit<Path, "_tag">) => Path) = callable(
  PathSchema,
  (fields: Omit<Path, "_tag">): Path => ({ ...fields, _tag: "Path" }),
)
export type Path = (typeof PathSchema)["Type"]

const TextSchema = Schema.TaggedStruct("Text", {
  ...TextGeometry.fields,
  ...TextStyle.fields,
  /** The whole text; `\n` starts a line. */
  text: PlainText,
  /** When present, split `text` into stretches in styles of their own. */
  runs: Schema.optional(Schema.NonEmptyArray(Run)),
})

/**
 * Text in lines from (`x`, `y`): wrapped, boxed and laid out from the declared fonts' metrics.
 * Decoding gives text without a size or a fill 16 pixels and black; built with its constructor,
 * which doesn't decode, it needs both:
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const title = Scene.Text({ x: 960, y: 540, anchor: "middle", fontSize: 96, fill: "#FFFFFF", text: "Hola" })
 * ```
 *
 * @category nodes
 */
export const Text: typeof TextSchema & ((fields: Omit<Text, "_tag">) => Text) = callable(
  TextSchema,
  (fields: Omit<Text, "_tag">): Text => ({ ...fields, _tag: "Text" }),
)
export type Text = (typeof TextSchema)["Type"]

const TextPathSchema = Schema.TaggedStruct("TextPath", {
  ...TextPathGeometry.fields,
  ...GlyphStyle.fields,
  text: PlainText,
})

/**
 * Text along a curve, in one line and one style: an arched title, a name that follows a road. It
 * runs the way the curve is drawn, so reversing the path sets it on the curve's other side. Its
 * style is its glyphs' alone, as it has no lines to wrap, box or set on a baseline. As `Text`, its
 * constructor needs a size and a fill.
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const arch = Scene.TextPath({
 *   x: 0,
 *   y: 0,
 *   path: { d: "M 200 400 Q 600 100 1000 400", offset: 0.5 },
 *   anchor: "middle",
 *   fontSize: 64,
 *   fill: "#FFEC27",
 *   text: "over the hill",
 * })
 * ```
 *
 * @category nodes
 */
export const TextPath: typeof TextPathSchema & ((fields: Omit<TextPath, "_tag">) => TextPath) = callable(
  TextPathSchema,
  (fields: Omit<TextPath, "_tag">): TextPath => ({ ...fields, _tag: "TextPath" }),
)
export type TextPath = (typeof TextPathSchema)["Type"]

const ImageSchema = Schema.TaggedStruct("Image", { asset: AssetId, ...Box.fields, ...PictureStyle.fields })

/**
 * A declared image, the box it fills, and how it fills it. Built with
 * `Scene.Image({ asset, x, y, width, height })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export const Image: typeof ImageSchema & ((fields: Omit<Image, "_tag">) => Image) = callable(
  ImageSchema,
  (fields: Omit<Image, "_tag">): Image => ({ ...fields, _tag: "Image" }),
)
export type Image = (typeof ImageSchema)["Type"]

const VideoSchema = Schema.TaggedStruct("Video", {
  asset: AssetId,
  ...Box.fields,
  /** Seconds into the video: `frame / fps` plays it from the start. Past its end, the last frame holds. */
  time: Length,
  ...PictureStyle.fields,
})

/**
 * One frame of a declared video, at `time` seconds in, the box it fills, and how it fills it. Built
 * with `Scene.Video({ asset, x, y, width, height, time })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export const Video: typeof VideoSchema & ((fields: Omit<Video, "_tag">) => Video) = callable(
  VideoSchema,
  (fields: Omit<Video, "_tag">): Video => ({ ...fields, _tag: "Video" }),
)
export type Video = (typeof VideoSchema)["Type"]

// A group and a pixels node hold nodes, so their types are written out, as Canvas's Group is, once
// for decoded nodes and once for encoded ones. Assertions below hold the decoded ones to their
// Schemas.

interface GroupOf<Child> {
  readonly _tag: "Group"
  readonly translate?: Translation | undefined
  readonly transform?: Transform | undefined
  readonly opacity?: number | undefined
  readonly clip?: Clip | undefined
  readonly blur?: number | undefined
  readonly shadow?: Shadow | undefined
  readonly blend?: BlendMode | undefined
  readonly color?: ColorAdjust | undefined
  readonly mask?: ReadonlyArray<Child> | undefined
  readonly stack?: Stack | undefined
  readonly layer?: Layer | undefined
  readonly children: ReadonlyArray<Child>
}

/**
 * Nodes drawn together, and moved, transformed, clipped, filtered or laid out as one. Built with
 * `Scene.Group({ children })`, which doesn't check what it's given; a frame's root is one.
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const badge = Scene.Group({
 *   translate: { x: 120, y: 80 },
 *   transform: { rotation: -4 },
 *   children: [
 *     Scene.Rect({ x: 0, y: 0, width: 240, height: 80, radius: 40, fill: "#FF004D" }),
 *     Scene.Text({ x: 120, y: 52, anchor: "middle", fontSize: 32, fill: "#FFFFFF", text: "NEW" }),
 *   ],
 * })
 * ```
 *
 * @category nodes
 */
export type Group = GroupOf<Node>

/**
 * What a source of pixels is given to draw with, besides its params: children drawn to pixels of
 * their own first, `width` by `height`, under a `name` the source knows them by, such as a scene
 * on a screen in a 3D world.
 *
 * @category nodes
 */
export interface PixelsInput<Child = Node> {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<Child>
}

interface PixelsOf<Child> extends PixelsSource, Box, PixelsStyle {
  readonly _tag: "Pixels"
  readonly inputs?: ReadonlyArray<PixelsInput<Child>> | undefined
}

/**
 * Pixels drawn by code: a source the composition declares in `assets.sources`, given `params` as
 * data, fills the box. It's drawn with as many pixels as the frame shows the box with, or a
 * `resolution` share of them, like a layer. Built with `Scene.Pixels({ source, x, y, width,
 * height })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export type Pixels = PixelsOf<Node>

/**
 * Anything a frame draws: a group, a shape, text, a picture or pixels. Tell one from another by its
 * `_tag`, with a `switch`, `Node.match` or `Node.isAnyOf`:
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const describe = Scene.Node.match({
 *   Group: ({ children }) => `a group of ${children.length}`,
 *   Rect: ({ width, height }) => `a rect ${width} by ${height}`,
 *   Ellipse: () => "an ellipse",
 *   Path: () => "a path",
 *   Text: ({ text }) => `the text ${text}`,
 *   TextPath: ({ text }) => `the text ${text} along a curve`,
 *   Image: ({ asset }) => `the image ${asset}`,
 *   Video: ({ asset }) => `the video ${asset}`,
 *   Pixels: ({ source }) => `the source ${source}`,
 * })
 * const along = (group: Scene.Group) => group.children.filter(Scene.Node.isAnyOf(["TextPath"]))
 * ```
 *
 * The Schema checks a whole node, and a group's whole subtree: `Node.guards` is for values from
 * elsewhere, not for telling nodes apart.
 *
 * @category nodes
 */
export type Node = Group | Rect | Ellipse | Path | Text | TextPath | Image | Video | Pixels
type EncodedNode =
  | GroupOf<EncodedNode>
  | PixelsOf<EncodedNode>
  | (typeof RectSchema)["Encoded"]
  | (typeof EllipseSchema)["Encoded"]
  | (typeof PathSchema)["Encoded"]
  | (typeof TextSchema)["Encoded"]
  | (typeof TextPathSchema)["Encoded"]
  | (typeof ImageSchema)["Encoded"]
  | (typeof VideoSchema)["Encoded"]

const Child = Schema.suspend((): Schema.Codec<Node, EncodedNode> => Node)

const PixelsSchema = Schema.TaggedStruct("Pixels", {
  ...PixelsSource.fields,
  ...Box.fields,
  ...PixelsStyle.fields,
  inputs: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.NonEmptyString,
        width: Dimension,
        height: Dimension,
        children: Schema.Array(Child),
      }),
    ),
  ),
})

export const Pixels: typeof PixelsSchema & ((fields: Omit<Pixels, "_tag">) => Pixels) = callable(
  PixelsSchema,
  (fields: Omit<Pixels, "_tag">): Pixels => ({ ...fields, _tag: "Pixels" }),
)

const GroupSchema = Schema.TaggedStruct("Group", {
  translate: Schema.optional(Translation),
  transform: Schema.optional(Transform),
  opacity: Schema.optional(Unit),
  clip: Schema.optional(Clip),
  /** Gaussian blur over the whole group, in pixels. */
  blur: Schema.optional(Length),
  /** A drop shadow cast by everything the group draws. */
  shadow: Schema.optional(Shadow),
  /** How the group mixes with what is drawn under it. */
  blend: Schema.optional(BlendMode),
  /** Its colors adjusted: saturation, brightness, contrast and hue. */
  color: Schema.optional(ColorAdjust),
  /** Shows the children only where these nodes draw, through their alpha: soft reveals and cutouts. */
  mask: Schema.optional(Schema.Array(Child)),
  stack: Schema.optional(Stack),
  /** Draws the children to pixels of their own first: at a lower resolution, pixelated, … */
  layer: Schema.optional(Layer),
  children: Schema.Array(Child),
})

export const Group: typeof GroupSchema & ((fields: Omit<Group, "_tag">) => Group) = callable(
  GroupSchema,
  (fields: Omit<Group, "_tag">): Group => ({ ...fields, _tag: "Group" }),
)

// The types written out above are their Schemas' exactly: a field added to one and not the other
// fails here.
type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const groupIsItsSchema: Equals<Group, (typeof GroupSchema)["Type"]> = true
const pixelsIsItsSchema: Equals<Pixels, (typeof PixelsSchema)["Type"]> = true
void [groupIsItsSchema, pixelsIsItsSchema]

// A node with a tag no node has fails with the tags it could have; one with a tag a node has fails
// with what's wrong in it.
export const Node = Schema.Union([
  GroupSchema,
  RectSchema,
  EllipseSchema,
  PathSchema,
  TextSchema,
  TextPathSchema,
  ImageSchema,
  VideoSchema,
  PixelsSchema,
])
  .annotate({ expected: "a node, whose _tag is Group, Rect, Ellipse, Path, Text, TextPath, Image, Video or Pixels" })
  .pipe(
    sameByTag({
      Group: GroupSchema,
      Rect: RectSchema,
      Ellipse: EllipseSchema,
      Path: PathSchema,
      Text: TextSchema,
      TextPath: TextPathSchema,
      Image: ImageSchema,
      Video: VideoSchema,
      Pixels: PixelsSchema,
    }),
    Schema.toTaggedUnion("_tag"),
  )

/**
 * A size in pixels.
 *
 * @category frames
 */
export const Viewport = Schema.Struct({ width: Dimension, height: Dimension })
export type Viewport = typeof Viewport.Type

// The root as the type written out above, rather than as its Schema's own.
const GroupCodec: Schema.Codec<Group, GroupOf<EncodedNode>> = GroupSchema

const Version = Schema.Literal(2).annotate({
  message: "This frame is of another version of the Scene IR than corte draws, 2: build it again with this corte",
})

const FrameSchema = Schema.Struct({ version: Version, ...Viewport.fields, root: GroupCodec })

/**
 * One frame of a scene: its size, and the group at its root, in version 2 of the Scene IR. Built
 * with `Scene.Frame({ width, height, root })`, which fills in the version and checks nothing;
 * `Scene.decode` checks it.
 *
 * ```ts
 * import { Scene } from "corte"
 *
 * const frame = Scene.Frame({
 *   width: 1920,
 *   height: 1080,
 *   root: Scene.Group({ children: [Scene.Rect({ x: 0, y: 0, width: 1920, height: 1080, fill: "#000000" })] }),
 * })
 * ```
 *
 * @category frames
 */
export const Frame: typeof FrameSchema & ((fields: Omit<Frame, "version">) => Frame) = callable(
  FrameSchema,
  (fields: Omit<Frame, "version">): Frame => ({ ...fields, version: 2 }),
)
export type Frame = (typeof FrameSchema)["Type"]

const decodeFrame = Schema.decodeUnknownEffect(FrameSchema, { onExcessProperty: "error" })

/**
 * Checks a frame from anywhere, such as a view, and clamps its out-of-range animation values. A
 * frame of another version of the Scene IR fails with a message that says so.
 *
 * @category frames
 */
export const decode = (input: unknown): Effect.Effect<Frame, Schema.SchemaError> =>
  decodeFrame(input).pipe(Effect.map(Decoded.mark))
