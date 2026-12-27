import * as PlaybackId from "./film/playback-id.ts"
import { AssetId } from "@corte/assets/internal/files"
import { ImagePoint } from "@corte/assets/internal/images"
import * as Steps from "@corte/shapes/Commands"
import * as Deform from "./deform.ts"
import * as Copies from "./scene/instances.ts"
import * as Effect from "effect/Effect"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Animation from "./animation.ts"
import * as Css from "./scene/color.ts"
import * as Decoded from "./scene/decoded.ts"
import * as SvgPath from "@corte/shapes/SvgPath"
import * as Quick from "./internal/quick.ts"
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
 * A CSS color such as `tomato`, `#F0D8`, `rgba(255, 0, 0, 0.5)`, `rgb(255 0 0 / 50%)`,
 * `oklch(70% 0.15 200)` or `transparent`. Decodes to sRGB `#RRGGBB`, with a trailing
 * alpha byte (`#RRGGBBAA`) for translucent colors. Colors outside sRGB keep their
 * lightness and hue as chroma comes down to fit. A paint's opacity multiplies its alpha.
 *
 * @category style
 */
export const Color = Css.Color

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

const absent = Schema.optionalKey(Schema.Never)

/**
 * A point of a box in its own coordinates: `{ x, y }`, each in pixels or a share of the box.
 *
 * @category layout
 */
export const Position = Schema.Struct({ _tag: absent, x: Coordinate, y: Coordinate })
export type Position = typeof Position.Type

/**
 * Where along an axis: its start (left or top), its middle, or its end (right or bottom).
 *
 * @category layout
 */
export const Point = Schema.Literals(["start", "center", "end"])
export type Point = typeof Point.Type

/**
 * The edges of a nonempty rectangle in pixels, as `corte find` reports them. In `ref.region(rect)`
 * they're in the original picture; in `Camera.fixed(rect)` they're in the camera's layout.
 *
 * @category layout
 */
export const Region = Schema.Struct({
  left: Schema.Finite,
  top: Schema.Finite,
  right: Schema.Finite,
  bottom: Schema.Finite,
}).check(
  Schema.makeFilter(
    ({ left, top, right, bottom }) => (left < right && top < bottom) || "A region needs left < right and top < bottom",
  ),
)
export type Region = typeof Region.Type

/**
 * A point on the laid-out box of a node identified within the frame or texture, or a point the
 * picture it draws declares, by name. The point moves with the node and the groups around it. A
 * percentage is relative to that node's own box.
 *
 * @category layout
 */
export const AnchorRef = Schema.TaggedStruct("AnchorRef", {
  x: absent,
  y: absent,
  id: Schema.NonEmptyString,
  /** A point of the box, by axis, or the name of one the image declares. */
  point: Schema.Union([
    Schema.Struct({ x: Schema.Union([Point, Percent]), y: Schema.Union([Point, Percent]) }),
    Schema.NonEmptyString,
  ]),
  /** Relative to the fitted picture instead of the layout box. */
  region: Schema.optionalKey(Schema.Union([Schema.Literal("picture"), Region])),
  /** Moves the point in the target box's axes, in pixels, before applying its transforms. */
  offset: Schema.optionalKey(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
})
export type AnchorRef = typeof AnchorRef.Type

/**
 * A local or referenced point shifted in pixels of the picture it's drawn in, after every camera,
 * transform and deformation. Build one with `Video.offset(point, { space: "picture", … })`. Layout
 * brings the result back to the receiving drawing's axes.
 *
 * @category layout
 */
export const PictureOffset = Schema.TaggedStruct("PictureOffset", {
  x: absent,
  y: absent,
  point: Schema.Union([AnchorRef, Position]),
  by: Steps.Point,
})
export type PictureOffset = typeof PictureOffset.Type

/**
 * A position in a drawing, a reference to another drawing, or either shifted in the picture.
 * A percentage is relative to the receiving box, or to the named drawing for a reference.
 *
 * @category layout
 */
export const DrawingPoint = Schema.Union([Position, AnchorRef, PictureOffset])
export type DrawingPoint = typeof DrawingPoint.Type

/**
 * Four corners in drawing order, starting at the top left. Resolve them after layout,
 * including the drawing's transforms, for framing and annotation alike.
 *
 * @category layout
 */
export const AnchorBox = Schema.Struct({ corners: Schema.Tuple([AnchorRef, AnchorRef, AnchorRef, AnchorRef]) })
export type AnchorBox = typeof AnchorBox.Type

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
  /** Turns it, in degrees, clockwise, about `origin`. */
  rotation: Schema.optional(Schema.Finite),
  /** The point of its box it turns and scales about: its `anchor` when it has one, else its middle, as CSS's `transform-origin`. */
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

// Try the matrix first. Every part is optional, so a JSON codec can otherwise discard
// a nested picture's fit matrix as an unknown field and return an empty transform.
/**
 * How a node is mapped after layout, after its `translate`: by parts, or as a matrix.
 *
 * It has no tag, unlike a node: a view writes a transform on nearly every node it animates,
 * `{ scale, rotation }`, the two shapes share no key, and decoding rejects a value that mixes them.
 *
 * @category effects
 */
export const Transform = Schema.Union([Matrix, TransformParts])
export type Transform = typeof Transform.Type

const Stop = Schema.Struct({ offset: Unit, color: Color, opacity: Schema.optional(Unit) })

/**
 * How colors are mixed between two stops of a gradient or `Filters.GradientMap`, in the words of
 * CSS Color 4's `in …`. Alpha is premultiplied in each, as CSS mixes, so a stop fading to
 * `transparent` adds no color of its own. Left out, it's `"oklab"`, as CSS mixes by default and as
 * `Scene.colorInterpolator("oklab")` mixes: red to blue passes `#8C53A2` halfway, evenly bright.
 *
 * - `"oklch"` keeps the colors' chroma and turns their hue the shorter way round: red to blue
 *   passes a vivid magenta. `"oklch longer hue"` turns the long way, through the rainbow, and
 *   `"oklch increasing hue"` or `"oklch decreasing hue"` always one way round, as CSS's.
 * - `"srgb"` mixes the encoded values, as most design tools do: red to blue passes `#800080`. A
 *   browser mixes a CSS gradient of hex, `rgb()` or named colors this way too, though corte
 *   reads every color the same however it's written, so copy such a gradient with `"srgb"`.
 * - `"srgb-linear"` mixes light, as two lamps add up: brighter in the middle.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const rainbow = Scene.Paint.Linear({
 *   from: { x: 0, y: 0 },
 *   to: { x: "100%", y: 0 },
 *   interpolation: "oklch longer hue",
 *   stops: [
 *     { offset: 0, color: "#FF3B3B" },
 *     { offset: 1, color: "#B53BFF" },
 *   ],
 * })
 * ```
 *
 * @category style
 */
export const ColorInterpolation = Schema.Literals(Css.interpolations)
export type ColorInterpolation = typeof ColorInterpolation.Type

/**
 * The color `share` of the way between two colors, mixed as `interpolation` says: what a gradient
 * with that `interpolation` shows at the same share, so a keyframed color and a gradient between
 * the same colors agree. Alpha is premultiplied, and a share past 0 or 1, as an easing that
 * overshoots gives, goes on past the end. It returns `#RRGGBB`, or `#RRGGBBAA` when translucent,
 * clamped into sRGB.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const mix = Scene.colorInterpolator("oklab")
 * const dusk = mix("#1D2B53", "#FF77A8", 0.4)
 * const steps = [0, 0.25, 0.5, 0.75, 1].map((share) => mix("#1D2B53", "#FF77A8", share))
 * ```
 *
 * @category style
 */
export const colorInterpolator =
  (interpolation: ColorInterpolation) =>
  (from: string, to: string, share: number): string =>
    Css.mix(from, to, share, interpolation)

/**
 * A gradient's stops: an array, so stops worked out in a loop need no tuple, and at least one,
 * which decoding checks.
 */
const Stops = Schema.Array(Stop).check(Schema.isMinLength(1))

type TileChildren = ReadonlyArray<Node>
type EncodedTileChildren = ReadonlyArray<EncodedNode>
const tileChildren: Schema.Codec<TileChildren, EncodedTileChildren> = Schema.suspend(() => Schema.Array(Node))

const Repeat = Coordinate.check(
  Schema.makeFilter((n) => (typeof n === "number" ? n : shareOf(n)) > 0 || "A pattern repeat must be positive"),
)
const PaintCases = taggedEnum(
  {
    Linear: { from: Position, to: Position, stops: Stops, interpolation: Schema.optional(ColorInterpolation) },
    Radial: {
      center: Position,
      radius: Length,
      /** Vertical radius for an elliptical gradient, such as a vignette on a wide frame. */
      radiusY: Schema.optional(Length),
      stops: Stops,
      interpolation: Schema.optional(ColorInterpolation),
    },
    Conic: {
      center: Position,
      angle: Schema.optional(Schema.Finite),
      stops: Stops,
      interpolation: Schema.optional(ColorInterpolation),
    },
    Pattern: {
      width: Dimension,
      height: Dimension,
      transform: Schema.optional(Transform),
      repeat: Schema.optional(Schema.Struct({ width: Repeat, height: Repeat })),
      children: tileChildren,
    },
  },
  "a Linear, Radial or Conic gradient, or a Pattern",
)
/**
 * A color, gradient or repeating drawing for a fill or a stroke. Positions are local to the
 * painted box by default. Conic starts on the right and turns clockwise by `angle` degrees.
 * A pattern lays its children out once in its tile, then transforms the repeating plane.
 * Its repeat size defaults to the tile size. Percentages use the paint space, so a repeat
 * height of `"100%"` in stroke space fits one tile across the pen, even as it tapers.
 * In a view use `h.pattern.geometry({ width, height }).children(...)`.
 *
 * ```ts
 * import { Scene } from "corte-video"
 *
 * const sky = Scene.Paint.Linear({
 *   from: { x: 0, y: 0 },
 *   to: { x: 0, y: "100%" },
 *   stops: [
 *     { offset: 0, color: "#1D2B53" },
 *     { offset: 1, color: "#FF77A8" },
 *   ],
 * })
 * const vignette: Scene.Paint = {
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
export const Paint = Object.assign(Schema.Union([Color, PaintCases]), {
  is: PaintCases.is,
  Linear: PaintCases.Linear,
  Radial: PaintCases.Radial,
  Conic: PaintCases.Conic,
  Pattern: PaintCases.Pattern,
})
export type Paint = typeof Paint.Type

/**
 * The geometry shared by `Path.outline` and a painted stroke. Width is a constant in pixels or
 * a track of [fraction of total length, width] points, with optional easing. A range reveals
 * part of the original stroke without restarting its profile, paint or dash phase.
 *
 * @category geometry
 */
export const StrokeGeometry = Schema.Struct({
  /**
   * How wide, in pixels: a number, or a track of `[fraction of the length, width]` points for a
   * pen whose pressure changes along it, `[[0, 0], [0.4, 28], [1, 2]]`, each point with an easing
   * if it likes.
   */
  width: Schema.Union([
    Length,
    Animation.Track(Schema.Finite).check(
      Schema.makeFilter(
        (track) =>
          track.every(([at]) => at >= 0 && at <= 1) || "Stroke width positions are fractions of length from 0 to 1",
      ),
    ),
  ]),
  /**
   * The part of it drawn, as fractions of its length: `{ from: 0, to: progress }` draws it on
   * without measuring it, keeping its width profile, paint and dashes where they are.
   */
  range: Schema.optional(Schema.Struct({ from: Unit, to: Unit })),
  /** How its open ends look: `butt`, the default, `round` or `square`. */
  cap: Schema.optional(Schema.Literals(["butt", "round", "square"])),
  /** How its corners look: `miter`, the default, `round` or `bevel`. */
  join: Schema.optional(Schema.Literals(["miter", "round", "bevel"])),
  /** How far a miter join can extend, as a multiple of the stroke width. Defaults to 4. */
  miterLimit: Schema.optional(
    Schema.Finite.pipe(
      Schema.decodeTo(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)), clampTo(1, Number.POSITIVE_INFINITY)),
    ),
  ),
  /** Dash and gap lengths, repeated along the stroke: `[12, 8]`. */
  dash: Schema.optional(
    Schema.Array(Length).check(
      Schema.isMinLength(1),
      Schema.makeFilter((dash) => dash.some((value) => value > 0) || "A dash pattern needs a positive length"),
    ),
  ),
  /**
   * Where the dash pattern starts, in pixels. Animate it to move the dashes.
   * Use `range` to draw a stroke on without measuring it.
   */
  dashOffset: Schema.optional(Schema.Finite),
})
export type StrokeGeometry = typeof StrokeGeometry.Type

/**
 * Paint an outline. In `"box"` space (the default), paint uses the same coordinates as fill.
 * In `"stroke"` space x follows the entire path and y runs across its width, from left to
 * right in the drawing direction. A dash or a range leaves these coordinates in place.
 *
 * @category style
 */
export const Stroke = Schema.Struct({
  ...StrokeGeometry.fields,
  /** What it's painted with: a CSS color, a `Scene.Paint` gradient, or an `h.pattern`. */
  paint: Paint,
  /**
   * Where the paint's coordinates run: `"box"`, the default, as the fill's; `"stroke"`, x along the
   * whole path and y across its width, for a gradient that runs along the line.
   */
  paintSpace: Schema.optional(Schema.Literals(["box", "stroke"])),
  /** Fades the stroke alone, times its paint's own alpha. */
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
 * Which point of a node sits where it's pinned, and turns and scales it unless its `origin` says
 * another: a point both ways, or each axis apart, as a word, pixels or a share of its own box,
 * where down also takes the first line's baseline (`"baseline"`) or the last's
 * (`"lastBaseline"`). An axis left out is the point it's aligned to, so `align: "center"` centers
 * it, or its start when it's pinned `at` a point. A `Video.ref(id).point(…)` of the node itself or
 * of a drawing inside it pins it by that point, as it's drawn: a wrist of the glove it draws.
 *
 * @category layout
 */
export const Anchor = Schema.Union([
  Point,
  AnchorRef,
  Schema.Struct({
    _tag: absent,
    x: Schema.optional(Schema.Union([Point, Coordinate])),
    y: Schema.optional(Schema.Union([Point, Coordinate, Schema.Literals(["baseline", "lastBaseline"])])),
  }),
])
export type Anchor = typeof Anchor.Type

/**
 * How much of the turn and the scale of the point it's pinned at it takes, each from 0, none, to 1,
 * all: a hat on a head that tilts, a foot on a lamp that swings. It turns so its anchor faces
 * the way that point faces, about its anchor, over its own transform; and with `scale` its size
 * is in the pixels of the space the point is in: a picture's own for a point it declares, the
 * drawing's box for a point of the box. An animated weight takes a piece on and lets it go.
 *
 * @category layout
 */
export const Inherit = Schema.Struct({
  rotation: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  scale: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
})
export type Inherit = typeof Inherit.Type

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
 * (`at`), or by its `anchor` to the `align` point of the inside. A reference or frame offset positions the node
 * after layout and keeps it out of the group's sizing and spacing.
 *
 * @category layout
 */
export const Geometry = Schema.Struct({
  /** A point in the group's inside or on another node, where this node's `anchor` sits. */
  at: Schema.optional(DrawingPoint),
  /**
   * Where its group places it, over the group's own `align`, axis by axis. A group's layout has an
   * `align` of its own, for its children.
   */
  align: Schema.optional(Align),
  /**
   * Which point of it sits at `at`, or at its `align` point when it's pinned there: a word,
   * pixels or a share of its own box, or a `Video.ref` point of itself or of a drawing inside it.
   * It turns and scales about it too, unless its `origin` says another.
   */
  anchor: Schema.optional(Anchor),
  /** How much of the turn and the scale of the point it's pinned `at` it takes, each 0 to 1. */
  inherit: Schema.optional(Inherit),
  /**
   * How wide: pixels, a share of its group's inside (`"50%"`), or `"fill"`, all its group gives
   * it. Without one, a label or a group is as wide as what it holds, unless its group gives it a
   * width, and a shape fills its group. `corte check` reports `layout_missing_size` with the
   * `axis` when a painted box has nothing to size it.
   */
  width: Schema.optional(Extent),
  /** How tall, as `width` is wide. */
  height: Schema.optional(Extent),
  /** The least it may be across, in pixels, whatever its width says. */
  minWidth: Schema.optional(Length),
  /** The least it may be down, in pixels. */
  minHeight: Schema.optional(Length),
  /** The most it may be across, in pixels: a label wraps at it. */
  maxWidth: Schema.optional(Length),
  /** The most it may be down, in pixels. */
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

// A bare box is a target already. Exclude the other branches' keys so a mix of two
// instructions is rejected in a view, before the strict scene decoder sees it.
const Subject = Schema.Union([
  Schema.Struct({ ...AnchorBox.fields, fixed: absent, fit: absent, padding: absent }),
  Schema.Struct({ fixed: Region, corners: absent, fit: absent, padding: absent }),
])

/**
 * A live box to follow or a fixed rectangle in the camera's own coordinates, optionally
 * fitted inside margins in the viewport.
 *
 * @category layout
 */
export const FrameTarget = Schema.Union([
  Subject,
  Schema.Struct({ fit: Subject, padding: Padding, fixed: absent, corners: absent }),
])
export type FrameTarget = typeof FrameTarget.Type

/**
 * What the camera fits on one frame. During a move, pan and zoom progress are eased
 * independently and may overshoot. An anchor makes pan track that target's center on screen.
 * Only targets this frame needs have to be drawn.
 *
 * @category layout
 */
export const Framing = Schema.Union([
  Schema.TaggedStruct("Hold", { target: FrameTarget }),
  Schema.TaggedStruct("Move", {
    from: FrameTarget,
    to: FrameTarget,
    panProgress: Schema.Finite,
    zoomProgress: Schema.Finite,
    anchor: Schema.optional(Schema.Literals(["from", "to"])),
  }),
])
export type Framing = typeof Framing.Type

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
  /** Space between its children, and with `wrap` between its lines, `{ x, y }`, in pixels. */
  gap: Schema.optional(Gap),
  /**
   * Where it places its children across; where the row itself goes is its geometry's `align`.
   * `"baseline"` lines up their first lines of text.
   */
  align: Schema.optional(Schema.Literals(["start", "center", "end", "baseline"])),
  /** How it spreads its children along: `start`, `center`, `end`, `between`, `around` or `evenly`. */
  justify: Schema.optional(Justify),
  /** Space inside its box, around its children, in pixels. */
  padding: Schema.optional(Padding),
  /** Start a new line with a child that doesn't fit, rather than squeezing it. */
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
  /** Space between its children, in pixels. */
  gap: Schema.optional(Gap),
  /** Where it places its children across; where the column itself goes is its geometry's `align`. */
  align: Schema.optional(Point),
  /** How it spreads its children down: `start`, `center`, `end`, `between`, `around` or `evenly`. */
  justify: Schema.optional(Justify),
  /** Space inside its box, around its children, in pixels. */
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
  /** Space inside its box, around its children, in pixels: a caption held 64 pixels off the edge. */
  padding: Schema.optional(Padding),
  /** `"expand"` gives each child without an `align` of its own the whole inside: how a parent makes a component fill. */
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
  /** How many columns: a count, `{ min: 560 }` for as many as fit that wide, or each one's width. */
  columns: Columns,
  /** Space between cells, `{ x, y }`, in pixels. */
  gap: Schema.optional(Gap),
  /** Where it places each child in its cell; where the grid itself goes is its geometry's `align`. */
  align: Schema.optional(Align),
  /** Space inside its box, around its cells, in pixels. */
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
  /**
   * Moves it `{ x, y }` pixels from where layout put it, children and all, without moving its
   * siblings: how a card in a grid slides in.
   */
  translate: Schema.optional(Translation),
  /**
   * Scales, slants and turns it after its `translate`: `{ scale, scaleX, scaleY, skewX, skewY,
   * rotation, origin }`, in degrees, clockwise, about its `anchor` when it has one, else its
   * middle; or `{ matrix }`. Its
   * siblings stay where they are.
   */
  transform: Schema.optional(Transform),
  /** What of it is drawn: `"box"`, its own box with its radius, a rectangle in it, or `{ d }`, a path. */
  clip: Schema.optional(Clip),
  /** Gaussian blur over the whole node, in pixels. */
  blur: Schema.optional(Length),
  /** A drop shadow of everything it draws: `{ x, y, blur, color, opacity }`. */
  shadow: Schema.optional(Shadow),
  /** How it mixes with what's under it, as CSS's `mix-blend-mode`: `"multiply"`, `"screen"`, … */
  blend: Schema.optional(BlendMode),
  /** Every color it draws, adjusted as CSS filters do: `{ saturate, brightness, contrast, hueRotate }`. */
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
  /**
   * What the inside is painted with: a CSS color, alpha included (`#RRGGBBAA`,
   * `rgb(0 0 0 / 50%)`, `oklch(70% 0.15 200 / 50%)`, `transparent`), a `Scene.Paint` gradient
   * (`Scene.Paint.Linear({ from, to, stops })`, `Radial`, `Conic`), or an `h.pattern`. Omit to
   * leave the inside unpainted.
   */
  fill: Schema.optional(Paint),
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
  fill: Paint,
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
  /** Its size, in pixels: 16 by default, as in CSS, which is small in a frame. */
  fontSize: Length.pipe(Schema.withDecodingDefaultType(Effect.succeed(16))),
  /** What its glyphs are painted with, as a shape's fill: black by default, as in CSS. */
  fill: Paint.pipe(Schema.withDecodingDefaultType(Effect.succeed<Paint>("#000000"))),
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
  /** Its own paint, over its label's. */
  fill: Schema.optional(Paint),
  /** A font key declared in the film assets: a view gives `font`, a face, instead. */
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

export { AssetId }

/**
 * How a picture fills its box: whole and centered (`contain`, the default), cropped to cover it, or
 * stretched.
 *
 * @category style
 */
export const Fit = Schema.Literals(["contain", "cover", "fill"])
export type Fit = typeof Fit.Type

const VideoReference = Schema.Struct({
  asset: AssetId,
  /** Seconds into the video. Past its end, the last frame holds. */
  time: Length,
  /** The placement in this cut when drawn with h.video.clip. */
  playback: Schema.optionalKey(PlaybackId.Picture),
})

const NestedPicture = Schema.Struct({
  width: Dimension,
  height: Dimension,
  fit: Fit,
  /** The reference replaced by this group's children. Their placements are local to the nested cut. */
  reference: Schema.optionalKey(VideoReference),
})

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
export const PictureStyle = Schema.Struct({
  /** How it fills its box: `contain`, the default, whole and centered; `cover`, cropped; or `fill`, stretched. */
  fit: Schema.optional(Fit),
  /** How its pixels scale: `smooth`, the default, or `pixelated`, hard squares, for pixel art. */
  sampling: Schema.optional(Sampling),
})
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
  /** How its pixels scale to its box: `smooth`, the default, or `pixelated`. */
  sampling: Schema.optional(Sampling),
})
export type PixelsStyle = typeof PixelsStyle.Type

const FilterSchema = Schema.Struct({
  /** The name of one of corte's own filters, or of a `Pixels.filter` the film declares. */
  filter: Schema.NonEmptyString,
  /** Its params, as data its own Schema decodes when it draws. */
  params: Schema.optional(Schema.Json),
})

/**
 * What a layer does to its pixels once they're drawn: a filter, by name, and its params as data.
 * Call `.with(params)` on a filter from `Filters` or on one made with `Pixels.filter`. A layer's
 * `filters` run in order, each on what the one before drew. Lengths are in the layer's pixels for
 * `Dither` and `Grain`, whose cells are its pixels, and in the layer's own units for a filter that
 * says so. `Look` has them put together: `filters: Look.chalk()`.
 *
 * ```ts
 * import { Filters, Scene } from "corte-video"
 *
 * const filters: ReadonlyArray<Scene.Filter> = [
 *   Filters.Grain.with({ amount: 0.1, seed: 12 }),
 *   Filters.GradientMap.with({ colors: ["#2B1B12", "#C9A27A", "#F4E9D8"] }),
 *   Filters.Dither.with({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], pattern: "bayer4" }),
 * ]
 *
 * // Air over hot asphalt, `seconds` into the film: the noise rises 40 units a second.
 * const haze = (seconds: number) =>
 *   Filters.Displace.with({ amount: 6, size: 60, offset: { x: 0, y: -40 * seconds } })
 * ```
 *
 * @category groups
 */
export const Filter = FilterSchema
export type Filter = typeof FilterSchema.Type

const linearOperation = (filter: Filter | undefined, average: boolean) => {
  if (filter) return `Move filter "${filter.filter}" to a layer outside the linear layer`
  if (average) return "Move Video.shutter outside the linear layer or use shutter on each Space camera"
  return undefined
}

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
  /**
   * Mix the children in linear Rec.709 light, retaining Space highlights until this layer
   * returns to sRGB. With `{}` there is no curve and zero exposure adjustment. Fade children
   * inside the layer. Its fill and stroke enter the mix. Its own opacity, blend, blur, shadow
   * and color adjustments apply afterwards. Put filters on a surrounding layer.
   * A later style call replaces the whole linear setting. Leave out to mix as usual.
   */
  linear: Schema.optionalKey(
    Schema.Struct({
      /** Stops after mixing, from −16 to 16. One stop doubles light without changing alpha. */
      exposure: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: -16, maximum: 16 }))),
      /** Apply one camera curve to the whole mix. Omit tone on cameras inside. */
      tone: Schema.optionalKey(Schema.Literals(["agx", "neutral"])),
    }),
  ),
  /** How finely the layer is drawn, as a share of the frame's pixels: 1, the default, is as sharp as the frame. */
  resolution: Schema.optional(Unit),
  /**
   * Smooth the edges of shapes, strokes and text outlines drawn into this layer (true by default).
   * For pixel art use `false` with `sampling: "pixelated"`. Nested layers, 3D worlds and pixel sources
   * draw independently. Opacity, filters and image sampling still apply.
   */
  antialias: Schema.optional(Schema.Boolean),
  /** How its pixels are scaled back up to the frame: `smooth`, the default, or `pixelated`, hard squares. */
  sampling: Schema.optional(Sampling),
  /** SDR filters in order. Keep these on a layer outside a linear mix. */
  filters: Schema.optional(Schema.Array(Filter)),
  /** Draws each child as a separate exposure and averages their pixels in linear light before filtering. */
  composite: Schema.optional(Schema.Literal("average")),
}).check(
  Schema.makeFilter((layer) =>
    layer.linear ? (linearOperation(layer.filters?.[0], layer.composite === "average") ?? true) : true,
  ),
)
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

const LinkedPathSchema = Schema.TaggedStruct("LinkedPath", {
  key: Schema.optional(Schema.String),
  commands: Steps.make(DrawingPoint).commands,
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

const ImageSchema = Schema.TaggedStruct("Image", {
  ...NodeFields,
  asset: AssetId,
  /** The points the image declares, by name, in its own pixels. */
  points: Schema.optional(Schema.Record(Schema.NonEmptyString, ImagePoint)),
  ...PictureStyle.fields,
}).check(placedOnce)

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
  ...VideoReference.fields,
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

type FilterInput<Child, T = PixelsInput<Child>> = T extends unknown
  ? { readonly [K in keyof T | "pass"]: K extends keyof T ? T[K] : number }
  : never

interface GroupOf<Child> extends NodeOf, ShapeStyle {
  readonly framing?: Framing | undefined
  readonly nestedPicture?: typeof NestedPicture.Type | undefined
  readonly pictureBoundary?: true | undefined
  readonly deformation?: Deform.Grid | Deform.Perspective | undefined
  readonly _tag: "Group"
  readonly measures?: Readonly<Record<string, DrawingPoint>> | undefined
  readonly anchorScope?: "isolated" | "inherit" | undefined
  readonly layout?: Layout | undefined
  readonly radius?: Radius | undefined
  readonly mask?: ReadonlyArray<Child> | undefined
  readonly layer?: Layer | undefined
  /** Each filter drawing belongs to the zero-based pass in the layer chain. */
  readonly inputs?: ReadonlyArray<FilterInput<Child>> | undefined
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
 * on a screen in a 3D world. With both dimensions set to `"fill"`, layout uses the source's
 * box and the image follows its raster resolution. Numeric dimensions set an independent frame.
 *
 * @category nodes
 */
export type PixelsInput<Child = Node> =
  | { readonly name: string; readonly width: number; readonly height: number; readonly children: ReadonlyArray<Child> }
  | { readonly name: string; readonly width: "fill"; readonly height: "fill"; readonly children: ReadonlyArray<Child> }

/**
 * One copy, centered at (x, y) in the batch's local coordinates. A point can keep its
 * id and tangent for inspection. Only rotation turns the copy. Scale is uniform, rotation clockwise in degrees. Tint multiplies
 * the texture's colors, white by default. Its alpha multiplies the copy's opacity.
 * Use `Scene.Placement<"dot" | "glow">` for rows that select a named variant.
 * Omit `variant` for ordinary children.
 *
 * @category models
 */
export const Placement = Schema.Struct({
  ...Translation.fields,
  id: Schema.optional(Schema.Natural),
  tangent: Schema.optional(Translation),
  variant: Schema.optionalKey(Schema.NonEmptyString),
  scale: Schema.optional(Schema.Finite),
  rotation: Schema.optional(Schema.Finite),
  opacity: Schema.optional(Unit),
  tint: Schema.optional(Color),
})
export type Placement<K extends string = never> = Copies.Row<Omit<typeof Placement.Type, "variant">, K>

/** Sampling of each texture and how copies blend with each other, in placement order. @category style */
export const InstancesStyle = Schema.Struct({
  sampling: Schema.optional(Sampling),
  blendCopies: Schema.optional(BlendMode),
})
export type InstancesStyle = typeof InstancesStyle.Type

type Template<Child> = { readonly name: string; readonly children: ReadonlyArray<Child> }

interface InstancesOf<Child> extends NodeOf, InstancesStyle {
  readonly _tag: "Instances"
  readonly inputs: readonly [Template<Child>, ...Array<Template<Child>>]
  readonly placements: ReadonlyArray<typeof Placement.Type>
}

/**
 * A batch of drawings clipped to one box. A single unnamed input repeats all its children.
 * With named inputs each placement selects a variant. Each input is drawn once at its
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
 * Pixels drawn by code: a source a view calls with `.with`, given `params` as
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
type EncodedShape = typeof ShapeStyle.Encoded
interface EncodedGroup extends Omit<GroupOf<EncodedNode>, keyof ShapeStyle | "nestedPicture">, EncodedShape {
  readonly nestedPicture?: typeof NestedPicture.Encoded | undefined
}
type EncodedNode =
  | EncodedGroup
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

const FillingTexture = Schema.Struct({
  name: Schema.NonEmptyString,
  width: Schema.Literal("fill"),
  height: Schema.Literal("fill"),
  children: Schema.Array(Child),
})
const FilterTexture = Schema.Union([
  Schema.Struct({ ...Texture.fields, pass: Schema.Natural }),
  Schema.Struct({ ...FillingTexture.fields, pass: Schema.Natural }),
])

const InstancesSchema = Schema.TaggedStruct("Instances", {
  ...NodeFields,
  ...InstancesStyle.fields,
  inputs: Schema.NonEmptyArray(Schema.Struct({ name: Schema.String, children: Schema.Array(Child) })),
  placements: Schema.Array(Placement),
}).check(
  placedOnce,
  Schema.makeFilter(({ inputs, placements }) =>
    Copies.check(
      placements,
      inputs.length === 1 && inputs[0].name === "" ? undefined : inputs.map((input) => input.name),
    ),
  ),
)

export const Instances: typeof InstancesSchema & ((fields: Omit<Instances, "_tag">) => Instances) = callable(
  InstancesSchema,
  (fields: Omit<Instances, "_tag">): Instances => ({ ...fields, _tag: "Instances" }),
)

const PixelsSchema = Schema.TaggedStruct("Pixels", {
  ...NodeFields,
  ...PixelsSource.fields,
  ...PixelsStyle.fields,
  inputs: Schema.optional(Schema.Array(Schema.Union([Texture, FillingTexture]))),
}).check(placedOnce)

export const Pixels: typeof PixelsSchema & ((fields: Omit<Pixels, "_tag">) => Pixels) = callable(
  PixelsSchema,
  (fields: Omit<Pixels, "_tag">): Pixels => ({ ...fields, _tag: "Pixels" }),
)

// The layer's own group effects run in its parent. Only its contents share
// this working space. A texture input has a raster of its own.
const linearConflict = (children: ReadonlyArray<Node>, layer?: Layer): string | undefined => {
  const conflict = layer && linearOperation(layer.filters?.[0], layer.composite === "average")
  if (conflict) return conflict
  for (const [index, child] of children.entries()) {
    const where = `children[${index}] ${child.key ?? child._tag}`
    const blend = child._tag === "Instances" ? child.blendCopies : undefined
    for (const mode of [child.blend, blend]) {
      if (mode && mode !== "normal" && mode !== "plus") {
        return `${where}: move blend "${mode}" outside the linear layer or use normal or plus`
      }
    }
    // Skia's raster filters clip even the source of a drop shadow.
    const effect = child.shadow ? "shadow" : child.blur ? "blur" : undefined
    if (effect) return `${where}: ${effect} clips highlights on CPU. Apply it to the outer linear layer instead`
    if (child.color) return `${where}: move color adjustments outside the linear layer`
    if (child._tag === "Group") {
      if (child.layer?.linear) return `${where}: keep linear only on the outer layer`
      if (child.deformation) return `${where}: move deformation outside the linear layer`
      const issue = linearConflict(child.children, child.layer) ?? (child.mask && linearConflict(child.mask))
      if (issue) return `${where} › ${issue}`
    }
  }
  return undefined
}

const GroupSchema = Schema.TaggedStruct("Group", {
  /** Maps this group's content to its size. Its parent clips the viewport. */
  framing: Schema.optional(Framing),
  /** A nest replacing a video keeps the video's source-pixel coordinate space. */
  nestedPicture: Schema.optional(NestedPicture),
  /** Children measure frame pixels before this group's transform fits their picture into its parent. */
  pictureBoundary: Schema.optional(Schema.Literal(true)),
  deformation: Schema.optional(Schema.Union([Schema.toType(Deform.Grid), Schema.toType(Deform.Perspective)])),
  ...NodeFields,
  /** `isolated` keeps its contents' IDs private. `inherit` also lets its drawing look up IDs in the enclosing scope. */
  anchorScope: Schema.optional(Schema.Literals(["isolated", "inherit"])),
  /** Points `Video.measure` reads in this group's axes. Such a group takes no room in its parent's layout. */
  measures: Schema.optional(Schema.Record(Schema.String, DrawingPoint)),
  /** How it places its children: over each other when it has none. */
  layout: Schema.optional(Layout),
  ...ShapeStyle.fields,
  radius: Schema.optional(Radius),
  /** Shows the children only where these nodes draw, through their alpha: soft reveals and cutouts. */
  mask: Schema.optional(Schema.Array(Child)),
  /** Draws the children to pixels of their own first: at a lower resolution, pixelated, … */
  layer: Schema.optional(Layer),
  inputs: Schema.optional(Schema.Array(FilterTexture)),
  children: Schema.Array(Child),
}).check(
  placedOnce,
  Schema.makeFilter(({ layer, children }) => (layer?.linear ? (linearConflict(children) ?? true) : true)),
  Schema.makeFilter(({ inputs, layer }) => {
    if (!inputs?.length) return true
    const seen = new Set<string>()
    for (const { name, pass } of inputs) {
      if (!layer?.filters?.[pass]) return `Input "${name}" needs a filter at pass ${pass}`
      const key = `${pass}/${name}`
      if (seen.has(key)) return `Filter ${pass} has two inputs named "${name}"`
      seen.add(key)
    }
    return true
  }),
)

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
const GroupCodec: Schema.Codec<Group, EncodedGroup> = GroupSchema

const Version = Schema.Literal(4).annotate({
  message: "This frame is of another version of the Scene IR than corte draws, 4: build it again with this corte",
})

const FrameSchema = Schema.Struct({ version: Version, ...Viewport.fields, root: GroupCodec })

/**
 * One frame of a scene: its size, and the group at its root, which gets that size, in version 4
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
  (fields: Omit<Frame, "version">): Frame => ({ ...fields, version: 4 }),
)
export type Frame = (typeof FrameSchema)["Type"]

// Every frame of a render goes through this: a frame that passes is decoded by plain functions made
// from the schema, and any other by Schema, which says what's wrong with it.
const decodeFrame = Quick.decodeUnknownEffect(FrameSchema, { onExcessProperty: "error" })

/**
 * Checks a frame from anywhere, such as a view, and clamps its out-of-range animation values. A
 * frame of another version of the Scene IR fails with a message that says so.
 *
 * @category frames
 */
export const decode = (input: unknown): Effect.Effect<Frame, Schema.SchemaError> =>
  decodeFrame(input).pipe(Effect.map(Decoded.mark))
