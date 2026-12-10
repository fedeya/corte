import * as Effect from "effect/Effect"
import * as DrawnBy from "../internal/drawn-by.ts"
import * as Vector from "../internal/vector.ts"
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"
import type * as Assets from "./assets.ts"
import type * as Drawn from "./drawn.ts"
import * as Geometry from "./geometry.ts"
import { type Layer, type Layers, noLayers } from "./layers.ts"
import * as Layout from "./layout.ts"
import { MissingAsset, type TextWithoutFontError } from "./rasterizer.ts"
import { inspectLines, layoutText, paddingOf, type Placed } from "./text-lines.ts"

export type { Affine, Bounds } from "./geometry.ts"
export { boundsOf } from "./geometry.ts"
export type { Layer, Layers } from "./layers.ts"

/**
 * How the SVG refers to the frame's pictures, as the rasterizer registered them.
 *
 * @category models
 */
export interface Hrefs {
  /** A picture's href, or, for an SVG image, the markup the frame draws inline, `Svg.inline`. */
  readonly image: (asset: Drawn.AssetId) => string | Inline | undefined
  readonly video: (asset: Drawn.AssetId, time: number) => string | undefined
}

/**
 * An SVG image as a frame draws it inline: its size and its markup, each picture it embeds given
 * the href the rasterizer gives it.
 *
 * @category models
 */
export interface Inline {
  readonly width: number
  readonly height: number
  readonly markup: string
}

/**
 * An SVG image, ready to draw inline: its drawing, each picture it embeds given the href `href`
 * gives it, by its index in the drawing's `pictures`. The rasterizer makes it once for each SVG image,
 * and gives it from `Hrefs.image`.
 *
 * @category rendering
 */
export const inline = (image: Assets.VectorImage, href: (index: number) => string): Inline => ({
  width: image.width,
  height: image.height,
  markup: Vector.withHrefs(image.drawing.content, href),
})

/** Per-frame `<defs>`: gradients, clips, masks and filters, each under an id unique to the frame. */
interface Definitions {
  readonly entries: Array<string>
}

interface Context {
  readonly fonts: Metrics.Fonts
  readonly defs: Definitions
  readonly hrefs: Hrefs
  readonly layers: Layers
  /** Where the node being drawn is in the frame. */
  readonly path: string
  /** Where the node's drawing lands in the frame, and where it can still show. */
  readonly sight: Geometry.Sight
}

/** Errors drawing a node can fail with. */
type DrawError = MissingAsset | TextWithoutFontError

const escapeXml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** Adds a definition and returns its id, for what refers to it by `#id`. */
const identify = (defs: Definitions, prefix: string, body: (id: string) => string) => {
  const id = `${prefix}${defs.entries.length}`
  defs.entries.push(body(id))
  return id
}

const define = (defs: Definitions, prefix: string, body: (id: string) => string) =>
  `url(#${identify(defs, prefix, body)})`

const stops = (gradient: Drawn.Gradient) =>
  gradient.stops
    .map(
      ({ offset, color, opacity }) =>
        `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? "" : ` stop-opacity="${opacity}"`}/>`,
    )
    .join("")

const paint = (fill: Drawn.Fill, defs: Definitions): string => {
  if (typeof fill === "string") return fill
  return fill._tag === "Linear"
    ? define(
        defs,
        "g",
        (id) =>
          `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `x1="${fill.from.x}" y1="${fill.from.y}" x2="${fill.to.x}" y2="${fill.to.y}">${stops(fill)}</linearGradient>`,
      )
    : define(
        defs,
        "g",
        (id) =>
          `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
          `cx="${fill.center.x}" cy="${fill.center.y}" r="${fill.radius}"` +
          (fill.radiusY === undefined || fill.radius === 0
            ? ""
            : ` gradientTransform="translate(${fill.center.x} ${fill.center.y}) ` +
              `scale(1 ${fill.radiusY / fill.radius}) translate(${-fill.center.x} ${-fill.center.y})"`) +
          `>${stops(fill)}</radialGradient>`,
      )
}

const strokeOf = (stroke: Drawn.Stroke | undefined) =>
  stroke === undefined || stroke.width === 0
    ? ""
    : ` stroke="${stroke.color}" stroke-width="${stroke.width}"` +
      (stroke.cap === undefined ? "" : ` stroke-linecap="${stroke.cap}"`) +
      (stroke.join === undefined ? "" : ` stroke-linejoin="${stroke.join}"`) +
      (stroke.miterLimit === undefined ? "" : ` stroke-miterlimit="${stroke.miterLimit}"`) +
      (stroke.dash === undefined ? "" : ` stroke-dasharray="${stroke.dash.join(" ")}"`) +
      (stroke.dashOffset === undefined ? "" : ` stroke-dashoffset="${stroke.dashOffset}"`) +
      (stroke.opacity === undefined ? "" : ` stroke-opacity="${stroke.opacity}"`)

const shape = ({ fill, fillOpacity, stroke, opacity }: Drawn.ShapeStyle, defs: Definitions) =>
  [
    ` fill="${fill === undefined ? "none" : paint(fill, defs)}"`,
    fillOpacity === undefined ? "" : ` fill-opacity="${fillOpacity}"`,
    strokeOf(stroke),
    opacity === undefined ? "" : ` opacity="${opacity}"`,
  ].join("")

const faceAttributes = ({ face }: Metrics.Metrics) =>
  ` font-family="${escapeXml(Vector.cssFamily(face.family))}" font-weight="${face.weight}"${face.style === "normal" ? "" : ` font-style="${face.style}"`}`

const rectAround = (
  box: Drawn.TextBox,
  area: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  defs: Definitions,
) => {
  const pad = paddingOf(box)
  return (
    `<rect x="${area.left - pad.x}" y="${area.top - pad.y}" width="${area.width + pad.x * 2}" ` +
    `height="${area.height + pad.y * 2}" rx="${box.radius ?? 0}"${shape(box, defs)}/>`
  )
}

// Spaces, controls and formatting characters can affect shaping without showing a glyph.
const missingGlyphs = (missing: string) => [
  ...new Set(Array.from(missing).filter((character) => !/^[\p{Z}\p{Cc}\p{Cf}]$/u.test(character))),
]

/** A node drawn: its markup, and the box it covers, in the frame's pixels. */
interface DrawnSvg {
  readonly svg: string
  readonly box: Geometry.Bounds
}

const drawnLeaf = (svg: string, box: Geometry.Bounds): DrawnSvg => ({ svg, box })

const drawText = Effect.fnUntraced(function* (node: Drawn.Text, context: Context) {
  const { fonts, defs } = context
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, box } = node
  // Text too small or too faded to show sets nothing, so it needs no font, as `Svg.layout` and
  // `corte check` pass it by.
  if (fontSize === 0 || opacity === 0) return undefined
  const lineFace = yield* Geometry.textFaceOf(fonts, node.family, context.path, node.text)
  // Every font the text names must be declared, whether or not it shows in this frame.
  yield* Effect.forEach(
    node.runs ?? [],
    ({ family }) => (family === undefined ? Effect.void : Geometry.faceOf(fonts, family)),
    { discard: true },
  )
  const layout = layoutText(node, fonts)
  const seen = Geometry.visible(context.sight, Geometry.paintedText(node, layout, fonts), opacity)
  if (seen === undefined) return undefined
  const styled = node.runs !== undefined
  const span = Effect.fnUntraced(function* (piece: Placed, position: string) {
    const { run } = piece
    const runFace = run.family === undefined ? "" : faceAttributes(yield* Geometry.faceOf(fonts, run.family))
    const runSize = run.fontSize === undefined ? "" : ` font-size="${run.fontSize}"`
    const runFill = run.fill === undefined ? "" : ` fill="${paint(run.fill, defs)}"`
    const runOpacity = run.opacity === undefined ? "" : ` opacity="${run.opacity}"`
    const attributes = `${position}${runSize}${runFill}${runFace}${runOpacity}`
    return attributes === "" ? escapeXml(piece.text) : `<tspan${attributes}>${escapeXml(piece.text)}</tspan>`
  })
  // One line without badges flows as SVG text, so the renderer's own shaping sets its width.
  // Several lines start a chunk each at `x`, still anchored by the renderer. Lines with badges place
  // every piece themselves.
  const body =
    layout.simple && !styled
      ? escapeXml(node.text)
      : layout.simple
        ? (yield* Effect.forEach(layout.lines[0]?.pieces ?? [], (piece) => span(piece, ""))).join("")
        : (yield* Effect.forEach(
            layout.lines,
            Effect.fnUntraced(function* (line) {
              if (line.badges) {
                return (yield* Effect.forEach(line.pieces, (piece) =>
                  span(piece, ` x="${piece.x}" y="${piece.baseline}"`),
                )).join("")
              }
              const pieces = yield* Effect.forEach(line.pieces, (piece) => span(piece, ""))
              return `<tspan x="${x}" y="${line.baseline}"${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}>${pieces.join("")}</tspan>`
            }),
          )).join("")
  const align = !layout.simple || anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`
  const position = layout.simple ? ` x="${x}" y="${y}"` : ""
  const { bounds } = layout
  const textBox =
    box === undefined
      ? ""
      : rectAround(
          box,
          { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.bottom - bounds.top },
          defs,
        )
  const badges = layout.lines
    .flatMap(({ pieces }) => pieces)
    .flatMap(({ run, x, baseline, ascent, descent, width }) =>
      run.box === undefined
        ? []
        : [rectAround(run.box, { left: x, top: baseline - ascent, width, height: ascent + descent }, defs)],
    )
    .join("")
  const boxed = textBox !== "" || badges !== ""
  // Keep spaces as written: a caption or a code line means its double spaces.
  const text =
    `<text${position} font-size="${fontSize}" fill="${paint(fill, defs)}"${boxed ? "" : ` opacity="${opacity}"`}` +
    `${faceAttributes(lineFace)}${align}${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}` +
    `${strokeOf(stroke)} xml:space="preserve">${body}</text>`
  // A label fades as one: its text with its box and badges.
  return drawnLeaf(
    boxed ? `<g${opacity === 1 ? "" : ` opacity="${opacity}"`}>${textBox}${badges}${text}</g>` : text,
    seen,
  )
})

// Text along a curve: the renderer sets each glyph on the curve, so nothing is measured here.
const drawTextAlong = Effect.fnUntraced(function* (node: Drawn.TextPath, context: Context) {
  const { fonts, defs } = context
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, path } = node
  // Text too small or too faded to show sets nothing, so it needs no font, as `Svg.layout` and
  // `corte check` pass it by.
  if (fontSize === 0 || opacity === 0) return undefined
  const face = yield* Geometry.textFaceOf(fonts, node.family, context.path, node.text)
  const bounds = Geometry.boundsOf(node, fonts)
  const seen = Geometry.visible(
    context.sight,
    bounds === undefined ? undefined : Geometry.grow(bounds, Geometry.strokeReach(stroke)),
    opacity,
  )
  if (seen === undefined) return undefined
  const curve = identify(defs, "t", (id) => `<path id="${id}" d="${escapeXml(path.d)}"/>`)
  return drawnLeaf(
    `<text transform="translate(${x} ${y})" font-size="${fontSize}" fill="${paint(fill, defs)}" opacity="${opacity}"` +
      `${faceAttributes(face)}${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}` +
      `${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}${strokeOf(stroke)} xml:space="preserve">` +
      `<textPath xlink:href="#${curve}" startOffset="${(path.offset ?? 0) * 100}%">${escapeXml(node.text)}</textPath></text>`,
    seen,
  )
})

/** The SVG operation that moves by `by`, or nothing for no move. */
const shifted = (by: { readonly x: number; readonly y: number } | undefined) =>
  by === undefined || (by.x === 0 && by.y === 0) ? undefined : `translate(${by.x} ${by.y})`

/**
 * The SVG operations that write a transform, in the same order as `Geometry.transformAffine`: around
 * the origin, a point is scaled, slanted by skewX and then skewY, then turned. SVG applies its list
 * from the right, so the operations are written turn first.
 */
const transformOperations = (transform: Drawn.Transform): ReadonlyArray<string> => {
  if (Geometry.isMatrix(transform)) {
    const [a, b, c, d, e, f] = transform.matrix
    return [`matrix(${a} ${b} ${c} ${d} ${e} ${f})`]
  }
  const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
  const across = (scale ?? 1) * (scaleX ?? 1)
  const down = (scale ?? 1) * (scaleY ?? 1)
  const parts: ReadonlyArray<string | undefined> = [
    shifted(origin),
    rotation === undefined ? undefined : `rotate(${rotation})`,
    skewY === undefined ? undefined : `skewY(${skewY})`,
    skewX === undefined ? undefined : `skewX(${skewX})`,
    scaleX === undefined && scaleY === undefined
      ? scale === undefined
        ? undefined
        : `scale(${scale})`
      : `scale(${across} ${down})`,
    shifted(origin === undefined ? undefined : { x: -origin.x, y: -origin.y }),
  ]
  return parts.filter((operation) => operation !== undefined)
}

const matrix = ({ a, b, c, d, e, f }: Geometry.Affine) => `matrix(${a} ${b} ${c} ${d} ${e} ${f})`

/** A `transform` attribute for a map, or none for the identity. */
const transformTo = (map: Geometry.Affine) => (Geometry.isIdentity(map) ? "" : ` transform="${matrix(map)}"`)

/** A blur's standard deviation along the frame's axes, as SVG writes it: one number when they match. */
const deviation = ({ x, y }: { readonly x: number; readonly y: number }) => (x === y ? `${x}` : `${x} ${y}`)

const drawGroup = Effect.fnUntraced(function* (
  node: Drawn.Group,
  context: Context,
): Effect.fn.Return<DrawnSvg | undefined, DrawError> {
  const { translate, transform, opacity, clip, shadow, blend, color, mask, children } = node
  const { defs, sight } = context
  const group = Geometry.groupSight(node, sight)
  if (group === undefined) return undefined
  const { inside, back, blurred, cast, view } = group

  const masks =
    mask === undefined
      ? undefined
      : (yield* Effect.forEach(mask, (child, index) =>
          draw(child, { ...context, path: Geometry.maskPath(context.path, index), sight: { toFrame: inside, view } }),
        )).filter((drawn) => drawn !== undefined)
  // A mask with nothing in view lets nothing through, so what it covers isn't drawn, nor needs a
  // font, as `Svg.layout` and `corte check` pass it by.
  if (masks !== undefined && masks.length === 0) return undefined

  // A layer drawn to pixels shows them instead of its children; everything else about the group
  // applies to them as it would to the children.
  const layer = context.layers.get(context.path)
  // Drawn in the order layout says, by `zIndex`, each at the path of its place in the view.
  const placed = layer !== undefined ? [] : (node.order ?? children.map((_, index) => index))
  const drawnChildren =
    layer !== undefined
      ? [
          drawnLeaf(
            drawLayer(layer),
            Geometry.through(
              { left: layer.x, top: layer.y, right: layer.x + layer.width, bottom: layer.y + layer.height },
              inside,
            ),
          ),
        ]
      : yield* Effect.forEach(placed, (index) => {
          const child = children[index]
          return child === undefined
            ? Effect.undefined
            : draw(child, {
                ...context,
                path: Geometry.childPath(node, context.path, index),
                sight: { toFrame: inside, view },
              })
        })
  // Its box goes behind its children, and is the group's own, at its path.
  const backdrop = layer === undefined ? node.backdrop : undefined
  const behind =
    backdrop === undefined ? undefined : yield* draw(backdrop, { ...context, sight: { toFrame: inside, view } })
  const contents = [behind, ...drawnChildren].filter((drawn) => drawn !== undefined)
  const [first, ...rest] = contents
  // Nothing left to show: the group draws nothing.
  if (first === undefined) return undefined
  const content = rest.reduce((box, { box: next }) => Geometry.hull(box, next), first.box)
  const resolved = Geometry.groupBox(node, group, content)
  if (resolved === undefined) return undefined
  const { box, region } = resolved

  const { saturate = 1, hueRotate = 0, brightness = 1, contrast = 1 } = color ?? {}
  const operations: Array<string> = []
  const shift = shifted(translate)
  if (shift !== undefined) operations.push(shift)
  if (transform !== undefined) operations.push(...transformOperations(transform))
  const effects: Array<string> = []
  // Colors first, as CSS filters do, so the blur and the shadow take the adjusted colors.
  if (saturate !== 1) {
    effects.push(`<feColorMatrix type="saturate" values="${saturate}"/>`)
  }
  if (hueRotate !== 0) {
    effects.push(`<feColorMatrix type="hueRotate" values="${hueRotate}"/>`)
  }
  if (brightness !== 1 || contrast !== 1) {
    // Brightness scales each channel; contrast then scales it around the middle gray.
    const slope = brightness * contrast
    const intercept = 0.5 - 0.5 * contrast
    effects.push(
      `<feComponentTransfer>${["R", "G", "B"]
        .map((channel) => `<feFunc${channel} type="linear" slope="${slope}" intercept="${intercept}"/>`)
        .join("")}</feComponentTransfer>`,
    )
  }
  if (blurred !== undefined) effects.push(`<feGaussianBlur stdDeviation="${deviation(blurred)}"/>`)
  if (shadow !== undefined && cast !== undefined) {
    effects.push(
      `<feDropShadow dx="${cast.x}" dy="${cast.y}" stdDeviation="${deviation(cast.deviation)}" ` +
        `flood-color="${shadow.color}" flood-opacity="${shadow.opacity ?? 1}"/>`,
    )
  }

  // A group is written in its own coordinates, as SVG has it, unless it filters. It's then written in
  // the frame's coordinates: it undoes the transforms around it, and draws its children through all
  // of them, so a filter works on the frame's pixels.
  const inFrame = region !== undefined
  const look = [
    opacity === undefined ? "" : ` opacity="${opacity}"`,
    blend === undefined || blend === "normal" ? "" : ` style="mix-blend-mode:${blend}"`,
  ].join("")
  // From the group's own coordinates to the frame's, as the transforms around it and its own write it.
  const forward = [...(Geometry.isIdentity(sight.toFrame) ? [] : [matrix(sight.toFrame)]), ...operations].join(" ")
  const within = (svg: string) => (inFrame && forward !== "" ? `<g transform="${forward}">${svg}</g>` : svg)
  // The clip and the mask live in the group's own coordinates, so they apply inside its transforms.
  let inner = within(contents.map(({ svg }) => svg).join(""))
  if (clip !== undefined) {
    const framing = inFrame && forward !== "" ? ` transform="${forward}"` : ""
    const reference = define(defs, "c", (id) =>
      Geometry.isClipPath(clip)
        ? `<clipPath id="${id}"><path d="${escapeXml(clip.d)}"${framing}/></clipPath>`
        : `<clipPath id="${id}"><rect x="${clip.x}" y="${clip.y}" width="${clip.width}" height="${clip.height}" rx="${clip.radius ?? clip.radiusY ?? 0}"${clip.radiusY === undefined ? "" : ` ry="${clip.radiusY}"`}${framing}/></clipPath>`,
    )
    inner = `<g clip-path="${reference}">${inner}</g>`
  }
  if (masks !== undefined) {
    const reference = define(
      defs,
      "m",
      (id) =>
        `<mask id="${id}" mask-type="alpha" maskUnits="userSpaceOnUse" ` +
        `x="-100000" y="-100000" width="200000" height="200000">${within(masks.map(({ svg }) => svg).join(""))}</mask>`,
    )
    inner = `<g mask="${reference}">${inner}</g>`
  }
  if (region === undefined) {
    // In its own coordinates, its box is square to its axes, and turns with it.
    return drawnLeaf(
      `<g${operations.length === 0 ? "" : ` transform="${operations.join(" ")}"`}${look}>${inner}</g>`,
      box,
    )
  }
  // A filter's region is a box of the frame, so a region in the group's own units, turned and grown
  // with it, can't cut what's inside short.
  const reference = define(
    defs,
    "f",
    (id) =>
      `<filter id="${id}" filterUnits="userSpaceOnUse" x="${region.left}" y="${region.top}" ` +
      `width="${region.right - region.left}" height="${region.bottom - region.top}" color-interpolation-filters="sRGB">` +
      `${effects.join("")}</filter>`,
  )
  inner = `<g filter="${reference}"${look}>${inner}</g>`
  // What undoes the transforms around the group: its own, after what undoes them all.
  return drawnLeaf(
    Geometry.isIdentity(sight.toFrame)
      ? inner
      : `<g${transformTo(Geometry.compose(Geometry.affineOf(node), back))}>${inner}</g>`,
    region,
  )
})

// SVG's default, `contain`, letterboxes the picture inside the box; `cover` fills it and crops.
const aspect = {
  contain: "",
  cover: ` preserveAspectRatio="xMidYMid slice"`,
  fill: ` preserveAspectRatio="none"`,
} as const
// Skia reads `optimizeSpeed` as nearest-neighbor sampling.
const sampled = { smooth: "", pixelated: ` image-rendering="optimizeSpeed"` } as const

const drawLayer = ({ href, x, y, width, height, sampling, opacity }: Layer) =>
  `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect.fill}${sampled[sampling]}` +
  `${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`

// An SVG image, drawn inline as vectors at any size, `fit` in its box as a picture's is: an `<svg>`
// of its own, which clips it to its viewport.
const drawInline = (
  { width: naturalWidth, height: naturalHeight, markup }: Inline,
  { x, y, width, height, opacity, fit }: Drawn.Image | Drawn.Video,
  context: Context,
): DrawnSvg | undefined => {
  const seen = Geometry.rectBox({ x, y, width, height }, opacity, context.sight)
  if (seen === undefined) return undefined
  const svg =
    `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="0 0 ${naturalWidth} ${naturalHeight}"` +
    `${aspect[fit ?? "contain"]}>${markup}</svg>`
  return drawnLeaf(opacity === undefined ? svg : `<g opacity="${opacity}">${svg}</g>`, seen)
}

const draw = Effect.fnUntraced(function* (
  node: Drawn.Node,
  context: Context,
): Effect.fn.Return<DrawnSvg | undefined, DrawError> {
  const { defs, hrefs, path, sight } = context
  // Each leaf is drawn only where it can show: not faded out, not empty, painted, and with its ink,
  // stroke included, in view.
  switch (node._tag) {
    case "Group":
      return yield* drawGroup(node, context)
    case "Rect": {
      const seen = Geometry.shapeBox(node, sight)
      if (seen === undefined) return undefined
      const { x, y, width, height, radius, radiusY } = node
      const corners = ` rx="${radius ?? radiusY ?? 0}"${radiusY === undefined ? "" : ` ry="${radiusY}"`}`
      return drawnLeaf(
        `<rect x="${x}" y="${y}" width="${width}" height="${height}"${corners}${shape(node, defs)}/>`,
        seen,
      )
    }
    case "Ellipse": {
      const seen = Geometry.shapeBox(node, sight)
      if (seen === undefined) return undefined
      const { cx, cy, rx, ry } = node
      return drawnLeaf(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${shape(node, defs)}/>`, seen)
    }
    case "Path": {
      const seen = Geometry.shapeBox(node, sight)
      if (seen === undefined) return undefined
      const { d, fillRule } = node
      const rule = fillRule === undefined ? "" : ` fill-rule="${fillRule}"`
      return drawnLeaf(`<path d="${escapeXml(d)}"${rule}${shape(node, defs)}/>`, seen)
    }
    case "Text":
      return yield* drawText(node, context)
    case "TextPath":
      return yield* drawTextAlong(node, context)
    case "Image":
    case "Video": {
      const { asset, x, y, width, height, opacity, fit, sampling } = node
      const href = node._tag === "Image" ? hrefs.image(asset) : hrefs.video(asset, node.time)
      if (href === undefined) {
        return yield* new MissingAsset({ kind: node._tag === "Image" ? "image" : "video", key: asset })
      }
      if (typeof href === "object") return drawInline(href, node, context)
      const seen = Geometry.rectBox(node, opacity, sight)
      if (seen === undefined) return undefined
      return drawnLeaf(
        `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect[fit ?? "contain"]}` +
          `${sampled[sampling ?? "smooth"]}${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`,
        seen,
      )
    }
    case "Pixels": {
      // Drawn by its source in `Layers.resolveLayers`; a caller that doesn't resolve them shows nothing.
      const drawn = context.layers.get(path)
      if (drawn === undefined) return undefined
      const seen = Geometry.visible(
        sight,
        { left: drawn.x, top: drawn.y, right: drawn.x + drawn.width, bottom: drawn.y + drawn.height },
        drawn.opacity,
      )
      return seen === undefined ? undefined : drawnLeaf(drawLayer(drawn), seen)
    }
  }
})

/**
 * A node as a frame lays it out, for an agent to check what it can't see: where it lands, in the
 * frame's pixels; for text in lines, the size it's drawn at once fitted, and whether its words fit
 * its width there; for what its group placed past the group's box, that box, where the clips
 * around it let that show: what's faded out doesn't.
 *
 * @category rendering
 */
export interface Laid {
  /**
   * Where it is in the frame's tree, as errors name it: `r.0.2` is the third child of the root's
   * first, `r.0~1` the second node of its mask, and `r.3:0.1` the second thing the first texture
   * of the pixels node `r.3` draws.
   */
  readonly node: string
  /** What it is: its tag in the scene IR, `Group`, `Text`, `Image`, and so on. */
  readonly kind: Scene.Node["_tag"]
  /** The identifier a geometry reference can target. */
  readonly id?: string
  /** The oriented box, in corner order, and its enclosing rectangle in frame or texture pixels. */
  readonly geometry?: {
    readonly corners: readonly [Drawn.Point, Drawn.Point, Drawn.Point, Drawn.Point]
    readonly bounds: Geometry.Bounds
  }
  /**
   * What it covers, in the frame's pixels, inside the clips around it; nothing for what draws
   * nothing. In a texture, in the texture's pixels.
   */
  readonly box: Geometry.Bounds | undefined
  /**
   * For text: what it says, the size it's drawn at once fitted, whether each of its words fits the
   * width it's wrapped at (lines taller than its box are layout's to say), the box its lines cover, cut by the same clips and
   * whole, where they are whatever cuts them, and the characters its fonts lack, when it has any.
   * Text along a curve has no lines to fit: only what it says, its size and the characters its font
   * lacks.
   */
  readonly text?: {
    readonly text: string
    readonly fontSize: number
    readonly fits: boolean
    readonly lines: Geometry.Bounds | undefined
    readonly whole: Geometry.Bounds | undefined
    readonly missing?: ReadonlyArray<string>
    /** It names no font and the film declares none, so it can't be drawn. */
    readonly fontless?: true
  }
  /**
   * Where layout put it, in the frame's pixels: its box before its own `translate` and
   * `transform`, which move what's drawn and nothing else. In a texture, in the texture's pixels.
   */
  readonly place?: Geometry.Bounds
  /** A path resolved after layout, with the transform from its coordinates to frame or texture pixels. */
  readonly path?: { readonly d: string; readonly transform: Geometry.Affine }
  /**
   * For a node whose drawing runs past its group's box, or past its own when its room held it
   * smaller than its content, that box, in the frame's pixels: what it runs past.
   */
  readonly overflows?: Geometry.Bounds
  /** For an image or a video, the asset it draws. */
  readonly asset?: Drawn.AssetId
  /**
   * For an image or a video, where its picture lands, so a point of it can be found on the frame:
   * the box it fills in its own coordinates, how it fills it, `contain` (centered whole), `cover`
   * (centered, cropped to the box) or `fill` (stretched), and the map from those coordinates to the
   * frame's pixels, as SVG writes one, `x' = a x + c y + e`, `y' = b x + d y + f`; for a video, the
   * time it shows, in seconds into the video. In a texture, to the texture's pixels.
   */
  readonly picture?: {
    readonly box: Geometry.Bounds
    readonly fit: Scene.Fit
    readonly transform: Geometry.Affine
    readonly time?: number
  }
  /**
   * For what a texture draws, the pixels node it's an input of, the texture's name and its size: a
   * source draws it on the frame as it likes, so its boxes are in the texture's pixels.
   */
  readonly texture?: { readonly node: string; readonly name: string; readonly width: number; readonly height: number }
  /**
   * The view instances it starts, outermost first: each view's name, and what tells its instance
   * apart from another of the same view, the path of the range Effect UI wraps it in where its
   * nodes sit, or this node's. An instance of several nodes is each of them. Nothing for what a
   * frame built by hand holds.
   */
  readonly views?: ReadonlyArray<{ readonly name: string; readonly instance: string }>
  /**
   * For a node that starts a view instance, what it paints, in the frame's pixels: its box with
   * its strokes, blur and shadows, which its box leaves out.
   */
  readonly painted?: Geometry.Bounds
}

// What a group does to what it holds as it draws it: cuts it to its clip and its mask, then blurs it
// and casts its shadow, all in its own coordinates, which `inside` maps to the frame's.
interface Filter {
  readonly inside: Geometry.Affine
  readonly region: Geometry.Bounds | undefined
  readonly blur: number
  readonly shadow: Drawn.Group["shadow"]
}

// Where a box in the frame's pixels shows once the groups around it draw it, innermost first, as
// `drawGroup` does and `paintedOf` measures a group's own: cut, then spread. Nothing for what the
// cuts leave nothing of.
const spread = (box: Geometry.Bounds, filters: ReadonlyArray<Filter>): Geometry.Bounds | undefined =>
  filters.reduceRight<Geometry.Bounds | undefined>((reach, { inside, region, blur, shadow }) => {
    const back = Geometry.invert(inside)
    if (reach === undefined || back === undefined) return undefined
    const own = Geometry.through(reach, back)
    const cut = region === undefined ? own : Geometry.touch(own, region)
    if (cut === undefined) return undefined
    const blurred = Geometry.grow(cut, 3 * Math.max(0, blur))
    const filtered =
      shadow === undefined
        ? blurred
        : Geometry.hull(
            blurred,
            Geometry.grow(Geometry.shift(blurred, shadow.x, shadow.y), 3 * Math.max(0, shadow.blur)),
          )
    return Geometry.through(filtered, inside)
  }, box)

/**
 * Where each node of a frame lands once it's laid out and its text is fitted, in the
 * frame's pixels, root first and a group's mask after what it holds, cut by the clips around it:
 * what `corte inspect --json` prints as `layout`. What a fade or a clip hides whole is left out.
 * What a pixels node's textures draw follows the node, in each texture's pixels.
 *
 * @category rendering
 */
export const layout = (scene: Scene.Frame, fonts: Metrics.Fonts, sizes: Layout.Sizes): ReadonlyArray<Laid> => {
  const laid = Layout.lay(scene, fonts, sizes)
  const found: Array<Laid> = []
  const shows = new Map<string, Geometry.Bounds>()
  const holds = new Map<string, Geometry.Bounds>()
  // `seen`: where the groups above clip what they hold to, in the frame's pixels.
  const visit = (
    node: Drawn.Node,
    path: string,
    outside: Geometry.Affine,
    seen: Geometry.Bounds | undefined,
    texture: Laid["texture"],
    // The blurs and shadows of the groups around it, outermost first, each in its group's
    // coordinates: they spread what it paints.
    filters: ReadonlyArray<Filter>,
    // Its group's coordinates, in the frame's, where layout placed it: outside the group that's its
    // own effects, which `outside` has gone through.
    group: Geometry.Affine = outside,
  ): void => {
    if (Geometry.fadedOut(node)) return
    // A group that's its child's effects is that child, at its path: what it moves, the child shows.
    if (node._tag === "Group" && node.same === true) {
      const [only] = node.children
      if (only === undefined) return
      const inside = Geometry.compose(outside, Geometry.affineOf(node))
      const sight = Geometry.sightOf(node, inside, seen, fonts)
      if (sight === undefined) return
      const { blur = 0, shadow } = node
      const within =
        sight.region !== undefined || blur > 0 || shadow !== undefined
          ? [...filters, { inside, region: sight.region, blur, shadow }]
          : filters
      visit(only, path, inside, sight.children, texture, within, group)
      return
    }
    const here = laid.sources.get(node)
    const source = here?.node
    // What it shows, for what its group placed past it: not what's faded out or paints nothing.
    const showing = Geometry.shownOf(node, fonts)
    const seenShowing = showing === undefined ? undefined : Geometry.through(showing, outside)
    const shown = seenShowing === undefined || seen === undefined ? seenShowing : Geometry.meet(seenShowing, seen)
    if (shown !== undefined) shows.set(path, shown)
    const ink = Geometry.boundsOf(node, fonts)
    const drawn = ink === undefined ? undefined : Geometry.through(ink, outside)
    const box = drawn === undefined || seen === undefined ? drawn : Geometry.meet(drawn, seen)
    // Where layout put it, before its own `translate` and `transform`, in the frame's pixels.
    const placed = here?.box
    const place =
      placed === undefined
        ? undefined
        : Geometry.through(
            { left: placed.x, top: placed.y, right: placed.x + placed.width, bottom: placed.y + placed.height },
            group,
          )
    // The view instances that start here, and what they paint.
    const starts = source === undefined ? [] : DrawnBy.of(source)
    // A range is shared by the nodes at its top, siblings, and by every copy of it a film places,
    // as a nest played twice: where its nodes sit in this frame tells the copies apart.
    const parent = path.replace(/[.~][^.~]*$/, "")
    const views = starts.map(({ view, range }) => ({
      name: view,
      instance: range === undefined ? path : `${parent} ${range}`,
    }))
    const paint = starts.length === 0 ? undefined : Geometry.paintedOf(node, fonts)
    // Cut and spread by each group around it in turn: a clip cuts before its group's shadow casts.
    const painted = paint === undefined ? undefined : spread(Geometry.through(paint, outside), filters)
    const id = source === undefined || source._tag === "LinkedPath" ? undefined : source.id
    const geometry =
      id === undefined || placed === undefined
        ? undefined
        : (() => {
            const { x, y, width, height } = placed
            const transform =
              node._tag === "Group"
                ? Geometry.compose(outside, Geometry.affineOf(node))
                : outside === group
                  ? Geometry.compose(outside, Geometry.moved(x, y))
                  : outside
            return {
              corners: [
                Geometry.pointThrough({ x: 0, y: 0 }, transform),
                Geometry.pointThrough({ x: width, y: 0 }, transform),
                Geometry.pointThrough({ x: width, y: height }, transform),
                Geometry.pointThrough({ x: 0, y: height }, transform),
              ] as const,
              bounds: Geometry.through({ left: 0, top: 0, right: width, bottom: height }, transform),
            }
          })()
    const add = (entry: Laid) => {
      const viewed = views.length === 0 ? entry : { ...entry, views, ...(painted === undefined ? {} : { painted }) }
      const at = {
        ...viewed,
        ...(place === undefined ? {} : { place }),
        ...(id === undefined ? {} : { id }),
        ...(geometry === undefined ? {} : { geometry }),
      }
      found.push(texture === undefined ? at : { ...at, texture })
    }
    // Along a curve, its characters are checked as any text's; it has no lines to fit or keep in.
    if (node._tag === "TextPath") {
      const shaped = Metrics.inspectLine(
        fonts,
        [{ text: node.text, key: node.family, size: node.fontSize }],
        node.letterSpacing ?? 0,
      )
      const missing = missingGlyphs(shaped.missing)
      const text = {
        text: node.text,
        fontSize: node.fontSize,
        fits: true,
        lines: undefined,
        whole: undefined,
        ...(missing.length === 0 ? {} : { missing }),
        ...(node.family === undefined && fonts.defaultFamily === undefined && node.fontSize > 0
          ? { fontless: true as const }
          : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    if (node._tag === "Text") {
      const { bounds, lines: set } = layoutText(node, fonts)
      const own = Geometry.through(
        { left: bounds.left, top: bounds.top, right: bounds.left + bounds.width, bottom: bounds.bottom },
        outside,
      )
      const lines = seen === undefined ? own : Geometry.meet(own, seen)
      const shaped = inspectLines(fonts, set, node.letterSpacing ?? 0)
      const missing = missingGlyphs(shaped.map(({ missing }) => missing).join(""))
      const fontless = node.family === undefined && fonts.defaultFamily === undefined && node.fontSize > 0
      const { maxWidth } = node
      const text = {
        text: node.text,
        fontSize: node.fontSize,
        fits: maxWidth === undefined || set.every(({ width }) => width <= maxWidth + 1e-6),
        lines,
        whole: own,
        ...(missing.length === 0 ? {} : { missing }),
        ...(fontless ? { fontless: true as const } : {}),
      }
      add({ node: path, kind: node._tag, box, text })
      return
    }
    if (node._tag !== "Group") {
      add({
        node: path,
        kind: source?._tag ?? node._tag,
        box,
        ...(node._tag === "Path" && source?._tag === "LinkedPath" ? { path: { d: node.d, transform: outside } } : {}),
        ...(node._tag === "Image" || node._tag === "Video"
          ? {
              asset: node.asset,
              picture: {
                box: { left: node.x, top: node.y, right: node.x + node.width, bottom: node.y + node.height },
                fit: node.fit ?? "contain",
                transform: outside,
                ...(node._tag === "Video" ? { time: node.time } : {}),
              },
            }
          : {}),
      })
      // A texture draws what it holds to pixels of its own, cut at its edges; what the clips around
      // the node hide whole shows none of them.
      if (node._tag === "Pixels" && box !== undefined) {
        node.inputs?.forEach(({ name, width, height, children }, input) => {
          // As the frame's own, its boxes aren't cut at its edges, so what runs past them shows.
          const into = { node: path, name, width, height }
          children.forEach((child, index) =>
            visit(child, `${Geometry.inputPath(path, input)}.${index}`, Geometry.identity, undefined, into, []),
          )
        })
      }
      return
    }
    const inside = Geometry.compose(outside, Geometry.affineOf(node))
    // The box it lays its children out in, where they're drawn: moved and turned with them.
    if (placed !== undefined) {
      holds.set(path, Geometry.through({ left: 0, top: 0, right: placed.width, bottom: placed.height }, inside))
    }
    const sight = Geometry.sightOf(node, inside, seen, fonts)
    if (sight === undefined) return
    const { region, children: shownWithin } = sight
    const { blur = 0, shadow } = node
    const within =
      region !== undefined || blur > 0 || shadow !== undefined
        ? [...filters, { inside, region, blur, shadow }]
        : filters
    // What it shows is cut by its own clip and mask too.
    add({
      node: path,
      kind: source?._tag ?? node._tag,
      box: box === undefined || shownWithin === undefined ? box : Geometry.meet(box, shownWithin),
    })
    node.children.forEach((child, index) =>
      visit(child, Geometry.childPath(node, path, index), inside, shownWithin, texture, within),
    )
    // A mask is drawn in the group's coordinates, cut by the clip, not by itself.
    node.mask?.forEach((child, index) =>
      visit(child, Geometry.maskPath(path, index), inside, sight.mask, texture, filters),
    )
  }
  visit(laid.frame.root, Geometry.rootPath, Geometry.identity, undefined, undefined, [])
  // What layout placed past its group's box, and still shows there: a clip, a mask or a fade can
  // hide it.
  const groups = new Map(
    laid.findings.flatMap(({ kind, node, group }) =>
      kind === "overflow" && group !== undefined ? [[node, group]] : [],
    ),
  )
  if (groups.size === 0) return found
  return found.map((entry) => {
    const group = groups.get(entry.node)
    const within = group === undefined ? undefined : holds.get(group)
    const shown = shows.get(entry.node)
    return within === undefined || shown === undefined || !Geometry.runsPast(shown, within)
      ? entry
      : { ...entry, overflows: within }
  })
}

/**
 * A scene frame as SVG: its text laid out with the declared fonts' metrics, its pictures and pixels
 * referred to as `hrefs` says, and its layers as `Layers.resolveLayers` drew them. It writes only
 * what can change one of the frame's pixels: a node faded out, empty, out of view or clipped away
 * is left out, and so is a group left with nothing to show. Filters work on the frame's pixels, so
 * a blur or a shadow under a turn or a zoom covers all it reaches; under a skew, or a turn of an
 * uneven scale, a blur stays round on the frame, where SVG would stretch it with the group.
 *
 * @category rendering
 */
export const render = Effect.fnUntraced(function* ({
  scene,
  fonts,
  hrefs,
  layers = noLayers,
}: {
  readonly scene: Drawn.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  /** The frame's layers, drawn by `Layers.resolveLayers`. Without them, a layer draws as a plain group. */
  readonly layers?: Layers
}) {
  const { width, height, root } = scene
  const fallback = fonts.defaultFamily === undefined ? undefined : yield* Geometry.faceOf(fonts, fonts.defaultFamily)
  const defs: Definitions = { entries: [] }
  const frame = { left: 0, top: 0, right: width, bottom: height }
  const contents = yield* draw(root, {
    fonts,
    defs,
    hrefs,
    layers,
    path: Geometry.rootPath,
    sight: { toFrame: Geometry.identity, view: frame },
  })
  const definitions = defs.entries.length === 0 ? "" : `<defs>${defs.entries.join("")}</defs>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}"${fallback === undefined ? "" : faceAttributes(fallback)}>${definitions}${contents?.svg ?? ""}</svg>\n`
  )
})
