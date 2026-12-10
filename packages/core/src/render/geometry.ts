// Shared scene geometry, transforms, bounds and visibility rules. Layer resolution, scene
// inspection and SVG export all read the laid tree through these helpers so they agree on what
// shows and where it lands.
import * as Effect from "effect/Effect"
import * as SvgPath from "../internal/path-data.ts"
import type * as Metrics from "../text/metrics.ts"
import type * as Drawn from "./drawn.ts"
import { MissingAsset, TextWithoutFontError } from "./rasterizer.ts"
import { type Bounds, inspectLines, layoutText, textBounds } from "./text-lines.ts"

export type { Bounds }

// Where a node is in its frame: the root, then a child's index, a mask's or an input's, at every
// level down.
export const rootPath = "r"

/** A child's path: its own, or its group's for the child of a group that is its effects. */
export const childPath = (group: Drawn.Group, path: string, index: number) =>
  group.same === true ? path : `${path}.${index}`

export const maskPath = (path: string, index: number) => `${path}~${index}`
export const inputPath = (path: string, index: number) => `${path}:${index}`

// Text names fonts by the composition's keys; renderers pick faces by family, weight and style.
export const faceOf = (fonts: Metrics.Fonts, key: string) => {
  const metrics = fonts.families[key]
  return metrics === undefined ? Effect.fail(new MissingAsset({ kind: "font", key })) : Effect.succeed(metrics)
}

// The face text is set in: the one it names, or the default; a film that declares no font has none.
export const textFaceOf = (fonts: Metrics.Fonts, family: string | undefined, node: string, text: string) => {
  const key = family ?? fonts.defaultFamily
  return key === undefined
    ? Effect.fail(
        new TextWithoutFontError({
          node,
          text,
          ...(fonts.unavailable === undefined ? {} : { unavailable: fonts.unavailable }),
        }),
      )
    : faceOf(fonts, key)
}

/**
 * An affine map as SVG writes one: x' = a x + c y + e, y' = b x + d y + f.
 *
 * @category models
 */
export interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

export const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

export const moved = (x: number, y: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y })

/** `outer` after `inner`: a point goes through `inner` first. */
export const compose = (outer: Affine, inner: Affine): Affine => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  e: outer.a * inner.e + outer.c * inner.f + outer.e,
  f: outer.b * inner.e + outer.d * inner.f + outer.f,
})

export const degrees = (angle: number) => (angle * Math.PI) / 180

// A transform and a clip have no tag: each is one of two shapes, told apart by the key only one of
// them has, which counts only when it's set.

/** Whether a transform is a matrix rather than parts. */
export const isMatrix = (transform: Drawn.Transform): transform is Drawn.Matrix =>
  "matrix" in transform && transform.matrix !== undefined

/** Whether a clip is a path rather than a rectangle. */
export const isClipPath = (clip: Drawn.Clip): clip is Drawn.ClipPath => "d" in clip && clip.d !== undefined

/**
 * A transform as an affine map, in one order: around the origin, a point is scaled, slanted by
 * skewX and then skewY, then turned.
 */
export const transformAffine = (transform: Drawn.Transform): Affine => {
  if (isMatrix(transform)) {
    const [a, b, c, d, e, f] = transform.matrix
    return { a, b, c, d, e, f }
  }
  const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
  const across = (scale ?? 1) * (scaleX ?? 1)
  const down = (scale ?? 1) * (scaleY ?? 1)
  const turn = degrees(rotation ?? 0)
  const parts: ReadonlyArray<Affine> = [
    moved(origin?.x ?? 0, origin?.y ?? 0),
    { a: Math.cos(turn), b: Math.sin(turn), c: -Math.sin(turn), d: Math.cos(turn), e: 0, f: 0 },
    { a: 1, b: Math.tan(degrees(skewY ?? 0)), c: 0, d: 1, e: 0, f: 0 },
    { a: 1, b: 0, c: Math.tan(degrees(skewX ?? 0)), d: 1, e: 0, f: 0 },
    { a: across, b: 0, c: 0, d: down, e: 0, f: 0 },
    moved(-(origin?.x ?? 0), -(origin?.y ?? 0)),
  ]
  return parts.reduce((outer, inner) => compose(outer, inner), identity)
}

/** What a group's translate and transform do to its children, in the order renderers apply them. */
export const affineOf = ({ translate, transform }: Drawn.Group): Affine => {
  const offset = translate === undefined ? identity : moved(translate.x, translate.y)
  return transform === undefined ? offset : compose(offset, transformAffine(transform))
}

/** The most a map stretches anything, in any direction: its largest singular value. */
export const stretchOf = ({ a, b, c, d }: Affine) => {
  const sum = a * a + b * b + c * c + d * d
  const determinant = a * d - b * c
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * determinant * determinant))) / 2)
}

/**
 * The map that undoes this one, or nothing for one that flattens the plane to a line or a point. A
 * map that only shrinks the plane a great deal still has one: a group inside can scale it back up.
 */
export const invert = ({ a, b, c, d, e, f }: Affine): Affine | undefined => {
  const determinant = a * d - b * c
  const back = {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  }
  return Object.values(back).every(Number.isFinite) ? back : undefined
}

export const isIdentity = ({ a, b, c, d, e, f }: Affine) =>
  a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0

/** The box a map takes a box to: the one around its four corners. */
export const through = (bounds: Bounds, { a, b, c, d, e, f }: Affine): Bounds => {
  const xs = [bounds.left, bounds.right].flatMap((x) => [bounds.top, bounds.bottom].map((y) => a * x + c * y + e))
  const ys = [bounds.left, bounds.right].flatMap((x) => [bounds.top, bounds.bottom].map((y) => b * x + d * y + f))
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}

/** Along both axes, or each by its own. */
export type Spread = number | { readonly x: number; readonly y: number }

export const union = (all: ReadonlyArray<Bounds | undefined>): Bounds | undefined => {
  const present = all.filter((bounds) => bounds !== undefined)
  return present.length === 0
    ? undefined
    : {
        left: Math.min(...present.map(({ left }) => left)),
        top: Math.min(...present.map(({ top }) => top)),
        right: Math.max(...present.map(({ right }) => right)),
        bottom: Math.max(...present.map(({ bottom }) => bottom)),
      }
}

export const grow = (bounds: Bounds, by: Spread): Bounds => {
  const { x, y } = typeof by === "number" ? { x: by, y: by } : by
  return { left: bounds.left - x, top: bounds.top - y, right: bounds.right + x, bottom: bounds.bottom + y }
}

export const shift = (bounds: Bounds, x: number, y: number): Bounds => ({
  left: bounds.left + x,
  top: bounds.top + y,
  right: bounds.right + x,
  bottom: bounds.bottom + y,
})

/** The box around both. */
export const hull = (one: Bounds, other: Bounds): Bounds => ({
  left: Math.min(one.left, other.left),
  top: Math.min(one.top, other.top),
  right: Math.max(one.right, other.right),
  bottom: Math.max(one.bottom, other.bottom),
})

/** Where two boxes overlap, or nothing when they only touch or are apart. */
export const meet = (one: Bounds, other: Bounds): Bounds | undefined => {
  const met = {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  }
  return met.left < met.right && met.top < met.bottom ? met : undefined
}

/** Where two boxes meet, an edge or a corner included: a line's box has no area. */
export const touch = (one: Bounds, other: Bounds): Bounds | undefined => {
  const met = {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  }
  return met.left <= met.right && met.top <= met.bottom ? met : undefined
}

/** Whether `box` runs past `within` by more than half a pixel on a side. */
export const runsPast = (box: Bounds, within: Bounds) =>
  box.left < within.left - 0.5 ||
  box.top < within.top - 0.5 ||
  box.right > within.right + 0.5 ||
  box.bottom > within.bottom + 0.5

export const pathBounds = (d: string): Bounds | undefined => SvgPath.extent(d)

export const clipBoxOf = (clip: Drawn.Clip): Bounds | undefined =>
  isClipPath(clip)
    ? pathBounds(clip.d)
    : { left: clip.x, top: clip.y, right: clip.x + clip.width, bottom: clip.y + clip.height }

// Sight: where a node lands in the frame, and whether it can show there. A frame draws only what
// can change one of its pixels.

/** Where a node's drawing lands in the frame, and where it can still show. */
export interface Sight {
  /** From the coordinates the node is drawn in to the frame's pixels. */
  readonly toFrame: Affine
  /**
   * The frame's pixels the node's drawing can still change: the frame, grown by the blurs and
   * shadows around the node, which spread what's beside the frame into it, and cut by its clips.
   */
  readonly view: Bounds
}

/**
 * How far a stroke can reach past its path: half its width, out to a miter's tip at its limit (SVG's
 * default is 4), or a square cap's corner.
 */
export const strokeReach = (stroke: Drawn.Stroke | undefined) => {
  if (stroke === undefined) return 0
  const mitered = stroke.join === undefined || stroke.join === "miter"
  return (stroke.width / 2) * Math.max(Math.SQRT2, mitered ? (stroke.miterLimit ?? 4) : 1)
}

/** A shape with neither a fill nor a stroke: it paints nothing, nor casts a shadow. */
export const unpainted = ({ fill, stroke }: Drawn.ShapeStyle) => fill === undefined && stroke === undefined

/** Whether a node is faded out: it shows nothing, nor does anything it holds. */
export const fadedOut = (node: Drawn.Node) => node.opacity === 0

/** Where a leaf lands in the frame, if it can show there: it isn't faded out and its ink meets the view. */
export const visible = (sight: Sight, ink: Bounds | undefined, opacity: number | undefined): Bounds | undefined => {
  if (opacity === 0 || ink === undefined) return undefined
  const box = through(ink, sight.toFrame)
  return meet(box, sight.view) === undefined ? undefined : box
}

/** Where a painted shape lands in the frame if it can show there. */
export const shapeBox = (node: Drawn.Rect | Drawn.Ellipse | Drawn.Path, sight: Sight): Bounds | undefined => {
  switch (node._tag) {
    case "Rect": {
      const { x, y, width, height, stroke, opacity } = node
      if (width === 0 || height === 0 || unpainted(node)) return undefined
      return visible(
        sight,
        grow({ left: x, top: y, right: x + width, bottom: y + height }, strokeReach(stroke)),
        opacity,
      )
    }
    case "Ellipse": {
      const { cx, cy, rx, ry, stroke, opacity } = node
      if (rx === 0 || ry === 0 || unpainted(node)) return undefined
      return visible(
        sight,
        grow({ left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry }, strokeReach(stroke)),
        opacity,
      )
    }
    case "Path": {
      const { d, stroke, opacity } = node
      if (unpainted(node)) return undefined
      const bounds = pathBounds(d)
      return visible(sight, bounds === undefined ? undefined : grow(bounds, strokeReach(stroke)), opacity)
    }
  }
}

/** Where a rectangular node (such as an image or video) lands in the frame if it can show there. */
export const rectBox = (box: Drawn.Box, opacity: number | undefined, sight: Sight): Bounds | undefined => {
  if (box.width === 0 || box.height === 0) return undefined
  return visible(sight, { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height }, opacity)
}

/** Include the positioned glyph ink as well as the boxes and their strokes. */
export const paintedText = (node: Drawn.Text, layout: ReturnType<typeof layoutText>, fonts: Metrics.Fonts): Bounds => {
  const measured = inspectLines(fonts, layout.lines, node.letterSpacing ?? 0)
  const ink = measured.reduce(
    (bounds, { ink, x, y }) => (ink === undefined ? bounds : hull(bounds, shift(ink, x, y))),
    textBounds(node, layout),
  )
  const reach = Math.max(
    strokeReach(node.stroke),
    strokeReach(node.box?.stroke),
    ...(node.runs ?? []).map(({ box }) => strokeReach(box?.stroke)),
  )
  return grow(ink, reach)
}

/**
 * The box a group's children cover in its own coordinates, where layout put them, inside its
 * clip: each child's box as `measure` takes it, `boundsOf` unless said otherwise.
 */
export const contentOf = (
  group: Drawn.Group,
  fonts: Metrics.Fonts,
  measure: (node: Drawn.Node, fonts: Metrics.Fonts) => Bounds | undefined = boundsOf,
): Bounds | undefined => {
  const inner = union([
    group.backdrop === undefined ? undefined : measure(group.backdrop, fonts),
    ...group.children.map((child) => measure(child, fonts)),
  ])
  const { clip } = group
  return inner === undefined || clip === undefined || isClipPath(clip)
    ? inner
    : {
        left: Math.max(inner.left, clip.x),
        top: Math.max(inner.top, clip.y),
        right: Math.min(inner.right, clip.x + clip.width),
        bottom: Math.min(inner.bottom, clip.y + clip.height),
      }
}

/**
 * The box a node covers in its parent's coordinates, where layout placed it.
 *
 * @category rendering
 */
export const boundsOf = (node: Drawn.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  switch (node._tag) {
    case "Rect":
    case "Image":
    case "Video":
    case "Pixels": {
      const { x, y, width, height } = node
      return { left: x, top: y, right: x + width, bottom: y + height }
    }
    case "Ellipse": {
      const { cx, cy, rx, ry } = node
      return { left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry }
    }
    case "Path":
      return pathBounds(node.d)
    case "TextPath": {
      if (node.fontSize === 0) return undefined
      const { x, y, fontSize, path } = node
      const curve = pathBounds(path.d)
      // The curve's box, grown by a line on every side: the glyphs stand on it and lean out of it.
      return curve === undefined ? undefined : grow(shift(curve, x, y), fontSize)
    }
    case "Text": {
      if (node.fontSize === 0) return undefined
      return textBounds(node, layoutText(node, fonts))
    }
    case "Group": {
      const content = contentOf(node, fonts)
      return content === undefined ? undefined : through(content, affineOf(node))
    }
  }
}

/**
 * What a group's children cover that its clip and its mask let through, in the group's coordinates,
 * where both are drawn: `contentOf` cuts it by a rectangle's clip already, this by a path's box, and
 * by what its mask paints, nothing through a mask that paints nothing.
 */
export const throughMask = (group: Drawn.Group, content: Bounds | undefined, fonts: Metrics.Fonts) => {
  const { clip } = group
  const path = clip !== undefined && isClipPath(clip) ? pathBounds(clip.d) : undefined
  const clipped =
    content === undefined || clip === undefined || !isClipPath(clip)
      ? content
      : path === undefined
        ? undefined
        : touch(content, path)
  if (clipped === undefined || group.mask === undefined) return clipped
  const mask = union(group.mask.map((node) => paintedOf(node, fonts)))
  return mask === undefined ? undefined : touch(clipped, mask)
}

/**
 * The box of what a node draws in its parent's coordinates, as `boundsOf` measures it, a line's
 * with no area, but without what shows nothing: what's faded out, a shape with neither fill nor
 * stroke, what its group's mask lets nothing of through. That still takes its place in a row.
 */
export const shownOf = (node: Drawn.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  if (fadedOut(node)) return undefined
  if (node._tag === "Group") {
    // Scaled to nothing, as a render leaves it out, it shows nothing.
    if (invert(affineOf(node)) === undefined) return undefined
    const content = throughMask(node, contentOf(node, fonts, shownOf), fonts)
    return content === undefined ? undefined : through(content, affineOf(node))
  }
  return (node._tag === "Rect" || node._tag === "Ellipse" || node._tag === "Path") && unpainted(node)
    ? undefined
    : boundsOf(node, fonts)
}

/**
 * The box of what a node may paint in its parent's coordinates, as a render culls it: what `shownOf`
 * measures, grown by its strokes, by what its glyphs and badges reach past their metrics, and by a
 * group's blur and shadow, and nothing for a shape with neither fill nor stroke.
 */
export const paintedOf = (node: Drawn.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  if (fadedOut(node)) return undefined
  switch (node._tag) {
    case "Group": {
      if (invert(affineOf(node)) === undefined) return undefined
      const content = throughMask(node, contentOf(node, fonts, paintedOf), fonts)
      if (content === undefined) return undefined
      // Its blur spreads it by three deviations, and its shadow casts it by its offset and spreads
      // that by three of its own, as `drawGroup` measures them, here in its own coordinates.
      const { blur = 0, shadow } = node
      const blurred = grow(content, 3 * Math.max(0, blur))
      const filtered =
        shadow === undefined
          ? blurred
          : hull(blurred, grow(shift(blurred, shadow.x, shadow.y), 3 * Math.max(0, shadow.blur)))
      return through(filtered, affineOf(node))
    }
    // A rectangle's corners and an ellipse's curve take a stroke no further than half its width,
    // whatever its joins: only a path's sharp turns can reach to its miter limit.
    case "Rect":
    case "Ellipse": {
      const bounds = unpainted(node) ? undefined : boundsOf(node, fonts)
      const reach = node.stroke === undefined ? 0 : node.stroke.width / 2
      return bounds === undefined ? undefined : grow(bounds, reach)
    }
    case "Path": {
      const bounds = unpainted(node) ? undefined : boundsOf(node, fonts)
      return bounds === undefined ? undefined : grow(bounds, strokeReach(node.stroke))
    }
    case "TextPath": {
      const bounds = boundsOf(node, fonts)
      return bounds === undefined ? undefined : grow(bounds, strokeReach(node.stroke))
    }
    case "Text": {
      if (node.fontSize === 0) return undefined
      return paintedText(node, layoutText(node, fonts), fonts)
    }
    default:
      return boundsOf(node, fonts)
  }
}

/**
 * How a group's blur and shadow spread what it draws, measured on the frame's pixels: `outward`, where
 * what's drawn in a box can show once filtered, and `inward`, where what's drawn can still show in a
 * box.
 */
export const filtersOf = (node: Drawn.Group, inside: Affine) => {
  // Filters work on the frame's pixels, so their blurs and shadows are measured there: a length
  // along each of the frame's axes is this many pixels once drawn, and a shadow's offset goes
  // through the map. Exact under any scale and turn that keeps both axes alike; under a skew or an
  // uneven scale that is turned, the blur stays square to the frame.
  const { a, b, c, d } = inside
  const { blur, shadow } = node
  const along = (length: number) => ({ x: length * Math.hypot(a, c), y: length * Math.hypot(b, d) })
  const blurred = blur !== undefined && blur > 0 ? along(blur) : undefined
  const cast =
    shadow === undefined
      ? undefined
      : { x: a * shadow.x + c * shadow.y, y: b * shadow.x + d * shadow.y, deviation: along(shadow.blur) }
  // A blur spreads what's drawn by three of its deviations, past which it adds less than a level to
  // any channel, and a shadow casts it by its offset and spreads it by three of its own: the blur
  // after the colors, and the shadow last.
  const spread = { x: 3 * (blurred?.x ?? 0), y: 3 * (blurred?.y ?? 0) }
  const castSpread = { x: 3 * (cast?.deviation.x ?? 0), y: 3 * (cast?.deviation.y ?? 0) }
  /** Where what's drawn in a box can show once filtered. */
  const outward = (box: Bounds) => {
    const spreadOut = grow(box, spread)
    return cast === undefined ? spreadOut : hull(spreadOut, grow(shift(spreadOut, cast.x, cast.y), castSpread))
  }
  /** Where what's drawn can still show in a box once filtered. */
  const inward = (box: Bounds) => {
    const spreadIn = grow(box, spread)
    return cast === undefined
      ? spreadIn
      : hull(spreadIn, grow(shift(box, -cast.x, -cast.y), { x: spread.x + castSpread.x, y: spread.y + castSpread.y }))
  }
  return { blurred, cast, outward, inward }
}

/**
 * What a group lets show, given where it is (`inside`, from its own coordinates to the frame's
 * pixels) and what the groups above let show (`seen`, in the frame's pixels): what it holds, cut by
 * its clip and its mask, and its mask, cut by its clip. Nothing when it shows nothing: scaled to
 * nothing, clipped away whole, or under a mask that paints nothing there. Scene inspection and
 * layer planning both pass by what this says shows nothing, so a frame draws what `corte check`
 * read of it.
 */
export const sightOf = (node: Drawn.Group, inside: Affine, seen: Bounds | undefined, fonts: Metrics.Fonts) => {
  // Scaled to nothing, as a render leaves it out, it shows nothing, nor does anything it holds.
  const back = invert(inside)
  if (back === undefined) return undefined
  const { clip } = node
  const clipped = clip === undefined ? undefined : clipBoxOf(clip)
  // Its blur and shadow bring what it draws past the groups above into view, as a render draws it:
  // by half a pixel more.
  const { blurred, cast, inward } = filtersOf(node, inside)
  const around =
    seen === undefined || (blurred === undefined && cast === undefined) ? seen : grow(inward(seen), { x: 0.5, y: 0.5 })
  const within = (region: Bounds | undefined) =>
    region === undefined
      ? around
      : around === undefined
        ? through(region, inside)
        : meet(through(region, inside), around)
  // Clipped away whole, it shows nothing.
  if (clipped !== undefined && within(clipped) === undefined) return undefined
  // What it shows, in its own coordinates: what its clip and its mask both let through, as a render
  // draws it. A mask that paints nothing there, empty or faded out, lets nothing through; its
  // strokes paint too, past its shapes.
  const painted = node.mask === undefined ? undefined : union(node.mask.map((child) => paintedOf(child, fonts)))
  if (node.mask !== undefined && painted === undefined) return undefined
  const region = clipped === undefined ? painted : painted === undefined ? clipped : meet(clipped, painted)
  if ((clipped !== undefined || painted !== undefined) && region === undefined) return undefined
  const children = within(region)
  if (region !== undefined && children === undefined) return undefined
  // A mask is drawn in the group's coordinates, cut by the clip, not by itself.
  return { back, region, children, mask: within(clipped) }
}

/** Where a group can show while drawing or validating a frame. */
export interface GroupSight {
  readonly inside: Affine
  readonly back: Affine
  readonly blurred: { readonly x: number; readonly y: number } | undefined
  readonly cast:
    | { readonly x: number; readonly y: number; readonly deviation: { readonly x: number; readonly y: number } }
    | undefined
  readonly outward: (box: Bounds) => Bounds
  readonly reached: Bounds
  readonly view: Bounds
}

/** Computes a group's transform, filter spread and clipped view, or nothing if it can't show. */
export const groupSight = (node: Drawn.Group, sight: Sight): GroupSight | undefined => {
  if (node.opacity === 0) return undefined
  const inside = compose(sight.toFrame, affineOf(node))
  const back = invert(inside)
  if (back === undefined) return undefined
  const { blurred, cast, outward, inward } = filtersOf(node, inside)
  const clipBox = node.clip === undefined ? undefined : clipBoxOf(node.clip)
  if (node.clip !== undefined && clipBox === undefined) return undefined
  const reached = inward(sight.view)
  const view = clipBox === undefined ? reached : meet(reached, through(clipBox, inside))
  if (view === undefined) return undefined
  return { inside, back, blurred, cast, outward, reached, view }
}

/** Computes a group's drawn box and optional filter region from its children's combined box. */
export const groupBox = (
  node: Drawn.Group,
  group: GroupSight,
  content: Bounds,
): { readonly box: Bounds; readonly region: Bounds | undefined } | undefined => {
  const { saturate = 1, hueRotate = 0, brightness = 1, contrast = 1 } = node.color ?? {}
  const filtered =
    saturate !== 1 ||
    hueRotate !== 0 ||
    brightness !== 1 ||
    contrast !== 1 ||
    group.blurred !== undefined ||
    group.cast !== undefined
  const shown = meet(content, group.view)
  if (shown === undefined) return undefined
  const region = filtered ? meet(group.outward(shown), group.reached) : undefined
  if (filtered && region === undefined) return undefined
  return { box: region ?? through(through(content, group.back), group.inside), region }
}
