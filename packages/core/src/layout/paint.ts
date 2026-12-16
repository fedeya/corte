import * as SvgPath from "@corte/shapes/SvgPath"
import type * as Scene from "../scene.ts"
import * as Drawn from "./drawn.ts"
import { profile } from "../scene/stroke.ts"
import { transformAffine, identity } from "./affine.ts"
import { attached, pivotOf, share } from "./alignment.ts"
import { resolve, type Sized } from "./sizing.ts"

type Point = Scene.Point

/** A laid box, and its baselines for an anchor on one. */
type Box = Pick<Sized, "width" | "height" | "baseline" | "lastBaseline">

/** Nodes laid out in a box of their own: each at its index, and the order they're painted in when it isn't theirs. */
export interface Inside {
  readonly children: ReadonlyArray<Drawn.Node>
  readonly order?: ReadonlyArray<number>
}

const isPoint = (value: Scene.Origin | Scene.Coordinate): value is Point =>
  value === "start" || value === "center" || value === "end"
const originOf = (
  origin: Scene.Origin | undefined,
  width: number,
  height: number,
  pivot?: Drawn.Point,
): Drawn.Point => {
  const axis = (value: Point | Scene.Coordinate, size: number) =>
    isPoint(value) ? share(value) * size : resolve(value, size)
  if (origin === undefined) return pivot ?? { x: width / 2, y: height / 2 }
  if (isPoint(origin)) return { x: share(origin) * width, y: share(origin) * height }
  return { x: axis(origin.x, width), y: axis(origin.y, height) }
}

/**
 * Corners in a box `width` by `height`: one radius at most half its shorter side, as CSS's are, so
 * `radius: 999` is a pill; a radius per axis at most half that side.
 */
export const radiusOf = (radius: Scene.Radius | undefined, width: number, height: number) =>
  radius === undefined
    ? {}
    : typeof radius === "number"
      ? { radius: Math.min(radius, width / 2, height / 2) }
      : { radius: Math.min(radius.x, width / 2), radiusY: Math.min(radius.y, height / 2) }

/** A leaf drawn inside a group that has its effects: its own opacity is the group's. */
const withoutOpacity = (node: Drawn.Node): Drawn.Node => {
  if (node._tag === "Group" || !("opacity" in node) || node.opacity === undefined) return node
  return { ...node, opacity: undefined }
}

/**
 * The laid node with its effects: a group takes them itself; a leaf with a move, a turn, a clip
 * or a filter is wrapped in a group that's the same node, drawn at its path.
 */
export const withEffects = (node: Scene.Node, size: Box, leaf: Sized["emit"]) => {
  const { translate, transform, clip, blur, shadow, blend, color } = node
  const wrapped =
    (node._tag !== "LinkedPath" && attached(node)) ||
    translate !== undefined ||
    transform !== undefined ||
    clip !== undefined ||
    blur !== undefined ||
    shadow !== undefined ||
    blend !== undefined ||
    color !== undefined
  return (x: number, y: number, lineAlign?: Scene.Point): Drawn.Node => {
    if (!wrapped) return leaf(x, y, lineAlign)
    const inner = leaf(0, 0, lineAlign)
    const wrapper = Drawn.Group({ same: true, ...effectsOf(node, size, x, y), children: [withoutOpacity(inner)] })
    return wrapper
  }
}

/** What a node's style does to its laid box, at (`x`, `y`), as a group writes it. */
export const effectsOf = (node: Scene.Node, size: Box, x: number, y: number) => {
  const { width, height } = size
  const { opacity, translate, transform, clip, blur, shadow, blend, color } = node
  const radius = node._tag === "Group" || node._tag === "Rect" ? node.radius : undefined
  const cornered = radiusOf(radius, width, height)
  return {
    translate: { x: x + (translate?.x ?? 0), y: y + (translate?.y ?? 0) },
    ...(opacity === undefined ? {} : { opacity }),
    ...(transform === undefined
      ? {}
      : "matrix" in transform
        ? { transform }
        : {
            transform: {
              ...transform,
              origin: originOf(
                transform.origin,
                width,
                height,
                node._tag === "LinkedPath" ? undefined : pivotOf(node, size),
              ),
            },
          }),
    ...(clip === undefined
      ? {}
      : {
          clip:
            clip === "box"
              ? { x: 0, y: 0, width, height, ...cornered }
              : "d" in clip
                ? { d: clip.d }
                : {
                    x: resolve(clip.x, width),
                    y: resolve(clip.y, height),
                    width: resolve(clip.width, width),
                    height: resolve(clip.height, height),
                    ...(clip.radius === undefined ? {} : { radius: clip.radius }),
                  },
        }),
    ...(blur === undefined ? {} : { blur }),
    ...(shadow === undefined ? {} : { shadow }),
    ...(blend === undefined ? {} : { blend }),
    ...(color === undefined ? {} : { color }),
  }
}

/** Each pattern is a little frame. The layout pass places its contents and resolves local anchors. */
export const paints = (
  pattern: (name: string, paint: Extract<Scene.Paint, { readonly _tag: "Pattern" }>) => Inside,
) => {
  let nextTile = 0
  const paintIn = (
    paint: Scene.Paint,
    x: number,
    y: number,
    width: number,
    height: number,
    along = false,
  ): Drawn.Fill => {
    if (typeof paint === "string") return paint
    if (paint._tag === "Pattern") {
      const name = `pattern/${nextTile++}`
      const { transform } = paint
      const { a, b, c, d, e, f } =
        transform === undefined
          ? identity
          : transformAffine(
              "matrix" in transform
                ? transform
                : { ...transform, origin: originOf(transform.origin, paint.width, paint.height) },
            )
      const { repeat } = paint
      const inside = pattern(name, paint)
      return {
        _tag: "Pattern",
        name,
        width: paint.width,
        height: paint.height,
        ...(repeat === undefined
          ? {}
          : {
              repeat: along
                ? { x: repeat.width, y: repeat.height }
                : { x: resolve(repeat.width, width), y: resolve(repeat.height, height) },
            }),
        matrix: [a, b, c, d, e + (along ? 0 : x), f + (along ? 0 : y)],
        ...inside,
      }
    }
    // A path's length and the width of its ribbon are known only when the outline is made.
    if (along) return paint
    const point = (p: Scene.Position) => ({ x: x + resolve(p.x, width), y: y + resolve(p.y, height) })
    return paint._tag === "Linear"
      ? { ...paint, from: point(paint.from), to: point(paint.to) }
      : { ...paint, center: point(paint.center) }
  }
  const strokeIn = (stroke: Scene.Stroke, x: number, y: number, width: number, height: number): Drawn.Stroke => ({
    ...stroke,
    ...profile(stroke),
    paint: paintIn(stroke.paint, x, y, width, height, stroke.paintSpace === "stroke"),
  })

  /** How a shape is painted, its gradients put in its box at (`x`, `y`). */
  const paintOf = (node: Scene.Node & Scene.ShapeStyle, x: number, y: number, width: number, height: number) => ({
    ...(node.fill === undefined ? {} : { fill: paintIn(node.fill, x, y, width, height) }),
    ...(node.fillOpacity === undefined ? {} : { fillOpacity: node.fillOpacity }),
    ...(node.stroke === undefined ? {} : { stroke: strokeIn(node.stroke, x, y, width, height) }),
    ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
  })

  const paintLinkedPath = (node: Scene.LinkedPath, d: string): Drawn.Node => {
    const bounds = SvgPath.extent(d)
    const left = bounds?.left ?? 0
    const top = bounds?.top ?? 0
    const width = (bounds?.right ?? 0) - left
    const height = (bounds?.bottom ?? 0) - top
    return withEffects(node, { width, height }, (x, y) => ({
      _tag: "Path",
      d: x === left && y === top ? d : SvgPath.mapped(d, { scaleX: 1, scaleY: 1, moveX: x - left, moveY: y - top }),
      ...paintOf(node, x, y, width, height),
      fillRule: node.fillRule,
    }))(left, top)
  }

  const glyphsOf = (
    node: Scene.Text | Scene.TextPath,
    x: number,
    y: number,
    width: number,
    height: number,
    align: Point = node.textAlign ?? "start",
  ) => ({
    fontSize: node.fontSize,
    fill: paintIn(node.fill, x, y, width, height),
    ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
    ...(node.family === undefined ? {} : { family: node.family }),
    ...(align === "start" ? {} : { anchor: align === "center" ? ("middle" as const) : ("end" as const) }),
    ...(node.letterSpacing === undefined ? {} : { letterSpacing: node.letterSpacing }),
    ...(node.stroke === undefined ? {} : { stroke: strokeIn(node.stroke, x, y, width, height) }),
  })
  return { paintIn, strokeIn, paintOf, paintLinkedPath, glyphsOf }
}

export type Paints = ReturnType<typeof paints>
