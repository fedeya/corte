import * as Effect from "effect/Effect"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Css from "./internal/color.ts"
import * as Decoded from "./internal/decoded.ts"
import * as SvgPath from "./internal/path-data.ts"
import type * as Filters from "./internal/filters.ts"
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
 * A color, as CSS Color 4 writes opaque ones: `#rrggbb`, `#rgb`, a name such as `tomato`,
 * `rgb(255 100 0)`, `hsl(320 90% 60%)`, `oklch(70% 0.15 200)`, `lab(…)`, `hwb(…)` or
 * `color(display-p3 1 0 0)`, commas or not. Decoding turns each into `#rrggbb`, which is what every
 * renderer draws, so a view can turn a hue with the frame: `oklch(70% 0.15 ${frame * 3})`. A color
 * past sRGB is brought into it as a browser does, keeping its lightness and hue. Transparency is
 * `opacity`'s, so a color with alpha under 1 isn't one.
 *
 * @category style
 */
export const Color = Schema.String.check(
  Schema.makeFilter(
    (input) =>
      Css.parse(input) !== undefined ||
      `Expected an opaque CSS color, such as #FF00DC, #F0D, tomato, rgb(255 0 220), hsl(308 100% 50%) or oklch(70% 0.15 200); got ${JSON.stringify(input)}. For transparency, set opacity`,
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
 * A share of a box, as CSS writes one: `"37%"`. A point may lie outside its box, so a coordinate
 * takes any finite share, `"-20%"` and `"110%"` included; a size clamps its share to `"0%"`–`"100%"`.
 *
 * @category layout
 */
export const Percent = Schema.TemplateLiteral([Schema.Finite, "%"])
const shareOf = (share: Percent) => Number(share.slice(0, -1))
// A size's share: what animation takes past an edge, a spring's 1e-7% or an undershoot's -0.4%,
// clamps there, as a size in pixels does.
const SizeShare = Percent.pipe(
  Schema.decodeTo(
    Percent.check(Schema.makeFilter((share: Percent) => shareOf(share) >= 0 && shareOf(share) <= 100)),
    SchemaTransformation.transform({
      decode: (share: Percent): Percent => `${Math.min(100, Math.max(0, shareOf(share)))}%`,
      encode: (share: Percent) => share,
    }),
  ),
)
export type Percent = typeof Percent.Type

/**
 * A coordinate in a node's own box, from its top-left corner: pixels, or a share of the box's
 * width (for `x`) or height (for `y`).
 *
 * @category layout
 */
export const Coordinate = Schema.Union([Schema.Finite, Percent])
export type Coordinate = typeof Coordinate.Type

/**
 * A point of a box in its own coordinates: `{ x, y }`, each in pixels or a share of the box.
 *
 * @category layout
 */
export const Position = Schema.Struct({ x: Coordinate, y: Coordinate })
export type Position = typeof Position.Type

/**
 * Where along an axis: its start (left or top), its middle, or its end (right or bottom).
 *
 * @category layout
 */
export const Point = Schema.Literals(["start", "center", "end"])
export type Point = typeof Point.Type

/**
 * A point on the laid-out box of a node identified within the frame or texture. The point moves
 * with the node and the groups around it. A percentage is relative to that node's own box.
 *
 * @category layout
 */
export const AnchorRef = Schema.TaggedStruct("AnchorRef", {
  id: Schema.NonEmptyString,
  point: Schema.Struct({ x: Schema.Union([Point, Percent]), y: Schema.Union([Point, Percent]) }),
  /** Moves the point in the target box's axes, in pixels, before applying its transforms. */
  offset: Schema.optionalKey(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
})
export type AnchorRef = typeof AnchorRef.Type

/**
 * The point of a box that turns and scales stay on: a point both ways (`"center"`), or each axis
 * apart, as a word, pixels or a share: `{ x: "center", y: "end" }` for a bar that grows from its
 * foot.
 *
 * @category layout
 */
export const Origin = Schema.Union([
  Point,
  Schema.Struct({ x: Schema.Union([Point, Coordinate]), y: Schema.Union([Point, Coordinate]) }),
])
export type Origin = typeof Origin.Type

/**
 * How far a node is moved after layout: `x` across and `y` down, in pixels.
 *
 * @category effects
 */
export const Translation = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type Translation = typeof Translation.Type

/** A slant in degrees, clamped short of a right angle, where it would stretch the group out of sight. */
const Skew = Schema.Finite.pipe(
  Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum: -89, maximum: 89 })), clampTo(-89, 89)),
)

/**
 * Scales, slants and turns a node about `origin`, in that order: a point is scaled, then slanted
 * by `skewX` and then `skewY`, then turned by `rotation`. Angles are in degrees. Nest groups for
 * another order: an isometric floor is a grid turned 45° inside a group with `scaleY: 0.5`.
 *
 * @category effects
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
  /** The point of its box it turns and scales about: its middle by default, as CSS's `transform-origin`. */
  origin: Schema.optional(Origin),
})
export type TransformParts = typeof TransformParts.Type

/**
 * Any affine map, as SVG writes `matrix(a b c d e f)`: the point (x, y) of the node's box goes to
 * (a x + c y + e, b x + d y + f), about the box's top-left corner: a matrix has no `origin`, so
 * `{ rotation: 30 }` turns about the middle and the matrix of a 30° turn about the corner. For a
 * map worked out elsewhere, such as a projection.
 *
 * @category effects
 */
export const Matrix = Schema.Struct({
  matrix: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
})
export type Matrix = typeof Matrix.Type

/**
 * How a node is mapped after layout, after its `translate`: by parts, or as a matrix.
 *
 * It has no tag, unlike a node: a view writes a transform on nearly every node it animates,
 * `{ scale, rotation }`, the two shapes share no key, and decoding rejects a value that mixes them.
 *
 * @category effects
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
 * A gradient, along a line from `from` to `to` or out from a `center`, in the painted node's own
 * box: (0, 0) is its top-left corner, and each coordinate is pixels or a share of the box, as CSS
 * places one. A card that fades from its top to its bottom does so at any size. Each is built with
 * its constructor, which doesn't check it, or written with its `_tag`:
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const sky = Scene.Gradient.Linear({
 *   from: { x: 0, y: 0 },
 *   to: { x: 0, y: "100%" },
 *   stops: [
 *     { offset: 0, color: "#1D2B53" },
 *     { offset: 1, color: "#FF77A8" },
 *   ],
 * })
 * const vignette: Scene.Gradient = {
 *   _tag: "Radial",
 *   center: { x: "50%", y: "50%" },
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
    Linear: { from: Position, to: Position, stops: Stops },
    Radial: {
      center: Position,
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

/**
 * SVG path data beginning with a move (`M` or `m`).
 *
 * @category geometry
 */
export const PathData = Schema.String.check(
  Schema.makeFilter(
    (d) =>
      SvgPath.isPathData(d) ||
      "Expected SVG path data beginning with a move (M or m), with complete commands and finite coordinates",
  ),
)

// Every node takes part in layout. It says three things apart, as the vocabulary does: its
// geometry, where it goes in its group and how big it is; its style, how it looks and how it moves
// once laid out; and, on a group, how it places its children. A node holds them side by side.

// --- Layout ----------------------------------------------------------------------------------------

/**
 * A point of a box: the same along both axes (`"center"`), or each axis apart
 * (`{ x: "end", y: "start" }`), where an axis left out is its group's.
 *
 * @category layout
 */
export const Align = Schema.Union([Point, Schema.Struct({ x: Schema.optional(Point), y: Schema.optional(Point) })])
export type Align = typeof Align.Type

/**
 * Which point of a node sits where it's pinned: a point both ways, or each axis apart, where down
 * also takes the first line's baseline (`"baseline"`) or the last's (`"lastBaseline"`). An axis
 * left out is the point it's aligned to, so `align: "center"` centers it, or its start when it's
 * pinned `at` a point.
 *
 * @category layout
 */
export const Anchor = Schema.Union([
  Point,
  Schema.Struct({
    x: Schema.optional(Point),
    y: Schema.optional(Schema.Literals(["start", "center", "end", "baseline", "lastBaseline"])),
  }),
])
export type Anchor = typeof Anchor.Type

/**
 * How big a node is along an axis: pixels, a share of its group's inside (`"37%"`), or all its
 * group gives it (`"fill"`). Without one, it's as big as what it holds.
 *
 * @category layout
 */
export const Extent = Schema.Union([Length, SizeShare, Schema.Literal("fill")])
export type Extent = typeof Extent.Type

const TrackCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

/**
 * Where a node goes in its group, and how big it is. A node is placed by its group, aligned by
 * `align`, or pinned: at a point of its group's inside (`at`), at a reference to another node
 * (`at`), or by its `anchor` to the `align` point of the inside. A reference positions the node
 * after layout and keeps it out of the group's sizing and spacing.
 *
 * @category layout
 */
export const Geometry = Schema.Struct({
  /** A point in the group's inside or on another node, where this node's `anchor` sits. */
  at: Schema.optional(Schema.Union([Position, AnchorRef])),
  /**
   * Where its group places it, over the group's own `align`, axis by axis. A group's layout has an
   * `align` of its own, for its children.
   */
  align: Schema.optional(Align),
  /** Which point of it sits at `at`, or at its `align` point when it's pinned there. */
  anchor: Schema.optional(Anchor),
  width: Schema.optional(Extent),
  height: Schema.optional(Extent),
  minWidth: Schema.optional(Length),
  minHeight: Schema.optional(Length),
  maxWidth: Schema.optional(Length),
  maxHeight: Schema.optional(Length),
  /** Its share of what a row or a column leaves along it: 2 takes twice what 1 does, 0 nothing. */
  grow: Schema.optional(Length),
  /** How many columns and rows it takes in its immediate grid. Each defaults to one. */
  span: Schema.optional(Schema.Struct({ columns: Schema.optional(TrackCount), rows: Schema.optional(TrackCount) })),
  /** Width over height: the axis it isn't given follows the one it is. */
  aspect: Schema.optional(Positive),
})
export type Geometry = typeof Geometry.Type

/**
 * Space inside a group, around what it lays out: the same on every side, or by axis and by side,
 * `{ x, y }`, `{ top, left }`, a side's own over its axis's, the rest 0.
 *
 * @category layout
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
 * Space between items or wrapped lines, in pixels: the same on both axes, or `{ x, y }`.
 * An unset axis gets zero. A column uses `y`.
 *
 * @category layout
 */
export const Gap = Schema.Union([Length, Schema.Struct({ x: Schema.optional(Length), y: Schema.optional(Length) })])
export type Gap = typeof Gap.Type

/** How a row or a column spreads its children along it. */
const Justify = Schema.Literals(["start", "center", "end", "between", "around", "evenly"])

/**
 * Children side by side, `gap` apart, placed along by `justify` and across by `align`, which a
 * row also takes as `"baseline"`. With `wrap`, a child that doesn't fit starts a new line.
 * `gap: { x, y }` sets the space between children and between lines independently.
 *
 * @category layout
 */
export const Row = Schema.Struct({
  direction: Schema.Literal("row"),
  gap: Schema.optional(Gap),
  /** Where it places its children across; where the row itself goes is its geometry's `align`. */
  align: Schema.optional(Schema.Literals(["start", "center", "end", "baseline"])),
  justify: Schema.optional(Justify),
  padding: Schema.optional(Padding),
  wrap: Schema.optional(Schema.Boolean),
})
export type Row = typeof Row.Type

/**
 * Children one under another, `gap` apart, placed along by `justify` and across by `align`.
 *
 * @category layout
 */
export const Column = Schema.Struct({
  direction: Schema.Literal("column"),
  gap: Schema.optional(Gap),
  /** Where it places its children across; where the column itself goes is its geometry's `align`. */
  align: Schema.optional(Point),
  justify: Schema.optional(Justify),
  padding: Schema.optional(Padding),
})
export type Column = typeof Column.Type

/**
 * Children over each other, the first at the back, each placed by `align`, top-left by default.
 * With `fit: "expand"`, each placed child takes the whole inside, tight, along each axis the group
 * knows: how a parent makes a component fill. A child with an `align` of its own is placed there
 * at its own size, as the frame places an aligned root.
 *
 * @category layout
 */
export const Overlap = Schema.Struct({
  direction: Schema.Literal("overlap"),
  /** Where it places its children; where the group itself goes is its geometry's `align`. */
  align: Schema.optional(Align),
  padding: Schema.optional(Padding),
  fit: Schema.optional(Schema.Literal("expand")),
})
export type Overlap = typeof Overlap.Type

/**
 * A grid's columns: how many, how narrow one may be (`{ min: 560 }`, as many as fit), or each
 * column's width, in pixels, `"auto"` (its widest cell's) or `"fill"` (a share of what's left).
 *
 * @category layout
 */
export const Columns = Schema.Union([
  TrackCount,
  Schema.Struct({ min: Positive }),
  Schema.NonEmptyArray(Schema.Union([Length, Schema.Literals(["auto", "fill"])])),
])
export type Columns = typeof Columns.Type

/**
 * Children in cells, left to right and then down. A child's `span` can take several columns or
 * rows, including the gaps inside it. Later children continue from there in reading order.
 * A child's content fills its area along each axis `align` doesn't give, but for what keeps an
 * aspect of its own.
 *
 * @category layout
 */
export const Grid = Schema.Struct({
  direction: Schema.Literal("grid"),
  columns: Columns,
  gap: Schema.optional(Gap),
  /** Where it places each child in its cell; where the grid itself goes is its geometry's `align`. */
  align: Schema.optional(Align),
  padding: Schema.optional(Padding),
})
export type Grid = typeof Grid.Type

/**
 * How a group places its children: over each other (the default), in a row, in a column, or in a
 * grid.
 *
 * @category layout
 */
export const Layout = Schema.Union([Overlap, Row, Column, Grid])
export type Layout = typeof Layout.Type

// --- Effects ---------------------------------------------------------------------------------------

/**
 * A corner radius: the same both ways, or `{ x, y }` for an elliptical corner.
 *
 * @category style
 */
export const Radius = Schema.Union([Length, Schema.Struct({ x: Length, y: Length })])
export type Radius = typeof Radius.Type

/**
 * What's outside this rectangle, in the node's own box, in pixels or shares of it, is not drawn:
 * `{ x: 0, y: 0, width: "50%", height: "100%" }` shows its left half at any size.
 *
 * @category effects
 */
export const ClipRect = Schema.Struct({
  x: Coordinate,
  y: Coordinate,
  width: Coordinate,
  height: Coordinate,
  radius: Schema.optional(Length),
})
/**
 * What's outside this path, in the node's own box, is not drawn.
 *
 * @category effects
 */
export const ClipPath = Schema.Struct({ d: PathData })
/**
 * What a node is clipped to: its own box (`"box"`, with its radius), a rectangle in it, or a path.
 *
 * @category effects
 */
export const Clip = Schema.Union([Schema.Literal("box"), ClipRect, ClipPath])
export type Clip = typeof Clip.Type

const Amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * Every color the node draws, adjusted as CSS filters do it. `saturate` 0 is black and white, 1
 * untouched, 2 twice as vivid; `brightness` 0 is black; `contrast` 0 is flat gray; `hueRotate`
 * turns every hue around the color wheel, in degrees.
 *
 * @category effects
 */
export const ColorAdjust = Schema.Struct({
  saturate: Schema.optional(Amount),
  brightness: Schema.optional(Amount),
  contrast: Schema.optional(Amount),
  hueRotate: Schema.optional(Schema.Finite),
})
export type ColorAdjust = typeof ColorAdjust.Type

/**
 * A drop shadow cast by everything a node draws: moved `x` across and `y` down, blurred, in a
 * color.
 *
 * @category effects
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
 * How a node mixes with what's under it. The last four take one quality from the node and the
 * rest from below: a gray rect with `saturation` turns everything under it black and white.
 *
 * @category effects
 */
export const BlendMode = Schema.Literals([
  "normal",
  "plus",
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
 * How a node moves, fades and mixes once it's laid out: every node takes them, and none of them
 * moves another node. `translate` and `transform` move what's drawn from where layout put it, as
 * CSS's `translate` and `transform` do.
 *
 * @category effects
 */
export const Effects = Schema.Struct({
  /** Fades the node as a whole, as one layer. */
  opacity: Schema.optional(Unit),
  translate: Schema.optional(Translation),
  transform: Schema.optional(Transform),
  clip: Schema.optional(Clip),
  /** Gaussian blur over the whole node, in pixels. */
  blur: Schema.optional(Length),
  shadow: Schema.optional(Shadow),
  blend: Schema.optional(BlendMode),
  color: Schema.optional(ColorAdjust),
  /** Drawn over its siblings with a lower one, and in the view's order among equals. */
  zIndex: Schema.optional(Schema.Finite),
})
export type Effects = typeof Effects.Type

// --- Paint -----------------------------------------------------------------------------------------

/**
 * How a rect, an ellipse or a group's box is painted. With neither fill nor stroke it draws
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
})
export type ShapeStyle = typeof ShapeStyle.Type

/**
 * How a path is painted: as a rect is, and how its overlapping or nested contours fill.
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
 * The part of a path's coordinates its box shows, stretched to the box, as SVG's `viewBox` with
 * `preserveAspectRatio="none"`.
 *
 * @category geometry
 */
export const ViewBox = Schema.Struct({
  x: Schema.optional(Schema.Finite),
  y: Schema.optional(Schema.Finite),
  width: Positive,
  height: Positive,
})
export type ViewBox = typeof ViewBox.Type

/**
 * A background drawn behind a stretch of text, sized to it from the declared fonts' metrics, as a
 * badge or a key cap inside a line; and behind a caption.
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
  /** A font key declared in the film assets. Text without one uses the default font. */
  family: Schema.optional(Schema.NonEmptyString),
  /**
   * Where its lines sit in its box, or, along a curve, which point of it sits at its offset.
   * Without one, its lines follow where its group places it across: centered in its group, in a
   * centered column or pinned by its middle, they're centered; otherwise they start at its start.
   * Text as wide as its lines, pinned `at` a point with no `anchor` across, is pinned by its
   * `textAlign` point, as SVG's `text-anchor` pins it: `textAlign: "center"` centers it there.
   */
  textAlign: Schema.optional(Point),
  /** Extra space after every character, in pixels: tracked-out titles and labels. */
  letterSpacing: Schema.optional(Schema.Finite),
  /** An outline around the glyphs. */
  stroke: Schema.optional(Stroke),
})
export type GlyphStyle = typeof GlyphStyle.Type

/**
 * How text in lines looks and wraps: its glyphs' style, and its lines'. It wraps at its box's
 * width, which its room gives it, or its own `width` or `maxWidth`.
 *
 * @category style
 */
export const TextStyle = Schema.Struct({
  ...GlyphStyle.fields,
  /** Distance between baselines as a multiple of `fontSize`, for text on several lines. Defaults to 1.2. */
  lineHeight: Schema.optional(Positive),
  /**
   * At most this many lines: what doesn't fit ends in "…", after shrinking to `minFontSize` when
   * it has one. `corte check` reports every cut.
   */
  maxLines: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /**
   * The smallest size it shrinks to, to fit: until no word is wider than its box, its lines are
   * no taller than its box, and it has no more than `maxLines`.
   */
  minFontSize: Schema.optional(Positive),
})
export type TextStyle = typeof TextStyle.Type

/**
 * A curve for text to run along: SVG path data, in the text's own box.
 *
 * @category geometry
 */
export const TextCurve = Schema.Struct({
  d: PathData,
  /**
   * Where along the curve the text sits, by its `textAlign` point, as a share of the curve's
   * length: 0, the default, is its start and 1 its end. Animated, the text slides along the
   * curve; what runs past either end isn't drawn.
   */
  offset: Schema.optional(Schema.Finite),
})
export type TextCurve = typeof TextCurve.Type

/**
 * How a stretch of text differs from the rest of its label: its own fill, family, size, opacity or
 * box, and how it moves once the label is laid out.
 *
 * A stretch's `translate`, `transform` and `blur` move what's drawn from where layout put it, as a
 * node's do: they come after layout, so its lines, where they break, its label's size and the text
 * after it stay where they are. The label is shaped whole, so the kerning between stretches stays,
 * and a ligature that joins letters of two stretches, as "ffi" across "of" and "fice", is drawn with
 * the first, as a browser draws it: to move each letter on its own, split by `Text.layout`'s
 * clusters, which are what's drawn. A stretch is one box wherever it lands: one that wraps moves
 * and turns as a whole, about the box of all its lines. Split a title into a stretch per letter, per
 * word or per line to move each on its own. A no-break space (U+00A0) keeps two words on one line.
 *
 * @category style
 */
export const RunStyle = Schema.Struct({
  fill: Schema.optional(Fill),
  family: Schema.optional(Schema.NonEmptyString),
  /** Fades the stretch as one layer. */
  opacity: Schema.optional(Unit),
  /** Moves the stretch from where layout put it, in pixels. */
  translate: Schema.optional(Translation),
  /**
   * Scales, slants and turns the stretch about `origin`, a point of its own box, the box of all
   * its lines: its middle by default. After its `translate`.
   */
  transform: Schema.optional(Transform),
  /** Gaussian blur over the stretch, in pixels. */
  blur: Schema.optional(Length),
  /**
   * Names its box, after layout and its own moves, for `Video.ref`: a path that underlines or
   * circles a word follows it. A stretch with an id never wraps.
   */
  id: Schema.optional(Schema.NonEmptyString),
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
 * How an image or a video clip fills its box.
 *
 * @category style
 */
export const PictureStyle = Schema.Struct({ fit: Schema.optional(Fit), sampling: Schema.optional(Sampling) })
export type PictureStyle = typeof PictureStyle.Type

/**
 * What a pixels node draws: a source the film declares, by name, and its params as data.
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
 * How finely a source's pixels are drawn, and how they're scaled to the box.
 *
 * @category style
 */
export const PixelsStyle = Schema.Struct({
  /** How finely it's drawn, as a share of the frame's pixels: 1, the default, is as sharp as the frame. */
  resolution: Schema.optional(Unit),
  sampling: Schema.optional(Sampling),
})
export type PixelsStyle = typeof PixelsStyle.Type

const FilterSchema = Schema.Struct({
  /** The name of one of corte's own filters, or of a `Pixels.filter` the film declares. */
  filter: Schema.NonEmptyString,
  /** Its params, as data its own Schema decodes when it draws. */
  params: Schema.optional(Schema.Json),
})

/** Options as params a filter holds: data, without the ones left out. */
const paramsOf = (options: { readonly [key: string]: Schema.Json | undefined }): Schema.Json =>
  Object.fromEntries(Object.entries(options).filter((entry): entry is [string, Schema.Json] => entry[1] !== undefined))

// corte's own filters, by the names every render knows them by. Each builds the data and checks
// nothing, as a node's constructor does: the filter's Schema decodes it when it draws, clamping a
// value animation took past its range, and a layer's filter that doesn't fit fails the frame with
// `Pixels.SourceError`, naming the filter and the layer.
const corteFilters = {
  /**
   * Draws the layer with only a palette's colors, as a ramp from the one its darkest pixels take to
   * the one its lightest take: two for one-bit art, four greens for a Game Boy. A shade in between
   * becomes a pattern of the two colors around it, on a grid of the layer's pixels, and a
   * half-transparent pixel becomes opaque or clear. `pattern` is `bayer2`, `bayer4` (the default)
   * or `bayer8`, ordered grids that hold still from frame to frame, or `none`, the nearest color;
   * `bias`, from -1 to 1, pushes every pixel toward the first color or the last.
   */
  Dither: (params: typeof Filters.DitherParams.Encoded): Filter => ({
    filter: "corte/Dither",
    params: paramsOf(params),
  }),
  /**
   * Adds film grain over the layer's colors, `amount` from 0 to 1, anchored to the layer's pixel
   * grid and the same for the same `seed`. `size` is how many of the layer's pixels across each
   * grain is, 2 by default (classic 35 mm film grain at 1080p; pass `1` for raw 1 px static or
   * `3`–`4` for coarser 16 mm stock). Give `seed` a new value every 2–3 frames — or use
   * `Look.grain(h.reads.time)` — instead of every frame when file size matters, since per-frame
   * noise inflates MP4 bitrate sharply.
   */
  Grain: (params: typeof Filters.GrainParams.Encoded): Filter => ({ filter: "corte/Grain", params: paramsOf(params) }),
  /** Keeps `levels` even steps of each of red, green and blue, from 2 to 256: banded, poster colors. */
  Posterize: (params: typeof Filters.PosterizeParams.Encoded): Filter => ({
    filter: "corte/Posterize",
    params: paramsOf(params),
  }),
  /**
   * Colors each pixel by how light it is, along `colors`, the darkest pixels taking the first and
   * the lightest the last: two for a duotone, a brown to a cream for sepia, a ramp of heat for a
   * thermal camera.
   */
  GradientMap: (params: typeof Filters.GradientMapParams.Encoded): Filter => ({
    filter: "corte/GradientMap",
    params: paramsOf(params),
  }),
  /**
   * Moves each pixel of the layer by a smooth noise, up to `amount` of the layer's units and most
   * by a fraction of it, so its edges waver: a line that boils, air over hot asphalt, a picture
   * under water, the grain of chalk. The noise's waves are `size` units across, with `detail` finer
   * layers of them, from 1 to 6; it's laid on the layer, so it moves and scales with it. An
   * animated `offset` makes its waves flow, as heat rises; a new `seed` is another noise, so
   * changing it a few times a second makes a line boil, as `Look.boil` does.
   */
  Displace: (params: typeof Filters.DisplaceParams.Encoded): Filter => ({
    filter: "corte/Displace",
    params: paramsOf(params),
  }),
  /**
   * Clears the layer in holes where a smooth noise falls low, `amount` of it from 0, none, to 1,
   * all of it: the specks chalk leaves on a board, a worn stamp, rust; animated from 0 to 1, the
   * layer crumbles away. A hole's edge fades across `softness`, from 0, hard, to 1, and the share
   * cleared stays `amount` at any softness. The noise is as `Displace`'s, its waves `size` of the
   * layer's units across, with `detail`, `seed` and `offset`.
   */
  Holes: (params: typeof Filters.HolesParams.Encoded): Filter => ({ filter: "corte/Holes", params: paramsOf(params) }),
}

/** A Schema whose own members are `members`, and whose others are its: `Scene.Filter.Dither` and `Scene.Filter.ast`. */
const withMembers = <S extends Schema.Top, M extends object>(schema: S, members: M): S & M => {
  Reflect.setPrototypeOf(members, schema)
  const extended = (value: M): value is M & S => Reflect.getPrototypeOf(value) === schema
  if (extended(members)) return members
  throw new TypeError("A Schema's members can't take it as their prototype")
}

/**
 * What a layer does to its pixels once they're drawn: a filter, by name, and its params as data.
 * corte's own are made with `Scene.Filter.Dither`, `Grain`, `Posterize`, `GradientMap`, `Displace`
 * and `Holes`; a film's own is a `Pixels.filter`, which makes one with its `with`. A layer's
 * `filters` run in order, each on what the one before drew. Lengths are in the layer's pixels for
 * `Dither` and `Grain`, whose cells are its pixels, and in the layer's own units for a filter that
 * says so. `Look` has them put together: `filters: Look.chalk()`.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const filters: ReadonlyArray<Scene.Filter> = [
 *   Scene.Filter.Grain({ amount: 0.1, seed: 12 }),
 *   Scene.Filter.GradientMap({ colors: ["#2B1B12", "#C9A27A", "#F4E9D8"] }),
 *   Scene.Filter.Dither({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], pattern: "bayer4" }),
 * ]
 *
 * // Air over hot asphalt, `seconds` into the film: the noise rises 40 units a second.
 * const haze = (seconds: number) =>
 *   Scene.Filter.Displace({ amount: 6, size: 60, offset: { x: 0, y: -40 * seconds } })
 * ```
 *
 * @category groups
 */
export const Filter: typeof FilterSchema & typeof corteFilters = withMembers(FilterSchema, corteFilters)
export type Filter = typeof FilterSchema.Type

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
  /** Draws each child as a separate exposure and averages their pixels in linear light before filtering. */
  composite: Schema.optional(Schema.Literal("average")),
})
export type Layer = typeof Layer.Type

// --- Nodes -----------------------------------------------------------------------------------------

// Each node is the Schema of a tagged struct, its geometry, its effects and its paint side by
// side, and is called as its constructor, as Effect UI's Canvas makes its shapes:
// `Scene.Rect({ width: 400, height: 240, fill })` adds the tag and checks nothing, so it costs what
// the literal does, and decoding the frame checks it.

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

/** What every node has: the key its view gave it, its geometry and its effects. */
const NodeFields = {
  /** The key a view gave it, which layout errors and `corte inspect` name it by. */
  key: Schema.optional(Schema.String),
  /** Identifies this node's laid-out box for `AnchorRef`s in the frame or texture. */
  id: Schema.optional(Schema.NonEmptyString),
  ...Geometry.fields,
  ...Effects.fields,
}

/** A node at a point and aligned at once: one of them would have no say. */
const placedOnce = Schema.makeFilter(
  (node: { readonly at?: unknown; readonly align?: unknown }) =>
    node.at === undefined ||
    node.align === undefined ||
    "Expected a node placed at a point (at) or aligned (align), not both: remove one",
)

const RectSchema = Schema.TaggedStruct("Rect", {
  ...NodeFields,
  ...ShapeStyle.fields,
  radius: Schema.optional(Radius),
}).check(placedOnce)

/**
 * A rect: its box, how round its corners are, and how it's painted. Without a width or a height
 * it fills its group that way, as a shape has no content to size it. Its export is its Schema and
 * its constructor, which doesn't check what it's given; decoding the frame does.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const card = Scene.Rect({ align: "center", width: 400, height: 240, radius: 24, fill: "#FFF1E8" })
 * ```
 *
 * @category nodes
 */
export const Rect: typeof RectSchema & ((fields: Omit<Rect, "_tag">) => Rect) = callable(
  RectSchema,
  (fields: Omit<Rect, "_tag">): Rect => ({ ...fields, _tag: "Rect" }),
)
export type Rect = (typeof RectSchema)["Type"]

const EllipseSchema = Schema.TaggedStruct("Ellipse", { ...NodeFields, ...ShapeStyle.fields }).check(placedOnce)

/**
 * An ellipse filling its box, a circle in a square one, and how it's painted. Built with
 * `Scene.Ellipse({ at, anchor: "center", width, height, fill })`, which doesn't check what it's
 * given.
 *
 * @category nodes
 */
export const Ellipse: typeof EllipseSchema & ((fields: Omit<Ellipse, "_tag">) => Ellipse) = callable(
  EllipseSchema,
  (fields: Omit<Ellipse, "_tag">): Ellipse => ({ ...fields, _tag: "Ellipse" }),
)
export type Ellipse = (typeof EllipseSchema)["Type"]

const PathSchema = Schema.TaggedStruct("Path", {
  ...NodeFields,
  /** Its outline, in its own box's coordinates. */
  d: PathData,
  /** The part of its coordinates its box shows, stretched to the box. */
  viewBox: Schema.optional(ViewBox),
  ...PathStyle.fields,
}).check(placedOnce)

/**
 * A path: its outline as SVG path data, in its own box, and how it's painted. Without a `viewBox`
 * its box spans from (0, 0) to its outline's far edges; with one, it's stretched to its box. Built
 * with `Scene.Path({ d, fill })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export const Path: typeof PathSchema & ((fields: Omit<Path, "_tag">) => Path) = callable(
  PathSchema,
  (fields: Omit<Path, "_tag">): Path => ({ ...fields, _tag: "Path" }),
)
export type Path = (typeof PathSchema)["Type"]

const PathPoint = Schema.Union([AnchorRef, Schema.Struct({ x: Schema.Finite, y: Schema.Finite })])
type PathPoint = typeof PathPoint.Type
const MoveTo = Schema.Tuple([Schema.Literal("M"), PathPoint])
const ArcFlag = Schema.Literals([0, 1])
const PathCommandSchema = Schema.Union([
  MoveTo,
  Schema.Tuple([Schema.Literal("L"), PathPoint]),
  Schema.Tuple([Schema.Literal("Q"), PathPoint, PathPoint]),
  Schema.Tuple([Schema.Literal("C"), PathPoint, PathPoint, PathPoint]),
  Schema.Tuple([Schema.Literal("A"), Length, Length, Schema.Finite, ArcFlag, ArcFlag, PathPoint]),
  Schema.Tuple([Schema.Literal("Z")]),
])

/**
 * A reusable step in a path built from coordinates or references to laid-out boxes.
 *
 * @category geometry
 */
export type PathCommand = typeof PathCommandSchema.Type

type CommandWith<Tag extends PathCommand[0]> = Extract<PathCommand, readonly [Tag, ...ReadonlyArray<unknown>]>

interface EllipticalArc {
  readonly to: PathPoint
  readonly radiusX: number
  readonly radiusY: number
  /** Rotation of the ellipse's axes, in degrees. Defaults to zero. */
  readonly rotationDegrees?: number
  readonly size: "small" | "large"
  readonly direction: "clockwise" | "counterclockwise"
}

/**
 * A path step's schema and unchecked constructors. Use `PathCommands` for a complete path
 * starting with `MoveTo`, or append a fragment to a path that has already started. Points are
 * in the parent group's pixels or reference another drawing's laid-out box. Numeric inputs
 * must be finite. Decoding clamps negative radii to zero.
 *
 * @category geometry
 */
export const PathCommand = Object.assign(PathCommandSchema, {
  /** Starts a new contour at `to`. */
  MoveTo: (to: PathPoint): CommandWith<"M"> => ["M", to],
  /** Draws a straight segment to `to`. */
  LineTo: (to: PathPoint): CommandWith<"L"> => ["L", to],
  /** Draws a quadratic Bézier curve with one control point. */
  QuadraticTo: ({ control, to }: { readonly control: PathPoint; readonly to: PathPoint }): CommandWith<"Q"> => [
    "Q",
    control,
    to,
  ],
  /** Draws a cubic Bézier curve with one control point at each end. */
  CubicTo: ({
    control1,
    control2,
    to,
  }: {
    readonly control1: PathPoint
    readonly control2: PathPoint
    readonly to: PathPoint
  }): CommandWith<"C"> => ["C", control1, control2, to],
  /** Draws an SVG elliptical arc to `to`, with radii in the parent group's pixels. */
  EllipticalArcTo: ({
    to,
    radiusX,
    radiusY,
    rotationDegrees = 0,
    size,
    direction,
  }: EllipticalArc): CommandWith<"A"> => [
    "A",
    radiusX,
    radiusY,
    rotationDegrees,
    size === "large" ? 1 : 0,
    direction === "clockwise" ? 1 : 0,
    to,
  ],
  /** Closes the current contour and returns its current point to the start. */
  ClosePath: (): CommandWith<"Z"> => ["Z"],
} as const)

/**
 * Absolute SVG path commands with a point object where SVG would take an `x y` pair. A point is
 * in the parent group's pixels or references a laid-out box. Start with `M`; `L`, `Q`, `C`, `A`,
 * and `Z` draw a line, quadratic, cubic, elliptical arc, and close, respectively.
 *
 * @category geometry
 */
export const PathCommands = Schema.TupleWithRest(Schema.Tuple([MoveTo]), [PathCommand])
export type PathCommands = typeof PathCommands.Type

const LinkedPathSchema = Schema.TaggedStruct("LinkedPath", {
  key: Schema.optional(Schema.String),
  commands: PathCommands,
  ...Effects.fields,
  ...PathStyle.fields,
})

/**
 * A path whose points are evaluated after layout in its group's coordinates. It takes no space
 * in that group's layout. Its paint and effects use the box of the resolved path.
 *
 * @category nodes
 */
export const LinkedPath: typeof LinkedPathSchema & ((fields: Omit<LinkedPath, "_tag">) => LinkedPath) = callable(
  LinkedPathSchema,
  (fields: Omit<LinkedPath, "_tag">): LinkedPath => ({ ...fields, _tag: "LinkedPath" }),
)
export type LinkedPath = (typeof LinkedPathSchema)["Type"]

const TextSchema = Schema.TaggedStruct("Text", {
  ...NodeFields,
  ...TextStyle.fields,
  /** The whole text; `\n` starts a line. */
  text: PlainText,
  /** When present, split `text` into stretches in styles of their own. */
  runs: Schema.optional(Schema.NonEmptyArray(Run)),
}).check(placedOnce)

/**
 * Text in lines, wrapped at its box's width and laid out from the declared fonts' metrics. Its box
 * is as big as its lines, and its first line's baseline is its `"baseline"` anchor. Decoding gives
 * text without a size or a fill 16 pixels and black; built with its constructor, which doesn't
 * decode, it needs both:
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const title = Scene.Text({ align: "center", fontSize: 96, fill: "#FFFFFF", text: "Hola" })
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
  ...NodeFields,
  ...GlyphStyle.fields,
  /** The curve it runs along, in its own box. */
  path: TextCurve,
  text: PlainText,
}).check(placedOnce)

/**
 * Text along a curve, in one line and one style: an arched title, a name that follows a road. It
 * runs the way the curve is drawn, so reversing the path sets it on the curve's other side. Its box
 * is the curve's, as a path's is. As `Text`, its constructor needs a size and a fill.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const arch = Scene.TextPath({
 *   path: { d: "M 200 400 Q 600 100 1000 400", offset: 0.5 },
 *   textAlign: "center",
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

const ImageSchema = Schema.TaggedStruct("Image", { ...NodeFields, asset: AssetId, ...PictureStyle.fields }).check(
  placedOnce,
)

/**
 * A declared image, and how it fills its box. Without a size it's its natural size, scaled down
 * into its room; with one side, the other follows its aspect. Built with `Scene.Image({ asset })`,
 * which doesn't check what it's given.
 *
 * @category nodes
 */
export const Image: typeof ImageSchema & ((fields: Omit<Image, "_tag">) => Image) = callable(
  ImageSchema,
  (fields: Omit<Image, "_tag">): Image => ({ ...fields, _tag: "Image" }),
)
export type Image = (typeof ImageSchema)["Type"]

const VideoSchema = Schema.TaggedStruct("Video", {
  ...NodeFields,
  asset: AssetId,
  /** Seconds into the video: `frame / fps` plays it from the start. Past its end, the last frame holds. */
  time: Length,
  ...PictureStyle.fields,
}).check(placedOnce)

/**
 * One frame of a declared video, at `time` seconds in, and how it fills its box, sized as an
 * image is. Built with `Scene.Video({ asset, time })`, which doesn't check what it's given.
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

interface NodeOf extends Geometry, Effects {
  readonly key?: string | undefined
  readonly id?: string | undefined
}

interface GroupOf<Child> extends NodeOf, ShapeStyle {
  readonly _tag: "Group"
  readonly anchorScope?: "isolated" | "inherit" | undefined
  readonly layout?: Layout | undefined
  readonly radius?: Radius | undefined
  readonly mask?: ReadonlyArray<Child> | undefined
  readonly layer?: Layer | undefined
  readonly children: ReadonlyArray<Child>
}

/**
 * Nodes drawn together, placed as its `layout` says, over each other when it says nothing, and
 * moved, faded, clipped or filtered as one. Its box can be painted behind its children, as a
 * card's. Built with `Scene.Group({ children })`, which doesn't check what it's given; a frame's
 * root is one, and gets the frame's size.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const card = Scene.Group({
 *   layout: { direction: "column", gap: 8, padding: 32 },
 *   fill: "#FF004D",
 *   radius: 24,
 *   align: "center",
 *   children: [
 *     Scene.Text({ fontSize: 48, fill: "#FFFFFF", text: "NEW" }),
 *     Scene.Text({ fontSize: 24, fill: "#FFFFFF", text: "this week" }),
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
 * on a screen in a 3D world. Its children are laid out in those pixels, as a frame's root is.
 *
 * @category nodes
 */
export interface PixelsInput<Child = Node> {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly children: ReadonlyArray<Child>
}

/**
 * One copy, centered at (x, y) in the batch's local coordinates. A point can keep its
 * id and tangent for inspection. Only rotation turns the copy. Scale is uniform, rotation clockwise in degrees. Tint multiplies
 * the texture's colors, white by default. Omit texture when there is just one.
 *
 * @category models
 */
export const Placement = Schema.Struct({
  ...Translation.fields,
  id: Schema.optional(Schema.Natural),
  tangent: Schema.optional(Translation),
  texture: Schema.optional(Schema.NonEmptyString),
  scale: Schema.optional(Schema.Finite),
  rotation: Schema.optional(Schema.Finite),
  opacity: Schema.optional(Unit),
  tint: Schema.optional(Color),
})
export type Placement = typeof Placement.Type

/** Sampling of each texture and how copies blend with each other, in placement order. @category style */
export const InstancesStyle = Schema.Struct({
  sampling: Schema.optional(Sampling),
  blendCopies: Schema.optional(BlendMode),
})
export type InstancesStyle = typeof InstancesStyle.Type

interface InstancesOf<Child> extends NodeOf, InstancesStyle {
  readonly _tag: "Instances"
  readonly inputs: readonly [PixelsInput<Child>, ...Array<PixelsInput<Child>>]
  readonly placements: ReadonlyArray<Placement>
}

/**
 * A batch of texture copies in one box, clipped to that box. Each input is drawn once at its
 * own size. Copies share its pixels. The batch's opacity and blend apply to the result as a whole.
 * Empty placements draw nothing. Built with `Scene.Instances({ inputs, placements })`.
 *
 * @category nodes
 */
export type Instances = InstancesOf<Node>

interface PixelsOf<Child> extends NodeOf, PixelsSource, PixelsStyle {
  readonly _tag: "Pixels"
  readonly inputs?: ReadonlyArray<PixelsInput<Child>> | undefined
}

/**
 * Pixels drawn by code: a source the film declares in `assets.sources`, given `params` as
 * data, fills its box, which fills its group when it has no size, as a shape's does. It's drawn
 * with as many pixels as the frame shows the box with, or a `resolution` share of them, like a
 * layer. Built with `Scene.Pixels({ source })`, which doesn't check what it's given.
 *
 * @category nodes
 */
export type Pixels = PixelsOf<Node>

/**
 * Anything a frame draws: a group, a shape, text, a picture or pixels. Tell one from another by its
 * `_tag`, with a `switch`, `Node.match` or `Node.isAnyOf`:
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const describe = Scene.Node.match({
 *   Group: ({ children }) => `a group of ${children.length}`,
 *   Rect: () => "a rect",
 *   Ellipse: () => "an ellipse",
 *   Path: () => "a path",
 *   LinkedPath: () => "a path resolved after layout",
 *   Text: ({ text }) => `the text ${text}`,
 *   TextPath: ({ text }) => `the text ${text} along a curve`,
 *   Image: ({ asset }) => `the image ${asset}`,
 *   Video: ({ asset }) => `the video ${asset}`,
 *   Instances: ({ placements }) => `${placements.length} copies`,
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
export type Node = Group | Rect | Ellipse | Path | LinkedPath | Text | TextPath | Image | Video | Pixels | Instances
type EncodedNode =
  | GroupOf<EncodedNode>
  | PixelsOf<EncodedNode>
  | InstancesOf<EncodedNode>
  | (typeof RectSchema)["Encoded"]
  | (typeof EllipseSchema)["Encoded"]
  | (typeof PathSchema)["Encoded"]
  | (typeof LinkedPathSchema)["Encoded"]
  | (typeof TextSchema)["Encoded"]
  | (typeof TextPathSchema)["Encoded"]
  | (typeof ImageSchema)["Encoded"]
  | (typeof VideoSchema)["Encoded"]

const Child = Schema.suspend((): Schema.Codec<Node, EncodedNode> => Node)

const Texture = Schema.Struct({
  name: Schema.NonEmptyString,
  width: Dimension,
  height: Dimension,
  children: Schema.Array(Child),
})

const InstancesSchema = Schema.TaggedStruct("Instances", {
  ...NodeFields,
  ...InstancesStyle.fields,
  inputs: Schema.NonEmptyArray(Texture),
  placements: Schema.Array(Placement),
}).check(
  placedOnce,
  Schema.makeFilter(({ inputs, placements }) => {
    const names = new Set<string>()
    for (const input of inputs) {
      if (names.has(input.name)) return `Each texture in a batch needs its own name, got "${input.name}" twice`
      names.add(input.name)
    }
    for (const [index, { texture }] of placements.entries()) {
      if (texture === undefined ? names.size !== 1 : !names.has(texture)) {
        return `Placement ${index} needs a texture from ${[...names].join(", ")}, got ${String(texture)}`
      }
    }
    return true
  }),
)

export const Instances: typeof InstancesSchema & ((fields: Omit<Instances, "_tag">) => Instances) = callable(
  InstancesSchema,
  (fields: Omit<Instances, "_tag">): Instances => ({ ...fields, _tag: "Instances" }),
)

const PixelsSchema = Schema.TaggedStruct("Pixels", {
  ...NodeFields,
  ...PixelsSource.fields,
  ...PixelsStyle.fields,
  inputs: Schema.optional(Schema.Array(Texture)),
}).check(placedOnce)

export const Pixels: typeof PixelsSchema & ((fields: Omit<Pixels, "_tag">) => Pixels) = callable(
  PixelsSchema,
  (fields: Omit<Pixels, "_tag">): Pixels => ({ ...fields, _tag: "Pixels" }),
)

const GroupSchema = Schema.TaggedStruct("Group", {
  ...NodeFields,
  /** `isolated` keeps its contents' IDs private. `inherit` also lets its drawing look up IDs in the enclosing scope. */
  anchorScope: Schema.optional(Schema.Literals(["isolated", "inherit"])),
  /** How it places its children: over each other when it has none. */
  layout: Schema.optional(Layout),
  ...ShapeStyle.fields,
  radius: Schema.optional(Radius),
  /** Shows the children only where these nodes draw, through their alpha: soft reveals and cutouts. */
  mask: Schema.optional(Schema.Array(Child)),
  /** Draws the children to pixels of their own first: at a lower resolution, pixelated, … */
  layer: Schema.optional(Layer),
  children: Schema.Array(Child),
}).check(placedOnce)

export const Group: typeof GroupSchema & ((fields: Omit<Group, "_tag">) => Group) = callable(
  GroupSchema,
  (fields: Omit<Group, "_tag">): Group => ({ ...fields, _tag: "Group" }),
)

// The types written out above are their Schemas' exactly: a field added to one and not the other
// fails here.
type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const groupIsItsSchema: Equals<Group, (typeof GroupSchema)["Type"]> = true
const pixelsIsItsSchema: Equals<Pixels, (typeof PixelsSchema)["Type"]> = true
const instancesIsItsSchema: Equals<Instances, (typeof InstancesSchema)["Type"]> = true
void [groupIsItsSchema, pixelsIsItsSchema, instancesIsItsSchema]

// A node with a tag no node has fails with the tags it could have; one with a tag a node has fails
// with what's wrong in it.
export const Node = Schema.Union([
  GroupSchema,
  RectSchema,
  EllipseSchema,
  PathSchema,
  LinkedPathSchema,
  TextSchema,
  TextPathSchema,
  ImageSchema,
  VideoSchema,
  PixelsSchema,
  InstancesSchema,
])
  .annotate({
    expected:
      "a node, whose _tag is Group, Rect, Ellipse, Path, LinkedPath, Text, TextPath, Image, Video, Pixels or Instances",
  })
  .pipe(
    sameByTag({
      Group: GroupSchema,
      Rect: RectSchema,
      Ellipse: EllipseSchema,
      Path: PathSchema,
      LinkedPath: LinkedPathSchema,
      Text: TextSchema,
      TextPath: TextPathSchema,
      Image: ImageSchema,
      Video: VideoSchema,
      Pixels: PixelsSchema,
      Instances: InstancesSchema,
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

const Version = Schema.Literal(3).annotate({
  message: "This frame is of another version of the Scene IR than corte draws, 3: build it again with this corte",
})

const FrameSchema = Schema.Struct({ version: Version, ...Viewport.fields, root: GroupCodec })

/**
 * One frame of a scene: its size, and the group at its root, which gets that size, in version 3
 * of the Scene IR. Built with `Scene.Frame({ width, height, root })`, which fills in the version
 * and checks nothing; `Scene.decode` checks it.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const frame = Scene.Frame({
 *   width: 1920,
 *   height: 1080,
 *   root: Scene.Group({ fill: "#000000", children: [] }),
 * })
 * ```
 *
 * @category frames
 */
export const Frame: typeof FrameSchema & ((fields: Omit<Frame, "version">) => Frame) = callable(
  FrameSchema,
  (fields: Omit<Frame, "version">): Frame => ({ ...fields, version: 3 }),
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
