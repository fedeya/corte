import { Effect, Schema } from "effect"
import * as Filters from "../internal/filters.ts"
import * as Png from "../internal/png.ts"
import type * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

const assetKinds = { font: "Font", image: "Image", video: "Video", source: "Source of pixels" } as const

/** A frame names a font, image, video or source of pixels its composition never declared. */
export class MissingAsset extends Schema.TaggedError<MissingAsset>()("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video", "source"]),
  name: Schema.String,
}) {
  override get message(): string {
    return `${assetKinds[this.kind]} "${this.name}" is not declared in the composition assets`
  }
}

/** How the SVG refers to the frame's pixels: each backend embeds or registers them its own way. */
export interface Hrefs {
  readonly image: (asset: Scene.AssetId) => string | undefined
  readonly video: (asset: Scene.AssetId, time: number) => string | undefined
}

/** Per-frame `<defs>`: gradients, clips, masks and filters, each under an id unique to the frame. */
interface Definitions {
  readonly entries: Array<string>
}

/** A layer drawn to pixels: their image href, and the box they cover in the layer group's own coordinates. */
export interface Layer {
  readonly href: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly sampling: Scene.Sampling
  readonly opacity?: number
}

/**
 * A frame's layers, drawn: `resolveLayers` makes them, and `render` shows each in place of its
 * group's children. Keyed by where each layer group is in the frame.
 */
export type Layers = ReadonlyMap<string, Layer>

const noLayers: Layers = new Map()

// Where a node is in its frame: the root, then a child's index or a mask's, at every level down.
const rootPath = "r"
const childPath = (path: string, index: number) => `${path}.${index}`
const maskPath = (path: string, index: number) => `${path}~${index}`

interface Context {
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  readonly defs: Definitions
  readonly layers: Layers
  /** Where the node being drawn is in the frame. */
  readonly path: string
  /** The frame's size: what of it a filter can show. */
  readonly viewport: Scene.Viewport
  /** From the coordinates the node is drawn in to the frame's pixels. */
  readonly toFrame: Affine
}

const escapeXml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** Adds a definition and returns its id, for what refers to it by `#id`. */
const identify = (defs: Definitions, prefix: string, body: (id: string) => string) => {
  const id = `${prefix}${defs.entries.length}`
  defs.entries.push(body(id))
  return id
}

const define = (defs: Definitions, prefix: string, body: (id: string) => string) => `url(#${identify(defs, prefix, body)})`

const stops = (gradient: Scene.Gradient) => gradient.stops.map(({ offset, color, opacity }) =>
  `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? "" : ` stop-opacity="${opacity}"`}/>`).join("")

const paint = (fill: Scene.Fill, defs: Definitions): string => {
  if (typeof fill === "string") return fill
  return fill.kind === "linear"
    ? define(defs, "g", (id) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
      `x1="${fill.from.x}" y1="${fill.from.y}" x2="${fill.to.x}" y2="${fill.to.y}">${stops(fill)}</linearGradient>`)
    : define(defs, "g", (id) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
      `cx="${fill.center.x}" cy="${fill.center.y}" r="${fill.radius}"` +
      (fill.radiusY === undefined || fill.radius === 0 ? "" : ` gradientTransform="translate(${fill.center.x} ${fill.center.y}) ` +
        `scale(1 ${fill.radiusY / fill.radius}) translate(${-fill.center.x} ${-fill.center.y})"`) +
      `>${stops(fill)}</radialGradient>`)
}

const strokeOf = (stroke: Scene.Stroke | undefined) =>
  stroke === undefined || stroke.width === 0 ? "" : ` stroke="${stroke.color}" stroke-width="${stroke.width}"` +
    (stroke.cap === undefined ? "" : ` stroke-linecap="${stroke.cap}"`) +
    (stroke.join === undefined ? "" : ` stroke-linejoin="${stroke.join}"`) +
    (stroke.dash === undefined ? "" : ` stroke-dasharray="${stroke.dash.join(" ")}"`) +
    (stroke.dashOffset === undefined ? "" : ` stroke-dashoffset="${stroke.dashOffset}"`) +
    (stroke.opacity === undefined ? "" : ` stroke-opacity="${stroke.opacity}"`)

const shape = (
  { fill, stroke, opacity }: { readonly fill?: Scene.Fill; readonly stroke?: Scene.Stroke; readonly opacity?: number },
  defs: Definitions,
) => [
  ` fill="${fill === undefined ? "none" : paint(fill, defs)}"`,
  strokeOf(stroke),
  opacity === undefined ? "" : ` opacity="${opacity}"`,
].join("")

// Text names fonts by the composition's keys; renderers pick faces by family, weight and style.
const faceOf = (fonts: Metrics.Fonts, key: string) => {
  const metrics = fonts.families[key]
  return metrics === undefined ? Effect.fail(new MissingAsset({ kind: "font", name: key })) : Effect.succeed(metrics)
}

const faceAttributes = ({ face }: Metrics.Metrics) =>
  ` font-family="${escapeXml(face.family)}" font-weight="${face.weight}"${face.style === "normal" ? "" : ` font-style="${face.style}"`}`

// Text layout: lines, wrapping and boxes, from the declared fonts' metrics (kerning aside).

const paddingOf = (box: Scene.TextBox | undefined) => {
  const padding = box?.padding ?? 0
  return typeof padding === "number" ? { x: padding, y: padding } : padding
}

interface Piece {
  readonly run: Scene.Run
  readonly runIndex: number
  readonly text: string
}

interface Placed {
  readonly run: Scene.Run
  readonly text: string
  readonly size: number
  readonly key: string
  readonly ascent: number
  readonly descent: number
  readonly pad: { readonly x: number; readonly y: number }
  readonly width: number
  /** Where the piece starts, and its baseline, once the line is placed. */
  readonly x: number
  readonly baseline: number
}

interface Line {
  readonly pieces: ReadonlyArray<Placed>
  readonly badges: boolean
  readonly left: number
  readonly width: number
  readonly baseline: number
  readonly top: number
  readonly bottom: number
}

/** Where every piece of every line goes, and the box the text covers. */
const layoutText = (node: Scene.TextNode, fonts: Metrics.Fonts) => {
  const { x, fontSize, anchor, letterSpacing = 0, lineHeight = 1.2, maxWidth, baseline: from = "first" } = node.paint
  const lineKey = node.paint.family ?? fonts.defaultFamily
  const extentOf = (key: string, size: number) => {
    const metrics = fonts.families[key]
    return { ascent: (metrics?.ascent ?? 0.9) * size, descent: (metrics?.descent ?? 0.25) * size }
  }
  const runs: ReadonlyArray<Scene.Run> = node.runs ?? [{ text: node.text }]
  const measure = (run: Scene.Run, text: string) => {
    const size = run.fontSize ?? fontSize
    const key = run.family ?? lineKey
    return { size, key, width: Metrics.width(fonts, text, size, key, letterSpacing) }
  }

  // Split into lines at "\n", then wrap each at spaces. A badge is one unbreakable piece.
  const lines: Array<Array<Piece>> = [[]]
  runs.forEach((run, runIndex) => {
    const parts = run.box === undefined ? run.text.split("\n") : [run.text.replaceAll("\n", " ")]
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part !== "") lines.at(-1)?.push({ run, runIndex, text: part })
    })
  })
  const wrapped = maxWidth === undefined ? lines : lines.flatMap((pieces) => {
    const words = pieces.flatMap((piece) => piece.run.box !== undefined
      ? [piece]
      : (piece.text.match(/\s+|\S+/g) ?? []).map((text) => ({ ...piece, text })))
    const result: Array<Array<Piece>> = [[]]
    let width = 0
    for (const word of words) {
      const blank = word.run.box === undefined && word.text.trim() === ""
      const pad = word.run.box === undefined ? 0 : paddingOf(word.run.box).x * 2
      const wordWidth = measure(word.run, word.text).width + pad
      const current = result.at(-1) ?? []
      if (!blank && width > 0 && width + wordWidth > maxWidth) {
        // Spaces where a line breaks belong to neither line.
        while (current.length > 0 && current.at(-1)?.run.box === undefined && current.at(-1)?.text.trim() === "") current.pop()
        result.push([word])
        width = wordWidth
        continue
      }
      if (blank && current.length === 0) continue
      current.push(word)
      width += wordWidth
    }
    return result
  })

  // Text that grows upward puts its last line on `y`.
  const y = node.paint.y - (from === "last" ? (wrapped.length - 1) * fontSize * lineHeight : 0)
  const placed = wrapped.map((pieces, index): Line => {
    // Consecutive words of one run draw as one stretch again.
    const merged: Array<Piece> = []
    for (const piece of pieces) {
      const last = merged.at(-1)
      if (last !== undefined && last.runIndex === piece.runIndex && piece.run.box === undefined) {
        merged[merged.length - 1] = { ...last, text: last.text + piece.text }
      } else merged.push(piece)
    }
    const baseline = y + index * fontSize * lineHeight
    const line = extentOf(lineKey, fontSize)
    const middle = (line.descent - line.ascent) / 2
    const measured = merged.map((piece) => {
      const { size, key, width } = measure(piece.run, piece.text)
      return { ...piece, size, key, width, ...extentOf(key, size), pad: paddingOf(piece.run.box) }
    })
    const width = measured.reduce((total, { width, run, pad }) => total + width + (run.box === undefined ? 0 : pad.x * 2), 0)
    const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x
    let cursor = left
    const placedPieces = measured.map((entry): Placed => {
      const badge = entry.run.box !== undefined
      if (badge) cursor += entry.pad.x
      const start = cursor
      cursor += entry.width + (badge ? entry.pad.x : 0)
      return { ...entry, x: start, baseline: badge ? baseline + middle - (entry.descent - entry.ascent) / 2 : baseline }
    })
    const extents = placedPieces.length === 0 ? [{ top: baseline - line.ascent, bottom: baseline + line.descent }]
      : placedPieces.map(({ baseline, ascent, descent }) => ({ top: baseline - ascent, bottom: baseline + descent }))
    return {
      pieces: placedPieces,
      badges: placedPieces.some(({ run }) => run.box !== undefined),
      left,
      width,
      baseline,
      top: Math.min(...extents.map(({ top }) => top)),
      bottom: Math.max(...extents.map(({ bottom }) => bottom)),
    }
  })
  const left = Math.min(...placed.map((line) => line.left))
  const right = Math.max(...placed.map((line) => line.left + line.width))
  return {
    lines: placed,
    simple: placed.length === 1 && !(placed[0]?.badges ?? false),
    bounds: { left, top: placed[0]?.top ?? y, width: right - left, bottom: placed.at(-1)?.bottom ?? y },
  }
}

const rectAround = (
  box: Scene.TextBox,
  area: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  defs: Definitions,
) => {
  const pad = paddingOf(box)
  return `<rect x="${area.left - pad.x}" y="${area.top - pad.y}" width="${area.width + pad.x * 2}" ` +
    `height="${area.height + pad.y * 2}" rx="${box.radius ?? 0}"${shape(box, defs)}/>`
}

const drawText = Effect.fnUntraced(function* (node: Scene.TextNode, context: Context) {
  const { fonts, defs } = context
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, box } = node.paint
  if (fontSize === 0) return ""
  const lineFace = yield* faceOf(fonts, node.paint.family ?? fonts.defaultFamily)
  const layout = layoutText(node, fonts)
  const styled = node.runs !== undefined
  const span = Effect.fnUntraced(function* (piece: Placed, position: string) {
    const { run } = piece
    const runFace = run.family === undefined ? "" : faceAttributes(yield* faceOf(fonts, run.family))
    const runSize = run.fontSize === undefined ? "" : ` font-size="${run.fontSize}"`
    const runFill = run.fill === undefined ? "" : ` fill="${paint(run.fill, defs)}"`
    const runOpacity = run.opacity === undefined ? "" : ` opacity="${run.opacity}"`
    const attributes = `${position}${runSize}${runFill}${runFace}${runOpacity}`
    return attributes === "" ? escapeXml(piece.text) : `<tspan${attributes}>${escapeXml(piece.text)}</tspan>`
  })
  // One line without badges flows as SVG text, so the renderer's own shaping sets its width.
  // Several lines start a chunk each at `x`, still anchored by the renderer. Lines with badges place
  // every piece themselves.
  const body = layout.simple && !styled ? escapeXml(node.text)
    : layout.simple ? (yield* Effect.forEach(layout.lines[0]?.pieces ?? [], (piece) => span(piece, ""))).join("")
    : (yield* Effect.forEach(layout.lines, Effect.fnUntraced(function* (line) {
      if (line.badges) {
        return (yield* Effect.forEach(line.pieces, (piece) => span(piece, ` x="${piece.x}" y="${piece.baseline}"`))).join("")
      }
      const pieces = yield* Effect.forEach(line.pieces, (piece) => span(piece, ""))
      return `<tspan x="${x}" y="${line.baseline}"${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}>${pieces.join("")}</tspan>`
    }))).join("")
  const align = !layout.simple || anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`
  const position = layout.simple ? ` x="${x}" y="${y}"` : ""
  const { bounds } = layout
  const textBox = box === undefined ? "" : rectAround(box, {
    left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.bottom - bounds.top,
  }, defs)
  const badges = layout.lines.flatMap(({ pieces }) => pieces).flatMap(({ run, x, baseline, ascent, descent, width }) =>
    run.box === undefined ? [] : [rectAround(run.box, { left: x, top: baseline - ascent, width, height: ascent + descent }, defs)])
    .join("")
  const boxed = textBox !== "" || badges !== ""
  // Keep spaces as written: a caption or a code line means its double spaces.
  const text = `<text${position} font-size="${fontSize}" fill="${paint(fill, defs)}"${boxed ? "" : ` opacity="${opacity}"`}` +
    `${faceAttributes(lineFace)}${align}${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}` +
    `${strokeOf(stroke)} xml:space="preserve">${body}</text>`
  // A label fades as one: its text with its box and badges.
  return boxed ? `<g${opacity === 1 ? "" : ` opacity="${opacity}"`}>${textBox}${badges}${text}</g>` : text
})

// Text along a curve: the renderer sets each glyph on the curve, so nothing is measured here.
const drawTextAlong = Effect.fnUntraced(function* (node: Scene.TextPathNode, context: Context) {
  const { fonts, defs } = context
  const { x, y, fontSize, fill, opacity = 1, anchor, letterSpacing, stroke, path } = node.paint
  if (fontSize === 0) return ""
  const face = yield* faceOf(fonts, node.paint.family ?? fonts.defaultFamily)
  const curve = identify(defs, "t", (id) => `<path id="${id}" d="${escapeXml(path.d)}"/>`)
  return `<text transform="translate(${x} ${y})" font-size="${fontSize}" fill="${paint(fill, defs)}" opacity="${opacity}"` +
    `${faceAttributes(face)}${anchor === undefined || anchor === "start" ? "" : ` text-anchor="${anchor}"`}` +
    `${letterSpacing === undefined ? "" : ` letter-spacing="${letterSpacing}"`}${strokeOf(stroke)} xml:space="preserve">` +
    `<textPath xlink:href="#${curve}" startOffset="${(path.offset ?? 0) * 100}%">${escapeXml(node.text)}</textPath></text>`
})

// Bounds: the box a node covers in its parent's coordinates, for stacks.

interface Bounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

const union = (all: ReadonlyArray<Bounds | undefined>): Bounds | undefined => {
  const present = all.filter((bounds) => bounds !== undefined)
  return present.length === 0 ? undefined : {
    left: Math.min(...present.map(({ left }) => left)),
    top: Math.min(...present.map(({ top }) => top)),
    right: Math.max(...present.map(({ right }) => right)),
    bottom: Math.max(...present.map(({ bottom }) => bottom)),
  }
}

// Every point a path's commands visit, control points included: a bounding box that may be a
// little generous around curves and arcs.
const pathPoints = (d: string): ReadonlyArray<readonly [number, number]> => {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []
  const points: Array<readonly [number, number]> = []
  let command = "M"
  let x = 0
  let y = 0
  let start: readonly [number, number] = [0, 0]
  let index = 0
  const number = () => Number(tokens[index++] ?? 0)
  while (index < tokens.length) {
    const token = tokens[index] ?? ""
    if (/^[a-zA-Z]$/.test(token)) {
      command = token
      index++
      if (command === "Z" || command === "z") {
        x = start[0]
        y = start[1]
        continue
      }
    }
    const relative = command === command.toLowerCase()
    const base = (dx: number, dy: number) => relative ? [x + dx, y + dy] as const : [dx, dy] as const
    switch (command.toUpperCase()) {
      case "M":
      case "L":
      case "T": {
        const point = base(number(), number())
        points.push(point)
        ;[x, y] = point
        if (command.toUpperCase() === "M") {
          start = point
          command = relative ? "l" : "L"
        }
        break
      }
      case "H": {
        x = relative ? x + number() : number()
        points.push([x, y])
        break
      }
      case "V": {
        y = relative ? y + number() : number()
        points.push([x, y])
        break
      }
      case "C": {
        const one = base(number(), number())
        const two = base(number(), number())
        const end = base(number(), number())
        points.push(one, two, end)
        ;[x, y] = end
        break
      }
      case "S":
      case "Q": {
        const control = base(number(), number())
        const end = base(number(), number())
        points.push(control, end)
        ;[x, y] = end
        break
      }
      case "A": {
        const rx = Math.abs(number())
        const ry = Math.abs(number())
        index += 3
        const end = base(number(), number())
        points.push([x - rx, y - ry], [x + rx, y + ry], [end[0] - rx, end[1] - ry], [end[0] + rx, end[1] + ry])
        ;[x, y] = end
        break
      }
      default:
        index++
    }
  }
  return points
}

// Transforms: one affine map per group, which the SVG, the bounds and the layers all agree on.

/** An affine map as SVG writes one: x' = a x + c y + e, y' = b x + d y + f. */
interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

const moved = (x: number, y: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y })

/** `outer` after `inner`: a point goes through `inner` first. */
const compose = (outer: Affine, inner: Affine): Affine => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  e: outer.a * inner.e + outer.c * inner.f + outer.e,
  f: outer.b * inner.e + outer.d * inner.f + outer.f,
})

const degrees = (angle: number) => angle * Math.PI / 180

/**
 * A transform's map and the SVG operations that write it, in one order: around the origin, a
 * point is scaled, slanted by skewX and then skewY, then turned. SVG applies its list from the
 * right, so the operations are written turn first.
 */
const transformOf = (transform: Scene.Transform): { readonly affine: Affine; readonly operations: ReadonlyArray<string> } => {
  if ("matrix" in transform) {
    const [a, b, c, d, e, f] = transform.matrix
    return { affine: { a, b, c, d, e, f }, operations: [`matrix(${a} ${b} ${c} ${d} ${e} ${f})`] }
  }
  const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
  const across = (scale ?? 1) * (scaleX ?? 1)
  const down = (scale ?? 1) * (scaleY ?? 1)
  const turn = degrees(rotation ?? 0)
  const parts: ReadonlyArray<readonly [Affine, string | undefined]> = [
    [moved(origin?.x ?? 0, origin?.y ?? 0), origin === undefined ? undefined : `translate(${origin.x} ${origin.y})`],
    [{ a: Math.cos(turn), b: Math.sin(turn), c: -Math.sin(turn), d: Math.cos(turn), e: 0, f: 0 }, rotation === undefined ? undefined : `rotate(${rotation})`],
    [{ a: 1, b: Math.tan(degrees(skewY ?? 0)), c: 0, d: 1, e: 0, f: 0 }, skewY === undefined ? undefined : `skewY(${skewY})`],
    [{ a: 1, b: 0, c: Math.tan(degrees(skewX ?? 0)), d: 1, e: 0, f: 0 }, skewX === undefined ? undefined : `skewX(${skewX})`],
    [{ a: across, b: 0, c: 0, d: down, e: 0, f: 0 }, scaleX === undefined && scaleY === undefined
      ? scale === undefined ? undefined : `scale(${scale})`
      : `scale(${across} ${down})`],
    [moved(-(origin?.x ?? 0), -(origin?.y ?? 0)), origin === undefined ? undefined : `translate(${-origin.x} ${-origin.y})`],
  ]
  return {
    affine: parts.reduce((outer, [inner]) => compose(outer, inner), identity),
    operations: parts.flatMap(([, operation]) => operation === undefined ? [] : [operation]),
  }
}

/** What a group's translate and transform do to its children, in the order `drawGroup` writes them. */
const affineOf = ({ translate, transform }: Scene.GroupNode): Affine => {
  const shift = translate === undefined ? identity : moved(translate.x, translate.y)
  return transform === undefined ? shift : compose(shift, transformOf(transform).affine)
}

/** The most a map stretches anything, in any direction: its largest singular value. */
const stretchOf = ({ a, b, c, d }: Affine) => {
  const sum = a * a + b * b + c * c + d * d
  const determinant = a * d - b * c
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * determinant * determinant))) / 2)
}

/** The map that undoes `map`, or nothing for one that flattens the plane to a line or a point. */
const invert = ({ a, b, c, d, e, f }: Affine): Affine | undefined => {
  const determinant = a * d - b * c
  if (!(Math.abs(determinant) > 1e-12)) return undefined
  return {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  }
}

const isIdentity = ({ a, b, c, d, e, f }: Affine) => a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0

/** The box that holds `bounds` once `map` moves it: around its four corners. */
const mapBounds = ({ a, b, c, d, e, f }: Affine, { left, top, right, bottom }: Bounds): Bounds => {
  const corners = [[left, top], [right, top], [left, bottom], [right, bottom]] as const
  const moved = corners.map(([x, y]) => [a * x + c * y + e, b * x + d * y + f] as const)
  return {
    left: Math.min(...moved.map(([x]) => x)),
    top: Math.min(...moved.map(([, y]) => y)),
    right: Math.max(...moved.map(([x]) => x)),
    bottom: Math.max(...moved.map(([, y]) => y)),
  }
}

/** The box a group's children cover in its own coordinates, where its stack puts them, inside its clip. */
const contentOf = (group: Scene.GroupNode, fonts: Metrics.Fonts): Bounds | undefined => {
  const inner = group.stack === undefined
    ? union(group.children.map((child) => boundsOf(child, fonts)))
    : union(stackPlacement(group, fonts).map(({ bounds, offset }) => bounds === undefined ? undefined : {
      left: bounds.left + offset.x, top: bounds.top + offset.y, right: bounds.right + offset.x, bottom: bounds.bottom + offset.y,
    }))
  const { clip } = group
  return inner === undefined || clip === undefined || "d" in clip ? inner : {
    left: Math.max(inner.left, clip.x),
    top: Math.max(inner.top, clip.y),
    right: Math.min(inner.right, clip.x + clip.width),
    bottom: Math.min(inner.bottom, clip.y + clip.height),
  }
}

/** The box a node covers in its parent's coordinates, as the stack places it. */
export const boundsOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  switch (node.kind) {
    case "rect":
    case "image":
    case "video":
    case "pixels": {
      const { x, y, width, height } = node.paint
      return { left: x, top: y, right: x + width, bottom: y + height }
    }
    case "ellipse": {
      const { cx, cy, rx, ry } = node.paint
      return { left: cx - rx, top: cy - ry, right: cx + rx, bottom: cy + ry }
    }
    case "path": {
      const points = pathPoints(node.paint.d)
      return points.length === 0 ? undefined : {
        left: Math.min(...points.map(([x]) => x)),
        top: Math.min(...points.map(([, y]) => y)),
        right: Math.max(...points.map(([x]) => x)),
        bottom: Math.max(...points.map(([, y]) => y)),
      }
    }
    case "text": {
      if (node.paint.fontSize === 0) return undefined
      if (Scene.isTextPath(node)) {
        const { x, y, fontSize, path } = node.paint
        const points = pathPoints(path.d)
        if (points.length === 0) return undefined
        // The curve's box, grown by a line on every side: the glyphs stand on it and lean out of it.
        return {
          left: x + Math.min(...points.map(([px]) => px)) - fontSize,
          top: y + Math.min(...points.map(([, py]) => py)) - fontSize,
          right: x + Math.max(...points.map(([px]) => px)) + fontSize,
          bottom: y + Math.max(...points.map(([, py]) => py)) + fontSize,
        }
      }
      const { bounds } = layoutText(node, fonts)
      const pad = paddingOf(node.paint.box)
      const extra = node.paint.box === undefined ? { x: 0, y: 0 } : pad
      return { left: bounds.left - extra.x, top: bounds.top - extra.y, right: bounds.left + bounds.width + extra.x, bottom: bounds.bottom + extra.y }
    }
    case "group": {
      const content = contentOf(node, fonts)
      return content === undefined ? undefined : mapBounds(affineOf(node), content)
    }
  }
}

/** Where a stack puts each child: the offset that moves its bounds into its slot. */
const stackPlacement = (group: Scene.GroupNode, fonts: Metrics.Fonts) => {
  const { direction = "column", gap = 0, align = "start", justify = "start" } = group.stack ?? {}
  const column = direction === "column"
  const measured = group.children.map((child) => ({ child, bounds: boundsOf(child, fonts) }))
  const sized = measured.filter(({ bounds }) => bounds !== undefined)
  const main = (bounds: Bounds) => column ? bounds.bottom - bounds.top : bounds.right - bounds.left
  const cross = (bounds: Bounds) => column ? bounds.right - bounds.left : bounds.bottom - bounds.top
  const total = sized.reduce((sum, { bounds }) => sum + (bounds === undefined ? 0 : main(bounds)), 0) + gap * Math.max(0, sized.length - 1)
  let cursor = justify === "center" ? -total / 2 : justify === "end" ? -total : 0
  return measured.map(({ child, bounds }) => {
    if (bounds === undefined) return { child, bounds, offset: { x: 0, y: 0 } }
    const span = cross(bounds)
    const across = align === "center" ? -span / 2 : align === "end" ? -span : 0
    const along = cursor
    cursor += main(bounds) + gap
    const offset = column
      ? { x: across - bounds.left, y: along - bounds.top }
      : { x: along - bounds.left, y: across - bounds.top }
    return { child, bounds, offset }
  })
}

const drawGroup = Effect.fnUntraced(function* (node: Scene.GroupNode, context: Context): Effect.fn.Return<string, MissingAsset> {
  const { translate, transform, opacity, clip, blur, shadow, blend, color, mask, stack, children } = node
  const { defs, viewport } = context
  const operations: Array<string> = []
  if (translate !== undefined) operations.push(`translate(${translate.x} ${translate.y})`)
  if (transform !== undefined) operations.push(...transformOf(transform).operations)
  const inside = compose(context.toFrame, affineOf(node))
  // A layer drawn to pixels shows them instead of its children; everything else about the group
  // applies to them as it would to the children.
  const layer = context.layers.get(context.path)
  const placed = layer !== undefined ? [] : stack === undefined
    ? children.map((child) => ({ child, offset: undefined }))
    : stackPlacement(node, context.fonts).map(({ child, offset }) => ({ child, offset }))
  const contents = layer !== undefined ? [drawLayer(layer)] : yield* Effect.forEach(placed, Effect.fnUntraced(function* ({ child, offset }, index) {
    const drawn = yield* draw(child, {
      ...context,
      path: childPath(context.path, index),
      toFrame: offset === undefined ? inside : compose(inside, moved(offset.x, offset.y)),
    })
    return offset === undefined || (offset.x === 0 && offset.y === 0) || drawn === ""
      ? drawn
      : `<g transform="translate(${offset.x} ${offset.y})">${drawn}</g>`
  }))
  // Filters work on the frame's pixels, so their blurs and shadows are measured there: a length
  // along each of the frame's axes is this many pixels once drawn.
  const { a, b, c, d } = inside
  const across = Math.hypot(a, c)
  const down = Math.hypot(b, d)
  // How far the blur and the shadow carry what's drawn, in the frame's pixels.
  let reachX = 0
  let reachY = 0
  const effects: Array<string> = []
  // Colors first, as CSS filters do, so the blur and the shadow take the adjusted colors.
  if (color?.saturate !== undefined && color.saturate !== 1) effects.push(`<feColorMatrix type="saturate" values="${color.saturate}"/>`)
  if (color?.hueRotate !== undefined && color.hueRotate !== 0) effects.push(`<feColorMatrix type="hueRotate" values="${color.hueRotate}"/>`)
  const brightness = color?.brightness ?? 1
  const contrast = color?.contrast ?? 1
  if (brightness !== 1 || contrast !== 1) {
    // Brightness scales each channel; contrast then scales it around the middle gray.
    const slope = brightness * contrast
    const intercept = 0.5 - 0.5 * contrast
    effects.push(`<feComponentTransfer>${["R", "G", "B"].map((channel) =>
      `<feFunc${channel} type="linear" slope="${slope}" intercept="${intercept}"/>`).join("")}</feComponentTransfer>`)
  }
  if (blur !== undefined && blur > 0) {
    effects.push(`<feGaussianBlur stdDeviation="${deviation(blur * across, blur * down)}"/>`)
    reachX += 3 * blur * across
    reachY += 3 * blur * down
  }
  if (shadow !== undefined) {
    const dx = a * shadow.x + c * shadow.y
    const dy = b * shadow.x + d * shadow.y
    effects.push(`<feDropShadow dx="${dx}" dy="${dy}" stdDeviation="${deviation(shadow.blur * across, shadow.blur * down)}" ` +
      `flood-color="${shadow.color}" flood-opacity="${shadow.opacity ?? 1}"/>`)
    reachX += Math.abs(dx) + 3 * shadow.blur * across
    reachY += Math.abs(dy) + 3 * shadow.blur * down
  }
  const masks = mask === undefined
    ? undefined
    : yield* Effect.forEach(mask, (child, index) => draw(child, { ...context, path: maskPath(context.path, index), toFrame: inside }))
  const masked = masks === undefined ? "" : ` mask="${define(defs, "m", (id) => `<mask id="${id}" mask-type="alpha" ` +
    `maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">${masks.join("")}</mask>`)}"`
  const look = [
    opacity === undefined ? "" : ` opacity="${opacity}"`,
    blend === undefined || blend === "normal" ? "" : ` style="mix-blend-mode:${blend}"`,
  ].join("")
  // The clip and the mask live in the group's own coordinates, so they apply inside the transform.
  let inner = contents.join("")
  if (clip !== undefined) {
    const reference = define(defs, "c", (id) => "d" in clip
      ? `<clipPath id="${id}"><path d="${escapeXml(clip.d)}"/></clipPath>`
      : `<clipPath id="${id}"><rect x="${clip.x}" y="${clip.y}" width="${clip.width}" height="${clip.height}" rx="${clip.radius ?? 0}"/></clipPath>`)
    inner = `<g clip-path="${reference}">${inner}</g>`
  }
  if (masked !== "") inner = `<g${masked}>${inner}</g>`
  if (effects.length === 0) return `<g${operations.length === 0 ? "" : ` transform="${operations.join(" ")}"`}${look}>${inner}</g>`

  // The filter lives in the frame's coordinates, with a region that is a box of the frame: the
  // group undoes the transforms around it, filters, and draws its children through all of them.
  // resvg filters on a layer as big as the region and keeps every group inside within two frames
  // of that layer's corner. A region in the group's own units, grown by half of all it holds and
  // turned with it, started so far off the frame that clipped and faded groups inside came out
  // cut where that limit fell, or made resvg abort.
  const outside = invert(context.toFrame)
  // Flattened to a line or a point, the group shows nothing.
  if (outside === undefined || invert(inside) === undefined) return ""
  const content = layer !== undefined
    ? { left: layer.x, top: layer.y, right: layer.x + layer.width, bottom: layer.y + layer.height }
    : contentOf(node, context.fonts)
  // What the frame shows, and around it whatever the effects carry into it.
  const shown: Bounds = { left: -reachX - 1, top: -reachY - 1, right: viewport.width + reachX + 1, bottom: viewport.height + reachY + 1 }
  const region = content === undefined ? shown : overlap(shown, aroundContent(mapBounds(inside, content), reachX + 1, reachY + 1))
  // All of it off the frame, the group shows nothing either.
  if (region === undefined) return ""
  const filter = define(defs, "f", (id) => `<filter id="${id}" filterUnits="userSpaceOnUse" x="${region.left}" y="${region.top}" ` +
    `width="${region.right - region.left}" height="${region.bottom - region.top}" color-interpolation-filters="sRGB">` +
    `${effects.join("")}</filter>`)
  const through = [...isIdentity(context.toFrame) ? [] : [matrix(context.toFrame)], ...operations]
  const filtered = `<g filter="${filter}">${through.length === 0 ? inner : `<g transform="${through.join(" ")}">${inner}</g>`}</g>`
  return `<g${look}>${isIdentity(context.toFrame) ? filtered : `<g transform="${matrix(outside)}">${filtered}</g>`}</g>`
})

/** A blur's standard deviation along the frame's axes, as SVG writes it: one number when they match. */
const deviation = (x: number, y: number) => x === y ? `${x}` : `${x} ${y}`

const matrix = ({ a, b, c, d, e, f }: Affine) => `matrix(${a} ${b} ${c} ${d} ${e} ${f})`

/** Where two boxes overlap, or nothing when they don't. */
const overlap = (one: Bounds, other: Bounds): Bounds | undefined => {
  const box = {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  }
  return box.right > box.left && box.bottom > box.top ? box : undefined
}

/**
 * The box a filter may draw around what a group holds: half its size again on every side, as the
 * old region in the group's own units gave strokes, glyphs and shadows that the bounds leave out,
 * and never less than the effects reach.
 */
const aroundContent = (box: Bounds, reachX: number, reachY: number): Bounds => {
  const x = Math.max((box.right - box.left) / 2, reachX)
  const y = Math.max((box.bottom - box.top) / 2, reachY)
  return { left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y }
}

// SVG's default, `contain`, letterboxes the picture inside the box; `cover` fills it and crops.
const aspect = { contain: "", cover: ` preserveAspectRatio="xMidYMid slice"`, fill: ` preserveAspectRatio="none"` } as const
// Both renderers read `optimizeSpeed` as nearest-neighbor sampling.
const sampled = { smooth: "", pixelated: ` image-rendering="optimizeSpeed"` } as const

const drawLayer = ({ href, x, y, width, height, sampling, opacity }: Layer) =>
  `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect.fill}${sampled[sampling]}` +
  `${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`

const draw = Effect.fnUntraced(function* (node: Scene.Node, context: Context): Effect.fn.Return<string, MissingAsset> {
  const { defs, hrefs } = context
  switch (node.kind) {
    case "group":
      return yield* drawGroup(node, context)
    case "rect": {
      const { x, y, width, height, radius = 0 } = node.paint
      if (width === 0 || height === 0) return ""
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}"${shape(node.paint, defs)}/>`
    }
    case "ellipse": {
      const { cx, cy, rx, ry } = node.paint
      if (rx === 0 || ry === 0) return ""
      return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${shape(node.paint, defs)}/>`
    }
    case "path":
      return `<path d="${escapeXml(node.paint.d)}"${shape(node.paint, defs)}/>`
    case "text":
      return Scene.isTextPath(node) ? yield* drawTextAlong(node, context) : yield* drawText(node, context)
    case "image":
    case "video": {
      const { asset, x, y, width, height, opacity, fit, sampling } = node.paint
      const href = node.kind === "image" ? hrefs.image(asset) : hrefs.video(asset, node.paint.time)
      if (href === undefined) return yield* new MissingAsset({ kind: node.kind, name: asset })
      if (width === 0 || height === 0) return ""
      return `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect[fit ?? "contain"]}` +
        `${sampled[sampling ?? "smooth"]}${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`
    }
    case "pixels": {
      // Drawn by its source in `resolveLayers`; a rasterizer that doesn't resolve them shows nothing.
      const drawn = context.layers.get(context.path)
      return drawn === undefined ? "" : drawLayer(drawn)
    }
  }
})

/**
 * Every video frame a scene shows, so a backend can fetch them before it draws. Layers already
 * drawn to pixels show none of theirs.
 */
export const videoFrames = (
  scene: Scene.Frame,
  layers: Layers = noLayers,
): ReadonlyArray<{ readonly asset: Scene.AssetId; readonly time: number }> => {
  const found: Array<{ readonly asset: Scene.AssetId; readonly time: number }> = []
  const visit = (node: Scene.Node, path: string): void => {
    if (node.kind === "video") found.push({ asset: node.paint.asset, time: node.paint.time })
    if (node.kind === "group") {
      if (!layers.has(path)) node.children.forEach((child, index) => visit(child, childPath(path, index)))
      node.mask?.forEach((child, index) => visit(child, maskPath(path, index)))
    }
  }
  visit(scene.root, rootPath)
  return found
}

// Layers: groups drawn to pixels of their own, which the frame then shows as images.

const hasBitmaps = (node: Scene.Node): boolean => node.kind === "pixels" ||
  node.kind === "group" && (node.layer !== undefined || node.children.some(hasBitmaps) || (node.mask?.some(hasBitmaps) ?? false))

/** What a frame draws to pixels before its SVG: a layer group, or pixels from a source. */
type Placement =
  | {
    readonly kind: "layer"
    readonly node: Scene.GroupNode
    readonly layer: Scene.Layer
    readonly path: string
    /** From the layer's own coordinates to the frame's pixels. */
    readonly toFrame: Affine
  }
  | {
    readonly kind: "pixels"
    readonly node: Scene.PixelsNode
    readonly path: string
    /** From the coordinates the node's box is in to the frame's pixels. */
    readonly toFrame: Affine
  }

/** The layers and pixels a frame draws itself. The ones inside its layers are theirs to draw. */
const layersIn = (root: Scene.GroupNode, fonts: Metrics.Fonts): ReadonlyArray<Placement> => {
  const found: Array<Placement> = []
  const visit = (node: Scene.Node, path: string, outside: Affine): void => {
    if (node.kind === "pixels") found.push({ kind: "pixels", node, path, toFrame: outside })
    if (node.kind !== "group") return
    const inside = compose(outside, affineOf(node))
    // A layer's mask is drawn in the frame, over its pixels.
    node.mask?.forEach((child, index) => visit(child, maskPath(path, index), inside))
    if (node.layer !== undefined) {
      found.push({ kind: "layer", node, layer: node.layer, path, toFrame: inside })
      return
    }
    const placed = node.stack === undefined
      ? node.children.map((child) => ({ child, offset: { x: 0, y: 0 } }))
      : stackPlacement(node, fonts)
    placed.forEach(({ child, offset }, index) => visit(child, childPath(path, index), compose(inside, moved(offset.x, offset.y))))
  }
  if (hasBitmaps(root)) visit(root, rootPath, identity)
  return found
}

// Grid edges that land on a whole pixel stay there, whatever the floating point says.
const tolerance = 1e-6

/**
 * Where a layer's pixels go: a frame as big as the one the layer is in, so a rasterizer draws it on
 * the surface it already has, with the layer's children on a grid of `resolution` pixels a unit.
 * The grid covers what the frame can show of the layer, from the layer's own origin.
 */
const planLayer = ({ node, layer, toFrame }: Extract<Placement, { readonly kind: "layer" }>, { width, height }: Scene.Viewport) => {
  const { a, b, c, d, e, f } = toFrame
  const determinant = a * d - b * c
  // Scaled to nothing, the layer shows nothing.
  if (!(Math.abs(determinant) > 1e-12)) return undefined
  // The frame's corners in the layer's own coordinates.
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x = 0, y = 0]) => [
    (d * (x - e) - c * (y - f)) / determinant,
    (a * (y - f) - b * (x - e)) / determinant,
  ] as const)
  const left = Math.min(...corners.map(([x]) => x))
  const right = Math.max(...corners.map(([x]) => x))
  const top = Math.min(...corners.map(([, y]) => y))
  const bottom = Math.max(...corners.map(([, y]) => y))
  // Never finer than the frame shows the layer in any direction, and at least one pixel across.
  let resolution = Math.max(Math.min(layer.resolution ?? 1, stretchOf(toFrame)), 1 / Math.max(right - left, bottom - top))
  const grid = (share: number) => ({
    x: Math.floor(left * share + tolerance),
    y: Math.floor(top * share + tolerance),
    columns: Math.max(1, Math.ceil(right * share - tolerance) - Math.floor(left * share + tolerance)),
    rows: Math.max(1, Math.ceil(bottom * share - tolerance) - Math.floor(top * share + tolerance)),
  })
  let cells = grid(resolution)
  // A turned layer can need more pixels than the frame has: it gets as many as fit.
  if (cells.columns > width || cells.rows > height) {
    resolution = Math.min(resolution, Math.max(1, width - 1) / (right - left), Math.max(1, height - 1) / (bottom - top))
    cells = grid(resolution)
  }
  const columns = Math.min(width, cells.columns)
  const rows = Math.min(height, cells.rows)
  const children: ReadonlyArray<Scene.Node> = node.stack === undefined
    ? node.children
    : [{ kind: "group", stack: node.stack, children: node.children }]
  return {
    frame: Scene.frame({ width, height }, {
      kind: "group",
      translate: { x: -cells.x, y: -cells.y },
      transform: { scale: resolution },
      children,
    }),
    columns,
    rows,
    /** The grid cell of the top-left pixel, from the layer's origin. */
    corner: { column: cells.x, row: cells.y },
    place: { x: cells.x / resolution, y: cells.y / resolution, width: columns / resolution, height: rows / resolution },
  }
}

// A source never draws more pixels a side than this, however big its box is shown.
const largestCanvas = 4096

/**
 * How many pixels a source draws its box with: as many as the frame shows the box with in its
 * most stretched direction, or a `resolution` share of them. Nothing for a box out of the frame.
 */
const planPixels = ({ node, toFrame }: Extract<Placement, { readonly kind: "pixels" }>, { width, height }: Scene.Viewport) => {
  const { x, y, width: across, height: down, resolution = 1 } = node.paint
  const { a, b, c, d, e, f } = toFrame
  const corners = [[x, y], [x + across, y], [x, y + down], [x + across, y + down]].map(([px = 0, py = 0]) => [a * px + c * py + e, b * px + d * py + f] as const)
  const outside = corners.every(([cx]) => cx < 0) || corners.every(([cx]) => cx > width) ||
    corners.every(([, cy]) => cy < 0) || corners.every(([, cy]) => cy > height)
  const share = Math.min(resolution, stretchOf(toFrame))
  if (outside || across === 0 || down === 0 || !(share > 0)) return undefined
  const size = (length: number) => Math.min(largestCanvas, Math.max(1, Math.ceil(length * share - tolerance)))
  return { columns: size(across), rows: size(down) }
}

/** The top-left `columns` × `rows` of RGBA pixels `width` wide. */
const crop = (pixels: Uint8Array, width: number, columns: number, rows: number): Uint8Array => {
  if (columns === width) return pixels.subarray(0, columns * rows * 4)
  const cropped = new Uint8Array(columns * rows * 4)
  for (let row = 0; row < rows; row++) {
    cropped.set(pixels.subarray(row * width * 4, (row * width + columns) * 4), row * columns * 4)
  }
  return cropped
}

/**
 * Draws a frame's layers and its pixels from sources, innermost first, for `render` to show. A
 * rasterizer passes `draw`, which draws a frame whose own layers are already drawn as straight
 * RGBA over transparency, `register`, which makes a PNG an image it can draw, under the href it
 * returns, and the composition's declared `sources`. A frame without either costs one walk of its tree.
 */
export const resolveLayers = <E>({ scene, fonts, sources, draw: drawFrame, register }: {
  readonly scene: Scene.Frame
  readonly fonts: Metrics.Fonts
  readonly sources: ReadonlyMap<string, Pixels.Drawer>
  readonly draw: (frame: Scene.Frame, layers: Layers) => Effect.Effect<Uint8Array, E>
  readonly register: (png: Uint8Array) => Effect.Effect<string, E>
}): Effect.Effect<Layers, E | MissingAsset | Pixels.SourceFailed> => {
  const resolve: (frame: Scene.Frame) => Effect.Effect<Layers, E | MissingAsset | Pixels.SourceFailed> = Effect.fnUntraced(function* (frame) {
    const placements = layersIn(frame.root, fonts)
    if (placements.length === 0) return noLayers
    const drawn = new Map<string, Layer>()
    for (const placement of placements) {
      if (placement.kind === "pixels") {
        const { paint } = placement.node
        const plan = planPixels(placement, frame)
        if (plan === undefined) continue
        const source = sources.get(paint.source)
        if (source === undefined) return yield* new MissingAsset({ kind: "source", name: paint.source })
        const canvas = { width: plan.columns, height: plan.rows, rgba: new Uint8Array(plan.columns * plan.rows * 4) }
        const inputs = new Map<string, Pixels.Canvas>()
        for (const input of placement.node.inputs ?? []) {
          const scene = Scene.frame({ width: input.width, height: input.height }, Scene.group(input.children))
          const rgba = yield* drawFrame(scene, yield* resolve(scene))
          inputs.set(input.name, { width: input.width, height: input.height, rgba })
        }
        yield* source.fill(canvas, paint.params ?? {}, inputs)
        const href = yield* register(Png.encode(canvas))
        drawn.set(placement.path, {
          href, x: paint.x, y: paint.y, width: paint.width, height: paint.height, sampling: paint.sampling ?? "smooth",
          ...(paint.opacity === undefined ? {} : { opacity: paint.opacity }),
        })
        continue
      }
      const plan = planLayer(placement, frame)
      if (plan === undefined) continue
      const pixels = yield* drawFrame(plan.frame, yield* resolve(plan.frame))
      if (pixels.length !== frame.width * frame.height * 4) {
        return yield* Effect.die(new Error(`A layer drew ${pixels.length} bytes; a ${frame.width}×${frame.height} RGBA frame has ${frame.width * frame.height * 4}`))
      }
      const rgba = crop(pixels, frame.width, plan.columns, plan.rows)
      if (placement.layer.filters !== undefined) {
        Filters.apply({ rgba, width: plan.columns, height: plan.rows, ...plan.corner }, placement.layer.filters)
      }
      const href = yield* register(Png.encode({ width: plan.columns, height: plan.rows, rgba }))
      drawn.set(placement.path, { href, ...plan.place, sampling: placement.layer.sampling ?? "smooth" })
    }
    return drawn
  })
  return resolve(scene)
}

export const render = Effect.fnUntraced(function* ({ scene, fonts, hrefs, layers = noLayers }: {
  readonly scene: Scene.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  /** The frame's layers, drawn by `resolveLayers`. Without them, a layer draws as a plain group. */
  readonly layers?: Layers
}) {
  const { width, height, root } = scene
  const fallback = yield* faceOf(fonts, fonts.defaultFamily)
  const defs: Definitions = { entries: [] }
  const contents = yield* draw(root, { fonts, hrefs, defs, layers, path: rootPath, viewport: { width, height }, toFrame: identity })
  const definitions = defs.entries.length === 0 ? "" : `<defs>${defs.entries.join("")}</defs>`
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}"${faceAttributes(fallback)}>${definitions}${contents}</svg>\n`
})
