import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Css from "./internal/color.ts"
import * as Decoded from "./internal/decoded.ts"
import * as SvgPath from "./internal/path-data.ts"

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
  scale: Schema.optionalKey(Schema.Finite),
  /** Across, times `scale`: squash and stretch. */
  scaleX: Schema.optionalKey(Schema.Finite),
  /** Down, times `scale`. */
  scaleY: Schema.optionalKey(Schema.Finite),
  /** Slants what's upright: positive angles push what is lower to the right. */
  skewX: Schema.optionalKey(Skew),
  /** Slants what's level: positive angles push what is further right down. */
  skewY: Schema.optionalKey(Skew),
  rotation: Schema.optionalKey(Schema.Finite),
  origin: Schema.optionalKey(Translation),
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
 * @category groups
 */
export const Transform = Schema.Union([TransformParts, Matrix])
export type Transform = typeof Transform.Type

const Stop = Schema.Struct({ offset: Unit, color: Color, opacity: Schema.optionalKey(Unit) })

/**
 * A gradient's stops: an array, so stops worked out in a loop need no tuple, and at least one,
 * which decoding checks.
 */
const Stops = Schema.Array(Stop).check(Schema.isMinLength(1))

/**
 * A gradient in the coordinates the painted node's own `x` and `y` are in, not its box: a rect at
 * y 600 that fades from its top starts `from` at y 600.
 *
 * @category style
 */
export const Gradient = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("linear"), from: Translation, to: Translation, stops: Stops }),
  Schema.Struct({
    kind: Schema.Literal("radial"),
    center: Translation,
    radius: Length,
    /** Vertical radius for an elliptical gradient, such as a vignette on a wide frame. */
    radiusY: Schema.optionalKey(Length),
    stops: Stops,
  }),
])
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
  cap: Schema.optionalKey(Schema.Literals(["butt", "round", "square"])),
  join: Schema.optionalKey(Schema.Literals(["miter", "round", "bevel"])),
  /** How far a miter join can extend, as a multiple of the stroke width. Defaults to 4. */
  miterLimit: Schema.optionalKey(
    Schema.Finite.pipe(
      Schema.decodeTo(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)), clampTo(1, Number.POSITIVE_INFINITY)),
    ),
  ),
  /** Dash and gap lengths, repeated along the stroke: `[12, 8]`. */
  dash: Schema.optionalKey(Schema.Array(Length).check(Schema.isMinLength(1))),
  /**
   * Where the dash pattern starts. Animate it with a single dash as long as the path to draw a
   * line on: `dash: [length, length], dashOffset: length * (1 - progress)`.
   */
  dashOffset: Schema.optionalKey(Schema.Finite),
  opacity: Schema.optionalKey(Unit),
})
export type Stroke = typeof Stroke.Type

// Every drawn thing is its geometry, which says where it is and what shape it has, and its style,
// which says how it looks. The split is SVG's: geometry properties (`x`, `cx`, `rx`, `d`, …) on one
// side, presentation properties (`fill`, `stroke`, `font-size`, …) on the other. The vocabulary sets
// them apart, `h.rect.geometry(box).style({ fill })`, and a node's paint holds both.

/**
 * How a rect or an ellipse is painted, whatever its geometry. With neither fill nor stroke it draws
 * nothing.
 *
 * @category style
 */
export const ShapeStyle = Schema.Struct({
  /** Omit to leave the interior unpainted. */
  fill: Schema.optionalKey(Fill),
  /** Fades the fill without fading the stroke. Defaults to 1. */
  fillOpacity: Schema.optionalKey(Unit),
  /** Omit to leave the outline unpainted. */
  stroke: Schema.optionalKey(Stroke),
  /** Fades the painted figure as a whole. Defaults to 1. */
  opacity: Schema.optionalKey(Unit),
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
  fillRule: Schema.optionalKey(Schema.Literals(["nonzero", "evenodd"])),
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
  radius: Schema.optionalKey(Length),
  /** Vertical corner radius. A single radius sets both axes; without either the corners are square. */
  radiusY: Schema.optionalKey(Length),
})
export type RectGeometry = typeof RectGeometry.Type

/**
 * A rect: its geometry and its style.
 *
 * @category paint
 */
export const RectPaint = Schema.Struct({ ...RectGeometry.fields, ...ShapeStyle.fields })
export type RectPaint = typeof RectPaint.Type

/**
 * An ellipse's center and radii; a circle has equal radii.
 *
 * @category geometry
 */
export const EllipseGeometry = Schema.Struct({ cx: Schema.Finite, cy: Schema.Finite, rx: Length, ry: Length })
export type EllipseGeometry = typeof EllipseGeometry.Type

/**
 * An ellipse: its geometry and its style.
 *
 * @category paint
 */
export const EllipsePaint = Schema.Struct({ ...EllipseGeometry.fields, ...ShapeStyle.fields })
export type EllipsePaint = typeof EllipsePaint.Type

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
 * A path: its geometry and its style.
 *
 * @category paint
 */
export const PathPaint = Schema.Struct({ ...PathGeometry.fields, ...PathStyle.fields })
export type PathPaint = typeof PathPaint.Type

/**
 * A background drawn behind text, sized to it from the declared fonts' metrics.
 *
 * @category style
 */
export const TextBox = Schema.Struct({
  fill: Fill,
  /** Space around the text: one value for every side, or `{ x, y }`. */
  padding: Schema.optionalKey(Schema.Union([Length, Schema.Struct({ x: Length, y: Length })])),
  radius: Schema.optionalKey(Length),
  stroke: Schema.optionalKey(Stroke),
  opacity: Schema.optionalKey(Unit),
})
export type TextBox = typeof TextBox.Type

/**
 * How glyphs look, wherever they run: in lines, or along a curve. Like CSS, text without a size or
 * a fill is 16 pixels and black; a view gives both, as the frame is much bigger than a page.
 *
 * @category style
 */
export const GlyphStyle = Schema.Struct({
  fontSize: Length.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(16))),
  fill: Fill.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed<Fill>("#000000"))),
  opacity: Schema.optionalKey(Unit),
  /** A font key declared in the composition assets. Text without one uses the default font. */
  family: Schema.optionalKey(Schema.NonEmptyString),
  /** Which point of the text sits at its place: at `x` on each line, or at `offset` along a curve. Defaults to `start`. */
  anchor: Schema.optionalKey(Schema.Literals(["start", "middle", "end"])),
  /** Extra space after every character, in pixels: tracked-out titles and labels. */
  letterSpacing: Schema.optionalKey(Schema.Finite),
  /** An outline around the glyphs. */
  stroke: Schema.optionalKey(Stroke),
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
  lineHeight: Schema.optionalKey(Positive),
  /** Wraps the text at spaces into lines no wider than this, measured with the declared fonts. */
  maxWidth: Schema.optionalKey(Positive),
  /**
   * Fits the text in this height: while its lines are taller, or a word is wider than `maxWidth`,
   * its size shrinks, down to `minFontSize`. Still too big there, it overflows.
   */
  maxHeight: Schema.optionalKey(Positive),
  /**
   * The smallest size fitting shrinks text to, half its `fontSize` by default. Set alone, the text
   * shrinks to keep each word inside `maxWidth`, and in a column with a height, to fit the height
   * the rest of the column leaves it.
   */
  minFontSize: Schema.optionalKey(Positive),
  /**
   * Which line's baseline sits at `y`: the first (the default), or the last, so text that wraps
   * grows upward from `y`, as a subtitle does from the bottom of the frame.
   */
  baseline: Schema.optionalKey(Schema.Literals(["first", "last"])),
  /** A background sized to the text, such as a caption pill or a badge. */
  box: Schema.optionalKey(TextBox),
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
 * Text in lines from (`x`, `y`): wrapped, boxed and laid out from the declared fonts' metrics.
 *
 * @category paint
 */
export const TextPaint = Schema.Struct({ ...TextGeometry.fields, ...TextStyle.fields })
export type TextPaint = typeof TextPaint.Type

/**
 * A curve for text to run along: SVG path data, in the text's coordinates moved by its `x` and `y`.
 *
 * @category geometry
 */
export const TextPath = Schema.Struct({
  d: PathData,
  /**
   * Where along the curve the text's `anchor` sits, as a share of the curve's length: 0, the
   * default, is its start and 1 its end. Animated, the text slides along the curve; what runs
   * past either end isn't drawn.
   */
  offset: Schema.optionalKey(Schema.Finite),
})
export type TextPath = typeof TextPath.Type

/**
 * The curve text runs along, moved across by `x` and down by `y`.
 *
 * @category geometry
 */
export const TextPathGeometry = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, path: TextPath })
export type TextPathGeometry = typeof TextPathGeometry.Type

/**
 * Text along a curve, in one line and one style: an arched title, a name that follows a road. It
 * runs the way the curve is drawn, so reversing the path sets it on the curve's other side. Its
 * style is its glyphs' alone, as it has no lines to wrap, box or set on a baseline.
 *
 * @category paint
 */
export const TextPathPaint = Schema.Struct({ ...TextPathGeometry.fields, ...GlyphStyle.fields })
export type TextPathPaint = typeof TextPathPaint.Type

/**
 * How a stretch of text differs from the rest of its label: its own fill, family, size, opacity or
 * box.
 *
 * @category style
 */
export const RunStyle = Schema.Struct({
  fill: Schema.optionalKey(Fill),
  family: Schema.optionalKey(Schema.NonEmptyString),
  opacity: Schema.optionalKey(Unit),
  /** A size of its own, on the line's baseline: `FRAME 0165` then a smaller `/ 990`. */
  fontSize: Schema.optionalKey(Length),
  /**
   * A background of its own, like a badge or a key cap inside the line. The renderer measures the
   * run, makes room for the padding and centers the badge on the line. A badge never wraps.
   */
  box: Schema.optionalKey(TextBox),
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
 * @category paint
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
  fit: Schema.optionalKey(Fit),
  sampling: Schema.optionalKey(Sampling),
  opacity: Schema.optionalKey(Unit),
})
export type PictureStyle = typeof PictureStyle.Type

/**
 * A declared image, the box it fills, and how it fills it.
 *
 * @category paint
 */
export const ImagePaint = Schema.Struct({ asset: AssetId, ...Box.fields, ...PictureStyle.fields })
export type ImagePaint = typeof ImagePaint.Type

/**
 * A declared video at `time` seconds in, the box it fills, and how it fills it.
 *
 * @category paint
 */
export const VideoPaint = Schema.Struct({
  asset: AssetId,
  ...Box.fields,
  /** Seconds into the clip: `frame / fps` plays it from the start. Past its end, the last frame holds. */
  time: Length,
  ...PictureStyle.fields,
})
export type VideoPaint = typeof VideoPaint.Type

/**
 * What a pixels node draws: a source the composition declares, by name, and its params as data.
 *
 * @category paint
 */
export const PixelsSource = Schema.Struct({
  /** The name of a declared source. */
  source: Schema.NonEmptyString,
  /** What the source draws, as data its own Schema decodes. */
  params: Schema.optionalKey(Schema.Json),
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
  resolution: Schema.optionalKey(Unit),
  sampling: Schema.optionalKey(Sampling),
  opacity: Schema.optionalKey(Unit),
})
export type PixelsStyle = typeof PixelsStyle.Type

/**
 * Pixels drawn by code: a source the composition declares in `assets.sources`, given `params`
 * as data, fills the box. It's drawn with as many pixels as the frame shows the box with, or a
 * `resolution` share of them, like a layer.
 *
 * @category paint
 */
export const PixelsPaint = Schema.Struct({ ...PixelsSource.fields, ...Box.fields, ...PixelsStyle.fields })
export type PixelsPaint = typeof PixelsPaint.Type

/**
 * Children outside this rectangle, in the group's own coordinates, are not drawn.
 *
 * @category groups
 */
export const ClipRect = Schema.Struct({ ...Box.fields, radius: Schema.optionalKey(Length) })
/**
 * Children outside this path, in the group's own coordinates, are not drawn.
 *
 * @category groups
 */
export const ClipPath = Schema.Struct({ d: PathData })
/**
 * What a group clips its children to: a rectangle or a path.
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
  saturate: Schema.optionalKey(Amount),
  brightness: Schema.optionalKey(Amount),
  contrast: Schema.optionalKey(Amount),
  hueRotate: Schema.optionalKey(Schema.Finite),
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
  opacity: Schema.optionalKey(Unit),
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
    x: Schema.optionalKey(Length),
    y: Schema.optionalKey(Length),
    top: Schema.optionalKey(Length),
    right: Schema.optionalKey(Length),
    bottom: Schema.optionalKey(Length),
    left: Schema.optionalKey(Length),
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
  radius: Schema.optionalKey(Length),
  /** Vertical corner radius. */
  radiusY: Schema.optionalKey(Length),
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
  direction: Schema.optionalKey(Schema.Literals(["column", "row"])),
  gap: Schema.optionalKey(Length),
  align: Schema.optionalKey(Schema.Literals(["start", "center", "end", "stretch"])),
  justify: Schema.optionalKey(Schema.Literals(["start", "center", "end", "between", "around", "evenly"])),
  /** The box's width; without one, as wide as what it holds. */
  width: Schema.optionalKey(Length),
  /** The box's height; without one, as tall as what it holds. */
  height: Schema.optionalKey(Length),
  /** Space inside the box, around the children. */
  padding: Schema.optionalKey(Padding),
  /** Inside a stack with a size along its direction, the share of the space left that this one takes. */
  grow: Schema.optionalKey(Length),
  /** Draws the stack's box behind its children. */
  box: Schema.optionalKey(StackBox),
})
export type Stack = typeof Stack.Type

/** A share from -1 to 1, clamped like the others. */
const Signed = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })), clampTo(-1, 1)),
)

/**
 * Draws a layer with only these colors, as a ramp from the one its darkest pixels take to the one
 * its lightest take: two for one-bit art, four greens for a Game Boy. A shade in between becomes
 * a pattern of the two colors around it, and a half-transparent pixel becomes opaque or clear.
 *
 * @category groups
 */
export const Dither = Schema.Struct({
  kind: Schema.Literal("dither"),
  /** Two colors or more: an array, so a palette worked out in code needs no tuple. */
  palette: Schema.Array(Color).check(Schema.isMinLength(2)),
  /**
   * What the shades in between become: an ordered grid of thresholds 2, 4 or 8 pixels across,
   * which holds still from frame to frame (`bayer4` by default), or `none`, the nearest color.
   */
  pattern: Schema.optionalKey(Schema.Literals(["none", "bayer2", "bayer4", "bayer8"])),
  /** Pushes every pixel toward the palette's first color (-1) or its last (1): animated, it fades through the pattern. */
  bias: Schema.optionalKey(Signed),
})
export type Dither = typeof Dither.Type

/**
 * Noise over a layer's colors, the same for the same `seed`: give it the frame number for grain
 * that moves.
 *
 * @category groups
 */
export const Grain = Schema.Struct({
  kind: Schema.Literal("grain"),
  /** How strong, from 0 to 1. */
  amount: Unit,
  seed: Schema.optionalKey(Schema.Int),
})
export type Grain = typeof Grain.Type

/**
 * What a layer does to its pixels once they're drawn.
 *
 * @category groups
 */
export const Filter = Schema.Union([Dither, Grain])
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
  resolution: Schema.optionalKey(Unit),
  sampling: Schema.optionalKey(Sampling),
  /** What happens to the layer's pixels once they're drawn, in order. */
  filters: Schema.optionalKey(Schema.Array(Filter)),
})
export type Layer = typeof Layer.Type

const Rect = Schema.Struct({ kind: Schema.Literal("rect"), paint: RectPaint })
const Ellipse = Schema.Struct({ kind: Schema.Literal("ellipse"), paint: EllipsePaint })
const Path = Schema.Struct({ kind: Schema.Literal("path"), paint: PathPaint })
/** `text` is the whole text; `runs`, when present, split it into styled stretches. `\n` starts a line. */
const Text = Schema.Struct({
  kind: Schema.Literal("text"),
  paint: TextPaint,
  text: PlainText,
  runs: Schema.optionalKey(Schema.NonEmptyArray(Run)),
})
/** Text along a curve: its paint has a `path`, and it has no runs. */
const TextAlong = Schema.Struct({ kind: Schema.Literal("text"), paint: TextPathPaint, text: PlainText })
const Image = Schema.Struct({ kind: Schema.Literal("image"), paint: ImagePaint })
const VideoClip = Schema.Struct({ kind: Schema.Literal("video"), paint: VideoPaint })

interface Group<Child> {
  readonly kind: "group"
  readonly translate?: Translation
  readonly transform?: Transform
  readonly opacity?: number
  readonly clip?: Clip
  readonly blur?: number
  readonly shadow?: Shadow
  readonly blend?: BlendMode
  readonly color?: ColorAdjust
  readonly mask?: ReadonlyArray<Child>
  readonly stack?: Stack
  readonly layer?: Layer
  readonly children: ReadonlyArray<Child>
}

/**
 * What a source of pixels is given to draw with, besides its params: children drawn to pixels of
 * their own first, `width` by `height`, under a `name` the source knows them by, such as a scene
 * on a screen in a 3D world.
 *
 * @category paint
 */
export interface PixelsInput<Child> {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<Child>
}

interface PixelsOf<Child> {
  readonly kind: "pixels"
  readonly paint: PixelsPaint
  readonly inputs?: ReadonlyArray<PixelsInput<Child>>
}

type Leaf =
  | typeof Rect
  | typeof Ellipse
  | typeof Path
  | typeof Text
  | typeof TextAlong
  | typeof Image
  | typeof VideoClip
/**
 * Anything a scene draws: a group, a shape, text, a picture or pixels.
 *
 * @category nodes
 */
export type Node = Group<Node> | PixelsOf<Node> | Leaf["Type"]
type EncodedNode = Group<EncodedNode> | PixelsOf<EncodedNode> | Leaf["Encoded"]
/**
 * Nodes drawn together, and moved, transformed, clipped, filtered or laid out as one.
 *
 * @category nodes
 */
export type GroupNode = Group<Node>
/**
 * Text in lines.
 *
 * @category nodes
 */
export type TextNode = typeof Text.Type
/**
 * Text along a curve.
 *
 * @category nodes
 */
export type TextPathNode = typeof TextAlong.Type
/**
 * Pixels drawn by a source.
 *
 * @category nodes
 */
export type PixelsNode = PixelsOf<Node>

/**
 * Whether a text node runs along a curve rather than in lines.
 *
 * @category nodes
 */
export const isTextPath = (node: TextNode | TextPathNode): node is TextPathNode => "path" in node.paint

const Child = Schema.suspend((): Schema.Codec<Node, EncodedNode> => Node)
const Pixels = Schema.Struct({
  kind: Schema.Literal("pixels"),
  paint: PixelsPaint,
  inputs: Schema.optionalKey(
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
const Group = Schema.Struct({
  kind: Schema.Literal("group"),
  translate: Schema.optionalKey(Translation),
  transform: Schema.optionalKey(Transform),
  opacity: Schema.optionalKey(Unit),
  clip: Schema.optionalKey(Clip),
  /** Gaussian blur over the whole group, in pixels. */
  blur: Schema.optionalKey(Length),
  /** A drop shadow cast by everything the group draws. */
  shadow: Schema.optionalKey(Shadow),
  /** How the group mixes with what is drawn under it. */
  blend: Schema.optionalKey(BlendMode),
  /** Its colors adjusted: saturation, brightness, contrast and hue. */
  color: Schema.optionalKey(ColorAdjust),
  /** Shows the children only where these nodes draw, through their alpha: soft reveals and cutouts. */
  mask: Schema.optionalKey(Schema.Array(Child)),
  stack: Schema.optionalKey(Stack),
  /** Draws the children to pixels of their own first: at a lower resolution, pixelated, … */
  layer: Schema.optionalKey(Layer),
  children: Schema.Array(Child),
})
const Node = Schema.Union([Group, Rect, Ellipse, Path, Text, TextAlong, Image, VideoClip, Pixels])

/**
 * A size in pixels.
 *
 * @category frames
 */
export const Viewport = Schema.Struct({ width: Dimension, height: Dimension })
export type Viewport = typeof Viewport.Type

/**
 * One frame of a scene: its size, and the group at its root.
 *
 * @category frames
 */
export const Frame = Schema.Struct({ version: Schema.Literal(1), ...Viewport.fields, root: Group })
export type Frame = typeof Frame.Type

const decodeFrame = Schema.decodeUnknownEffect(Frame, { onExcessProperty: "error" })

/**
 * Checks a frame from anywhere, such as a view, and clamps its out-of-range animation values.
 *
 * @category frames
 */
export const decode = (input: unknown): Effect.Effect<Frame, Schema.SchemaError> =>
  decodeFrame(input).pipe(Effect.map(Decoded.mark))

/**
 * A group of `children`, moved by `translate` when it's given.
 *
 * @category nodes
 */
export const group = (children: ReadonlyArray<Node>, translate?: Translation): Group<Node> =>
  translate === undefined ? { kind: "group", children } : { kind: "group", translate, children }

/**
 * A rect node.
 *
 * @category nodes
 */
export const rect = (paint: RectPaint): typeof Rect.Type => ({ kind: "rect", paint })

/**
 * An ellipse node.
 *
 * @category nodes
 */
export const ellipse = (paint: EllipsePaint): typeof Ellipse.Type => ({ kind: "ellipse", paint })

/**
 * A path node.
 *
 * @category nodes
 */
export const path = (paint: PathPaint): typeof Path.Type => ({ kind: "path", paint })

/**
 * Text in lines, or along a curve when its paint has a `path`.
 *
 * @category nodes
 */
export function text(paint: TextPaint, text: string): TextNode
export function text(paint: TextPathPaint, text: string): TextPathNode
export function text(paint: TextPaint | TextPathPaint, text: string): TextNode | TextPathNode {
  return "path" in paint ? { kind: "text", paint, text } : { kind: "text", paint, text }
}

/**
 * An image node.
 *
 * @category nodes
 */
export const image = (paint: ImagePaint): typeof Image.Type => ({ kind: "image", paint })

/**
 * A video node: one frame of a declared video.
 *
 * @category nodes
 */
export const video = (paint: VideoPaint): typeof VideoClip.Type => ({ kind: "video", paint })

/**
 * A pixels node: what a source of pixels draws.
 *
 * @category nodes
 */
export const pixels = (paint: PixelsPaint): PixelsNode => ({ kind: "pixels", paint })

/**
 * A frame of this size, with `root` at its root.
 *
 * @category frames
 */
export const frame = ({ width, height }: Viewport, root: Group<Node>): Frame => ({ version: 1, width, height, root })
