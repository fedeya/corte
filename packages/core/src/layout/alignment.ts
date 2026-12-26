import type * as Scene from "../scene.ts"
import { resolve, type BoxNode, type Sized } from "./sizing.ts"

type Point = Scene.Point
type AnchorAxis = Point | Scene.Coordinate | "baseline" | "lastBaseline"

export const share = (point: string | undefined) => (point === "center" ? 0.5 : point === "end" ? 1 : 0)
export const alongX = (align: Scene.Align | undefined) => (typeof align === "object" ? align.x : align)
export const alongY = (align: Scene.Align | undefined) => (typeof align === "object" ? align.y : align)
/** An anchor that is a point of a drawing, resolved after layout. */
export const anchorPoint = (anchor: Scene.Anchor | undefined): Scene.AnchorRef | undefined =>
  typeof anchor === "object" && anchor._tag === "AnchorRef" ? anchor : undefined
/** What the anchor says along an axis, if it says it there: a word, pixels, a share, a baseline. */
const anchorAxis = (anchor: Scene.Anchor | undefined, axis: "x" | "y"): AnchorAxis | undefined =>
  anchor === undefined
    ? undefined
    : typeof anchor === "string"
      ? anchor
      : anchor._tag === undefined
        ? anchor[axis]
        : undefined
const isWord = (value: AnchorAxis | undefined): value is Point =>
  value === "start" || value === "center" || value === "end"
/** Which point of it is pinned along an axis: the anchor's, or else `fallback`'s, or its start. */
const anchorOf = (anchor: Scene.Anchor | undefined, axis: "x" | "y", fallback?: Point): AnchorAxis =>
  anchorAxis(anchor, axis) ?? fallback ?? "start"
/** The anchor's point across, if it says one as a word. */
export const anchorAlong = (anchor: Scene.Anchor | undefined): Point | undefined => {
  const x = anchorAxis(anchor, "x")
  return isWord(x) ? x : undefined
}
const along = (value: AnchorAxis, size: number, sized: Pick<Sized, "baseline" | "lastBaseline">) =>
  value === "baseline"
    ? (sized.baseline ?? 0)
    : value === "lastBaseline"
      ? (sized.lastBaseline ?? 0)
      : isWord(value)
        ? share(value) * size
        : resolve(value, size)
/**
 * The point of its box it turns and scales about when its `origin` says none: its anchor along each
 * axis the anchor names, else the middle. Nothing when the anchor names neither, or is a point of a
 * drawing, which layout places as it's drawn.
 */
export const pivotOf = (
  node: Pick<BoxNode, "anchor">,
  size: Pick<Sized, "width" | "height" | "baseline" | "lastBaseline">,
): { readonly x: number; readonly y: number } | undefined => {
  const x = anchorAxis(node.anchor, "x")
  const y = anchorAxis(node.anchor, "y")
  if (x === undefined && y === undefined) return undefined
  return {
    x: x === undefined ? size.width / 2 : along(x, size.width, size),
    y: y === undefined ? size.height / 2 : along(y, size.height, size),
  }
}
/**
 * Text as wide as its lines, whose `textAlign` says which point of them is pinned, as SVG's
 * `text-anchor` does: its box has no room for them to move in.
 */
const hugsLines = (node: Scene.Node): node is Scene.Text => node._tag === "Text" && node.width === undefined
/** Whether it's pinned to a point (`at`, or an `anchor` on its `align`). */
export const positioned = (node: BoxNode) => node.at !== undefined || node.anchor !== undefined
export const anchorRef = (at: BoxNode["at"]) => (at?._tag !== undefined ? at : undefined)
/**
 * Whether it's placed after layout, out of its group's flow: pinned at a point of another drawing,
 * by a point of a drawing, or taking the turn or scale of the point it's pinned at.
 */
export const attached = (node: Pick<BoxNode, "at" | "anchor" | "inherit">) =>
  anchorRef(node.at) !== undefined ||
  anchorPoint(node.anchor) !== undefined ||
  (node.inherit !== undefined && node.at !== undefined)
export const fixedPoint = (at: BoxNode["at"]) => (at?._tag === undefined ? at : undefined)
/** A child's own alignment over its group's, axis by axis. */
export const alignOf = (own: Scene.Align | undefined, group: Scene.Align | undefined) => {
  const x = alongX(own) ?? alongX(group)
  const y = alongY(own) ?? alongY(group)
  return { x, y }
}

export const pinOf = (
  node: BoxNode,
  sized: Sized,
  across = hugsLines(node) ? node.textAlign : undefined,
  down?: Point,
) => {
  // A point of a drawing is found once it's drawn: the resolver pins it.
  if (anchorPoint(node.anchor) !== undefined) return { x: 0, y: 0 }
  return {
    x: along(anchorOf(node.anchor, "x", across), sized.width, sized),
    y: along(anchorOf(node.anchor, "y", down), sized.height, sized),
  }
}
