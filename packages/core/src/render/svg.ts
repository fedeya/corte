import { Effect, Schema } from "effect"
import type * as Scene from "../scene.ts"
import * as Metrics from "../text/metrics.ts"

/** A frame names a font, image or video its composition never declared. */
export class MissingAsset extends Schema.TaggedError<MissingAsset>()("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video"]),
  name: Schema.String,
}) {
  override get message(): string {
    return `${this.kind === "font" ? "Font" : this.kind === "image" ? "Image" : "Video"} "${this.name}" is not declared in the composition assets`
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

interface Context {
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
  readonly defs: Definitions
}

const escapeXml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

const define = (defs: Definitions, prefix: string, body: (id: string) => string) => {
  const id = `${prefix}${defs.entries.length}`
  defs.entries.push(body(id))
  return `url(#${id})`
}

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

const transformPoint = (group: Scene.GroupNode) => ([px, py]: readonly [number, number]): readonly [number, number] => {
  let px2 = px
  let py2 = py
  const { transform, translate } = group
  if (transform !== undefined) {
    const { scale = 1, rotation = 0, origin = { x: 0, y: 0 } } = transform
    const radians = rotation * Math.PI / 180
    const dx = (px - origin.x) * scale
    const dy = (py - origin.y) * scale
    px2 = origin.x + dx * Math.cos(radians) - dy * Math.sin(radians)
    py2 = origin.y + dx * Math.sin(radians) + dy * Math.cos(radians)
  }
  return translate === undefined ? [px2, py2] : [px2 + translate.x, py2 + translate.y]
}

/** The box a node covers in its parent's coordinates, as the stack places it. */
export const boundsOf = (node: Scene.Node, fonts: Metrics.Fonts): Bounds | undefined => {
  switch (node.kind) {
    case "rect":
    case "image":
    case "video": {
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
      const { bounds } = layoutText(node, fonts)
      const pad = paddingOf(node.paint.box)
      const extra = node.paint.box === undefined ? { x: 0, y: 0 } : pad
      return { left: bounds.left - extra.x, top: bounds.top - extra.y, right: bounds.left + bounds.width + extra.x, bottom: bounds.bottom + extra.y }
    }
    case "group": {
      const inner = node.stack === undefined
        ? union(node.children.map((child) => boundsOf(child, fonts)))
        : union(stackPlacement(node, fonts).map(({ bounds, offset }) => bounds === undefined ? undefined : {
          left: bounds.left + offset.x, top: bounds.top + offset.y, right: bounds.right + offset.x, bottom: bounds.bottom + offset.y,
        }))
      if (inner === undefined) return undefined
      const clipped = node.clip === undefined || "d" in node.clip ? inner : {
        left: Math.max(inner.left, node.clip.x),
        top: Math.max(inner.top, node.clip.y),
        right: Math.min(inner.right, node.clip.x + node.clip.width),
        bottom: Math.min(inner.bottom, node.clip.y + node.clip.height),
      }
      const corners = [
        [clipped.left, clipped.top], [clipped.right, clipped.top], [clipped.left, clipped.bottom], [clipped.right, clipped.bottom],
      ] as const
      const moved = corners.map(transformPoint(node))
      return {
        left: Math.min(...moved.map(([x]) => x)),
        top: Math.min(...moved.map(([, y]) => y)),
        right: Math.max(...moved.map(([x]) => x)),
        bottom: Math.max(...moved.map(([, y]) => y)),
      }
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
  const { defs } = context
  const operations: Array<string> = []
  if (translate !== undefined) operations.push(`translate(${translate.x} ${translate.y})`)
  if (transform !== undefined) {
    const { scale, rotation, origin } = transform
    if (origin !== undefined) operations.push(`translate(${origin.x} ${origin.y})`)
    if (rotation !== undefined) operations.push(`rotate(${rotation})`)
    if (scale !== undefined) operations.push(`scale(${scale})`)
    if (origin !== undefined) operations.push(`translate(${-origin.x} ${-origin.y})`)
  }
  const placed = stack === undefined
    ? children.map((child) => ({ child, offset: undefined }))
    : stackPlacement(node, context.fonts).map(({ child, offset }) => ({ child, offset }))
  const contents = yield* Effect.forEach(placed, Effect.fnUntraced(function* ({ child, offset }) {
    const drawn = yield* draw(child, context)
    return offset === undefined || (offset.x === 0 && offset.y === 0) || drawn === ""
      ? drawn
      : `<g transform="translate(${offset.x} ${offset.y})">${drawn}</g>`
  }))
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
  if (blur !== undefined && blur > 0) effects.push(`<feGaussianBlur stdDeviation="${blur}"/>`)
  if (shadow !== undefined) {
    effects.push(`<feDropShadow dx="${shadow.x}" dy="${shadow.y}" stdDeviation="${shadow.blur}" ` +
      `flood-color="${shadow.color}" flood-opacity="${shadow.opacity ?? 1}"/>`)
  }
  const filter = effects.length === 0 ? "" : ` filter="${define(defs, "f", (id) =>
    `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${effects.join("")}</filter>`)}"`
  const masks = mask === undefined ? undefined : yield* Effect.forEach(mask, (child) => draw(child, context))
  const masked = masks === undefined ? "" : ` mask="${define(defs, "m", (id) => `<mask id="${id}" mask-type="alpha" ` +
    `maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">${masks.join("")}</mask>`)}"`
  const attributes = [
    operations.length === 0 ? "" : ` transform="${operations.join(" ")}"`,
    opacity === undefined ? "" : ` opacity="${opacity}"`,
    blend === undefined || blend === "normal" ? "" : ` style="mix-blend-mode:${blend}"`,
  ].join("")
  // The clip, mask and filter live in the group's own coordinates, so they apply inside the transform.
  let inner = contents.join("")
  if (clip !== undefined) {
    const reference = define(defs, "c", (id) => "d" in clip
      ? `<clipPath id="${id}"><path d="${escapeXml(clip.d)}"/></clipPath>`
      : `<clipPath id="${id}"><rect x="${clip.x}" y="${clip.y}" width="${clip.width}" height="${clip.height}" rx="${clip.radius ?? 0}"/></clipPath>`)
    inner = `<g clip-path="${reference}">${inner}</g>`
  }
  if (masked !== "") inner = `<g${masked}>${inner}</g>`
  if (filter !== "") inner = `<g${filter}>${inner}</g>`
  return `<g${attributes}>${inner}</g>`
})

// SVG's default, `contain`, letterboxes the picture inside the box; `cover` fills it and crops.
const aspect = { contain: "", cover: ` preserveAspectRatio="xMidYMid slice"`, fill: ` preserveAspectRatio="none"` } as const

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
      return yield* drawText(node, context)
    case "image":
    case "video": {
      const { asset, x, y, width, height, opacity, fit } = node.paint
      const href = node.kind === "image" ? hrefs.image(asset) : hrefs.video(asset, node.paint.time)
      if (href === undefined) return yield* new MissingAsset({ kind: node.kind, name: asset })
      if (width === 0 || height === 0) return ""
      return `<image x="${x}" y="${y}" width="${width}" height="${height}"${aspect[fit ?? "contain"]}` +
        `${opacity === undefined ? "" : ` opacity="${opacity}"`} xlink:href="${href}"/>`
    }
  }
})

/** Every video frame a scene shows, so a backend can fetch them before it draws. */
export const videoFrames = (scene: Scene.Frame): ReadonlyArray<{ readonly asset: Scene.AssetId; readonly time: number }> => {
  const found: Array<{ readonly asset: Scene.AssetId; readonly time: number }> = []
  const visit = (node: Scene.Node): void => {
    if (node.kind === "video") found.push({ asset: node.paint.asset, time: node.paint.time })
    if (node.kind === "group") {
      node.children.forEach(visit)
      node.mask?.forEach(visit)
    }
  }
  visit(scene.root)
  return found
}

export const render = Effect.fnUntraced(function* ({ scene, fonts, hrefs }: {
  readonly scene: Scene.Frame
  /** The declared fonts: the keys text may name, their faces, and the metrics boxes are sized with. */
  readonly fonts: Metrics.Fonts
  readonly hrefs: Hrefs
}) {
  const { width, height, root } = scene
  const fallback = yield* faceOf(fonts, fonts.defaultFamily)
  const defs: Definitions = { entries: [] }
  const contents = yield* draw(root, { fonts, hrefs, defs })
  const definitions = defs.entries.length === 0 ? "" : `<defs>${defs.entries.join("")}</defs>`
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}"${faceAttributes(fallback)}>${definitions}${contents}</svg>\n`
})
