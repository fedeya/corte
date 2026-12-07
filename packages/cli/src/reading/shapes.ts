import { DOMParser, MIME_TYPE, XMLSerializer, type Element } from "@xmldom/xmldom"
import { Resvg } from "@resvg/resvg-js"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

// `corte find drawing.svg --point x,y`: the shapes an SVG draws under a point, top first, each
// with its fill, its box and its outline as a path, in the drawing's own pixels, so a film can clip
// a picture to "the frame's inside" or place something on "the glove" by the drawing's own
// geometry, not by numbers found by eye. A traced drawing has no names: asking at a point or two
// is how its shapes are told apart.
//
// resvg's parser (usvg) reads the SVG first and writes it back plain, as corte draws it: its CSS
// applied, its shapes and text turned to paths of absolute moves, lines and curves, its transforms
// matrices. What lies under the point is then asked of resvg itself, so it is what is drawn there,
// whatever clips, masks or hides what: each shape's fill and stroke painted a color of its own,
// with nothing faded or blurred, a one-pixel picture drawn at the point without smoothing, and the
// shape whose color shows there taken away, until nothing shows.

/** A point in a picture's pixels, from its left and top edges. */
export const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type Point = typeof Point.Type

const pointParts = (text: string) => {
  const parts = text.split(",").map((part) => part.trim())
  const numbers = parts.map(Number)
  return parts.length === 2 && parts.every((part) => part !== "") && numbers.every(Number.isFinite)
    ? numbers
    : undefined
}

/** `x,y` in a picture's pixels, as `--point` takes it. */
export const PointText = Schema.String.check(
  Schema.makeFilter(
    (text) => pointParts(text) !== undefined || `A point is x,y in the picture's pixels, 2000,1200; got "${text}"`,
  ),
).pipe(
  Schema.decodeTo(
    Point,
    SchemaTransformation.transform({
      decode: (text: string): Point => {
        const [x = 0, y = 0] = pointParts(text) ?? []
        return { x, y }
      },
      encode: ({ x, y }: Point) => `${x},${y}`,
    }),
  ),
)

/** A box in the drawing's pixels. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** One shape under the point. */
export interface Shape {
  /** Which shape it is, counted from 1 in the order the drawing draws them. */
  readonly shape: number
  /** Its id in the file, when it has one. */
  readonly id?: string
  /** The ids of the groups it is in, outermost first. */
  readonly groups: ReadonlyArray<string>
  /** A `path`, or a `picture` the drawing embeds, which takes its whole box. */
  readonly kind: "path" | "picture"
  /** Whether the point is on its fill or on its stroke. */
  readonly hit: "fill" | "stroke"
  /** Its fill: a color, `gradient` or `pattern`; none when it has none. */
  readonly fill?: string
  /** Its stroke, when it has one: its color, `gradient` or `pattern`, and its width in the drawing's pixels. */
  readonly stroke?: { readonly color: string; readonly width: number }
  /** Its outline's box, without its stroke, in the drawing's pixels. */
  readonly box: Box
  /** Its outline as path data, in the drawing's pixels: what `clip({ d })` takes in a group drawn at the drawing's size. */
  readonly d: string
}

/** What lies under a point of a drawing. */
export interface Under {
  readonly width: number
  readonly height: number
  /** The shapes the point is on, top first. */
  readonly shapes: ReadonlyArray<Shape>
}

/** A point off the drawing. */
export class PointOutsideError extends Schema.TaggedError<PointOutsideError>("corte/cli/PointOutsideError")(
  "PointOutsideError",
  { point: Point, width: Schema.Finite, height: Schema.Finite },
) {
  override get message(): string {
    return `The point ${this.point.x},${this.point.y} is off the drawing, which is ${this.width}×${this.height}: give it inside 0,0 and ${this.width},${this.height}`
  }
}

/** A file `--point` can't list the shapes of: not an SVG, or one resvg can't read. */
export class NotAVectorError extends Schema.TaggedError<NotAVectorError>("corte/cli/NotAVectorError")(
  "NotAVectorError",
  { file: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.file}: ${this.reason}. --point lists the shapes an SVG draws; a PNG, a JPEG or a video is pixels, with no shapes to list`
  }
}

/** An affine transform, as SVG's `matrix(a b c d e f)`. */
type Matrix = readonly [number, number, number, number, number, number]

const identity: Matrix = [1, 0, 0, 1, 0, 0]

/** `outer` after `inner`: a point through `inner`, then through `outer`. */
const times = (outer: Matrix, inner: Matrix): Matrix => {
  const [a, b, c, d, e, f] = outer
  const [g, h, i, j, k, l] = inner
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f]
}

const apply = ([a, b, c, d, e, f]: Matrix, x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f })

const numbers = (text: string | null) =>
  (text ?? "")
    .trim()
    .split(/[\s,]+/)
    .filter((part) => part !== "")
    .map(Number)

/** An element's own transform: usvg writes every one as a matrix. */
const transformOf = (element: Element): Matrix => {
  const written = /^\s*matrix\(([^)]*)\)\s*$/.exec(element.getAttribute("transform") ?? "")
  const [a, b, c, d, e, f] = numbers(written?.[1] ?? null)
  return a === undefined || b === undefined || c === undefined || d === undefined || e === undefined || f === undefined
    ? identity
    : [a, b, c, d, e, f]
}

/** From the root's user units to the drawing's pixels, by its viewBox and how it fits its size. */
const rootMatrix = (root: Element, width: number, height: number): Matrix => {
  const [x = 0, y = 0, w = width, h = height] = numbers(root.getAttribute("viewBox"))
  if (!(w > 0 && h > 0)) return identity
  const [align = "xMidYMid", fit = "meet"] = aspect(root)
  if (align === "none") return [width / w, 0, 0, height / h, (-x * width) / w, (-y * height) / h]
  const scale = fit === "slice" ? Math.max(width / w, height / h) : Math.min(width / w, height / h)
  const share = (part: string) => (part === "Min" ? 0 : part === "Max" ? 1 : 0.5)
  const across = share(align.slice(1, 4))
  const down = share(align.slice(5, 8))
  return [scale, 0, 0, scale, -x * scale + (width - w * scale) * across, -y * scale + (height - h * scale) * down]
}

const aspect = (root: Element) =>
  (root.getAttribute("preserveAspectRatio") ?? "")
    .trim()
    .split(/\s+/)
    .filter((part) => part !== "")

const round = (value: number) => Math.round(value * 100) / 100
const tenth = (value: number) => Math.round(value * 10) / 10

/**
 * A path usvg wrote, its points through `matrix`, and its outline's box: usvg's paths are moves,
 * lines, quadratic and cubic curves and closes, each with absolute points.
 */
const placed = (d: string, matrix: Matrix) => {
  const tokens = d.trim().split(/[\s,]+/)
  const out: Array<string> = []
  const xs: Array<number> = []
  const ys: Array<number> = []
  let from = { x: 0, y: 0 }
  let index = 0
  const point = () => {
    const x = Number(tokens[index])
    const y = Number(tokens[index + 1])
    index += 2
    return apply(matrix, x, y)
  }
  const reach = (p: { x: number; y: number }) => {
    xs.push(p.x)
    ys.push(p.y)
  }
  while (index < tokens.length) {
    const command = tokens[index++] ?? ""
    if (command === "Z") {
      out.push("Z")
      continue
    }
    const count = command === "C" ? 3 : command === "Q" ? 2 : 1
    const points = Array.from({ length: count }, point)
    out.push(`${command} ${points.map(({ x, y }) => `${round(x)} ${round(y)}`).join(" ")}`)
    const end = points.at(-1) ?? from
    reach(end)
    // A curve bulges past its ends where it turns, on each axis on its own.
    if (command === "Q" || command === "C") {
      for (const axis of ["x", "y"] as const) {
        const values = [from, ...points].map((p) => p[axis])
        for (const t of turns(values)) (axis === "x" ? xs : ys).push(bezier(values, t))
      }
    }
    from = end
  }
  return {
    d: out.join(" "),
    box:
      xs.length === 0
        ? undefined
        : {
            left: tenth(Math.min(...xs)),
            top: tenth(Math.min(...ys)),
            right: tenth(Math.max(...xs)),
            bottom: tenth(Math.max(...ys)),
          },
  }
}

/** A quadratic or cubic Bézier's value at t, from its points on one axis. */
const bezier = (values: ReadonlyArray<number>, t: number): number => {
  const [p0 = 0, p1 = 0, p2 = 0, p3] = values
  const s = 1 - t
  return p3 === undefined
    ? s * s * p0 + 2 * s * t * p1 + t * t * p2
    : s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3
}

/** Where, strictly inside it, a curve on one axis turns: where its derivative is zero. */
const turns = (values: ReadonlyArray<number>): ReadonlyArray<number> => {
  const [p0 = 0, p1 = 0, p2 = 0, p3] = values
  const inside = (t: number) => t > 0 && t < 1
  if (p3 === undefined) {
    const denominator = p0 - 2 * p1 + p2
    return denominator === 0 ? [] : [(p0 - p1) / denominator].filter(inside)
  }
  // 3(-p0 + 3p1 - 3p2 + p3)t² + 6(p0 - 2p1 + p2)t + 3(p1 - p0), divided by 3.
  const a = -p0 + 3 * p1 - 3 * p2 + p3
  const b = 2 * (p0 - 2 * p1 + p2)
  const c = p1 - p0
  if (Math.abs(a) < 1e-12) return b === 0 ? [] : [-c / b].filter(inside)
  const discriminant = b * b - 4 * a * c
  if (discriminant < 0) return []
  const root = Math.sqrt(discriminant)
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)].filter(inside)
}

/** A paint as the plain SVG gives it: a color, or what a `url(#…)` points at. */
const paintOf = (value: string | null, defs: ReadonlyMap<string, string>): string | undefined => {
  if (value === null || value === "none") return undefined
  const reference = /^url\(#([^)]+)\)/.exec(value)
  if (reference === null) return value
  return defs.get(reference[1] ?? "") === "pattern" ? "pattern" : "gradient"
}

// Elements under which nothing is drawn where it stands: what other elements refer to.
const referred = new Set(["defs", "clipPath", "mask", "pattern", "marker", "symbol", "filter"])

interface Drawn {
  readonly element: Element
  readonly kind: "path" | "picture"
  readonly matrix: Matrix
  readonly groups: ReadonlyArray<string>
}

/** The shapes a plain SVG draws, in the order it draws them, each with its transform to the drawing's pixels. */
const drawnIn = (root: Element, rootTransform: Matrix): ReadonlyArray<Drawn> => {
  const drawn: Array<Drawn> = []
  const visit = (element: Element, matrix: Matrix, groups: ReadonlyArray<string>) => {
    for (const child of Array.from(element.children)) {
      const name = child.localName ?? ""
      if (referred.has(name)) continue
      const own = times(matrix, transformOf(child))
      if (name === "path") drawn.push({ element: child, kind: "path", matrix: own, groups })
      else if (name === "image") drawn.push({ element: child, kind: "picture", matrix: own, groups })
      else if (name === "g") {
        const id = child.getAttribute("id")
        visit(child, own, id === null || id === "" ? groups : [...groups, id])
      }
    }
  }
  visit(root, rootTransform, [])
  return drawn
}

// Each shape is drawn alone, its fill red and its stroke blue: drawn together, two shapes under a soft
// mask would mix into a color that could pass for a third.
const fillColor = "#ff0000"
const strokeColor = "#0000ff"

/** The most shapes asked for under one point. */
const deepest = 256

/** The attribute that marks each drawn shape's number in the colored SVG. */
const shapeAttribute = "data-corte-shape"

/** A picture's box, as path data in its own user units. */
const pictureBox = (element: Element) => {
  const x = Number(element.getAttribute("x") ?? 0)
  const y = Number(element.getAttribute("y") ?? 0)
  const width = Number(element.getAttribute("width") ?? 0)
  const height = Number(element.getAttribute("height") ?? 0)
  return `M ${x} ${y} L ${x + width} ${y} L ${x + width} ${y + height} L ${x} ${y + height} Z`
}

/**
 * The SVG made to draw each shape in its own colors, with nothing faded or blurred: the element
 * that draws each shape now, a picture's stand-in for a picture.
 */
const paintedApart = (document: Document, drawn: ReadonlyArray<Drawn>): ReadonlyArray<Element> => {
  const painted = drawn.map(({ element, kind }, index) => {
    if (kind === "picture") {
      // A picture can't be painted another color: a box of the same place stands in for it.
      const box = document.createElementNS("http://www.w3.org/2000/svg", "path")
      box.setAttribute("d", pictureBox(element))
      const transform = element.getAttribute("transform")
      if (transform !== null) box.setAttribute("transform", transform)
      box.setAttribute("fill", fillColor)
      box.setAttribute(shapeAttribute, String(index))
      element.parentNode?.replaceChild(box, element)
      return box
    }
    if (element.getAttribute("fill") !== "none") element.setAttribute("fill", fillColor)
    const stroke = element.getAttribute("stroke")
    if (stroke !== null && stroke !== "none") element.setAttribute("stroke", strokeColor)
    for (const name of ["fill-opacity", "stroke-opacity", "opacity", "shape-rendering"]) element.removeAttribute(name)
    element.setAttribute(shapeAttribute, String(index))
    return element
  })
  for (const group of Array.from(document.getElementsByTagName("g"))) {
    group.removeAttribute("opacity")
    group.removeAttribute("filter")
  }
  return painted
}

type Document = ReturnType<DOMParser["parseFromString"]>

/** Whether a box, grown by `margin` on every side, holds the point. */
const holds = (box: Box | undefined, point: Point, margin = 0) =>
  box !== undefined &&
  point.x >= box.left - margin &&
  point.x <= box.right + margin &&
  point.y >= box.top - margin &&
  point.y <= box.bottom + margin

/** A shape's outline's box in the drawing's pixels: a picture's whole box. */
const boxOf = ({ element, kind, matrix }: Drawn) =>
  placed(kind === "picture" ? pictureBox(element) : (element.getAttribute("d") ?? ""), matrix).box

/** The most a matrix stretches any direction: its largest singular value. */
const stretchMost = ([a, b, c, d]: Matrix) => {
  const sum = a * a + b * b + c * c + d * d
  const determinant = a * d - b * c
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * determinant * determinant))) / 2)
}

/**
 * How far a shape's stroke can reach past its outline, in the drawing's pixels, at most: half its
 * width along the direction the transform stretches most, times what a miter join or a square cap
 * adds past that.
 */
const strokeReach = ({ element, kind, matrix }: Drawn) => {
  const stroke = element.getAttribute("stroke")
  if (kind === "picture" || stroke === null || stroke === "none") return 0
  const join = element.getAttribute("stroke-linejoin") ?? "miter"
  const miter = join === "miter" || join === "miter-clip" ? Number(element.getAttribute("stroke-miterlimit") ?? 4) : 1
  const corner = Math.max(miter, Math.SQRT2)
  return (Number(element.getAttribute("stroke-width") ?? 1) / 2) * corner * stretchMost(matrix)
}

const remove = (element: Element) => {
  element.parentNode?.removeChild(element)
}

/** Takes out each group left with nothing to draw, innermost first. */
const prune = (element: Element) => {
  for (const child of Array.from(element.children)) {
    if (child.localName !== "g") continue
    prune(child)
    if (child.getElementsByTagName("path").length === 0) remove(child)
  }
}

/**
 * Takes out of the colored SVG what can't be at the point: each shape whose box, its stroke
 * included, doesn't hold it, and each group whose clip or mask doesn't. Left in, a group wholly off
 * the one-pixel picture stops resvg's process, opacity or clip alike, where it can't be caught.
 */
const keepAt = (
  document: Document,
  root: Element,
  drawn: ReadonlyArray<Drawn>,
  painted: ReadonlyArray<Element>,
  point: Point,
  toPixels: Matrix,
) => {
  for (const [index, shape] of drawn.entries()) {
    const element = painted[index]
    if (element !== undefined && !holds(boxOf(shape), point, strokeReach(shape))) remove(element)
  }
  const byId = (id: string) =>
    Array.from(document.getElementsByTagName("*")).find((element) => element.getAttribute("id") === id)
  const visit = (element: Element, matrix: Matrix) => {
    for (const child of Array.from(element.children)) {
      if (child.localName !== "g") continue
      const own = times(matrix, transformOf(child))
      const clip = /url\(#([^)]+)\)/.exec(child.getAttribute("clip-path") ?? "")?.[1]
      const clipPath = clip === undefined ? undefined : byId(clip)
      const clipMatrix = clipPath === undefined ? own : times(own, transformOf(clipPath))
      const clipped =
        clipPath !== undefined &&
        clipPath.getAttribute("clipPathUnits") !== "objectBoundingBox" &&
        !Array.from(clipPath.getElementsByTagName("path")).some((path) =>
          holds(placed(path.getAttribute("d") ?? "", times(clipMatrix, transformOf(path))).box, point),
        )
      const maskId = /url\(#([^)]+)\)/.exec(child.getAttribute("mask") ?? "")?.[1]
      const mask = maskId === undefined ? undefined : byId(maskId)
      const masked =
        mask !== undefined &&
        // A mask's box is a share of what it masks unless it says it's in the drawing's units.
        mask.getAttribute("maskUnits") === "userSpaceOnUse" &&
        mask.getAttribute("width") !== null &&
        !holds(placed(pictureBox(mask), own).box, point)
      if (clipped || masked) remove(child)
      else visit(child, own)
    }
  }
  visit(root, toPixels)
  prune(root)
}

/** What lies under a point of a picture's SVG, read as resvg reads it. */
export const under = (bytes: Uint8Array, point: Point, file: string) =>
  Effect.gen(function* () {
    const plain = yield* Effect.try({
      try: () => new Resvg(Buffer.from(bytes), { font: { loadSystemFonts: true } }).toString(),
      catch: (cause) =>
        new NotAVectorError({ file, reason: cause instanceof Error ? cause.message : "resvg can't read it as an SVG" }),
    })
    const parse = () => new DOMParser().parseFromString(plain, MIME_TYPE.XML_SVG_IMAGE)
    const document = parse()
    const root = document.documentElement
    if (root === null) return yield* new NotAVectorError({ file, reason: "it holds no <svg>" })
    const width = Number(root.getAttribute("width"))
    const height = Number(root.getAttribute("height"))
    if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
      return yield* new PointOutsideError({ point, width, height })
    }
    const toPixels = rootMatrix(root, width, height)
    const drawn = drawnIn(root, toPixels)
    const defs = new Map(
      Array.from(document.getElementsByTagName("*")).flatMap((element) => {
        const id = element.getAttribute("id")
        return id === null ? [] : [[id, element.localName ?? ""] as const]
      }),
    )
    // Asked at a one-pixel window round the point, stretched as the root is: a picture of one pixel.
    const [scaleX, , , scaleY, moveX, moveY] = toPixels
    const window = [(point.x - 0.5 - moveX) / scaleX, (point.y - 0.5 - moveY) / scaleY, 1 / scaleX, 1 / scaleY]
    const probe = parse()
    const probeRoot = probe.documentElement
    if (probeRoot === null) return yield* new NotAVectorError({ file, reason: "it holds no <svg>" })
    const painted = paintedApart(probe, drawnIn(probeRoot, identity))
    keepAt(probe, probeRoot, drawn, painted, point, toPixels)
    probeRoot.setAttribute("width", "1")
    probeRoot.setAttribute("height", "1")
    probeRoot.setAttribute("viewBox", window.join(" "))
    probeRoot.setAttribute("preserveAspectRatio", "none")
    // What's left is what can reach the point: each of its shapes is drawn alone, top first, and is
    // under the point when its one pixel shows. The stroke, drawn over the fill, says which it hit.
    const kept = new XMLSerializer().serializeToString(probe)
    const reparse = () => new DOMParser().parseFromString(kept, MIME_TYPE.XML_SVG_IMAGE)
    const marked = (document: Document) =>
      Array.from(document.getElementsByTagName("path")).flatMap((path) => {
        const index = path.getAttribute(shapeAttribute)
        return index === null ? [] : [{ path, index: Number(index) }]
      })
    const candidates = marked(reparse())
      .map(({ index }) => index)
      .reverse()
    const hits: Array<{ readonly index: number; readonly hit: "fill" | "stroke" }> = []
    for (const index of candidates) {
      if (hits.length === deepest) break
      const alone = reparse()
      const aloneRoot = alone.documentElement
      if (aloneRoot === null) break
      for (const other of marked(alone)) if (other.index !== index) remove(other.path)
      prune(aloneRoot)
      const svg = new XMLSerializer().serializeToString(alone)
      const pixels = yield* Effect.try({
        try: () => new Resvg(svg, { shapeRendering: 0, font: { loadSystemFonts: false } }).render().pixels,
        catch: (cause) =>
          new NotAVectorError({ file, reason: cause instanceof Error ? cause.message : "resvg can't draw it" }),
      })
      const [red = 0, , blue = 0, alpha = 0] = pixels
      if (alpha > 0) hits.push({ index, hit: blue > red ? "stroke" : "fill" })
    }
    const shapes = hits.flatMap(({ index, hit }): ReadonlyArray<Shape> => {
      const found = drawn[index]
      if (found === undefined) return []
      const { element, kind, matrix, groups } = found
      const { d, box } = placed(kind === "picture" ? pictureBox(element) : (element.getAttribute("d") ?? ""), matrix)
      const id = element.getAttribute("id")
      const fill = kind === "picture" ? undefined : paintOf(element.getAttribute("fill") ?? "#000000", defs)
      const stroke = kind === "picture" ? undefined : paintOf(element.getAttribute("stroke"), defs)
      // A stroke's width through the transform: the mean of how much it stretches each axis.
      const [a, b, c, dd] = matrix
      const stretch = Math.sqrt(Math.abs(a * dd - b * c))
      return [
        {
          shape: index + 1,
          ...(id === null || id === "" ? {} : { id }),
          groups,
          kind,
          hit,
          ...(fill === undefined ? {} : { fill }),
          ...(stroke === undefined
            ? {}
            : { stroke: { color: stroke, width: round(Number(element.getAttribute("stroke-width") ?? 1) * stretch) } }),
          box: box ?? { left: point.x, top: point.y, right: point.x, bottom: point.y },
          d,
        },
      ]
    })
    return { width, height, shapes } satisfies Under
  })

/** A shape in a line: which it is, by number and id, what paints it, and its box. */
export const describe = (shape: Shape): string => {
  const name = `#${shape.shape}${shape.id === undefined ? "" : ` ${shape.id}`}`
  const within = shape.groups.length === 0 ? "" : ` in ${shape.groups.join(" › ")}`
  const paint =
    shape.kind === "picture"
      ? "a picture"
      : [
          ...(shape.fill === undefined ? [] : [`fill ${shape.fill}`]),
          ...(shape.stroke === undefined ? [] : [`stroke ${shape.stroke.color} ${shape.stroke.width} px`]),
        ].join(", ")
  const { left, top, right, bottom } = shape.box
  const size = `${tenth(right - left)}×${tenth(bottom - top)}`
  return `${name}${within}: ${paint}, on its ${shape.hit}, box ${left},${top}–${right},${bottom} (${size})`
}
