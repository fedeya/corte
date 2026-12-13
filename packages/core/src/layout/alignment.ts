import type * as Scene from "../scene.ts"
import type { BoxNode, Sized } from "./sizing.ts"

type Point = Scene.Point

export const share = (point: string | undefined) => (point === "center" ? 0.5 : point === "end" ? 1 : 0)
export const alongX = (align: Scene.Align | undefined) => (typeof align === "object" ? align.x : align)
export const alongY = (align: Scene.Align | undefined) => (typeof align === "object" ? align.y : align)
/** Which point of it is pinned along an axis: the anchor's, or else `fallback`'s, or its start. */
const anchorOf = (anchor: Scene.Anchor | undefined, axis: "x" | "y", fallback?: Point) =>
  (anchor === undefined ? undefined : typeof anchor === "string" ? anchor : anchor[axis]) ?? fallback ?? "start"
/** The anchor's point across, if it says one. */
export const anchorAlong = (anchor: Scene.Anchor | undefined): Point | undefined =>
  anchor === undefined ? undefined : typeof anchor === "string" ? anchor : anchor.x
/**
 * Text as wide as its lines, whose `textAlign` says which point of them is pinned, as SVG's
 * `text-anchor` does: its box has no room for them to move in.
 */
const hugsLines = (node: Scene.Node): node is Scene.Text => node._tag === "Text" && node.width === undefined
/** Whether it's pinned to a point (`at`, or an `anchor` on its `align`). */
export const positioned = (node: BoxNode) => node.at !== undefined || node.anchor !== undefined
export const anchorRef = (at: BoxNode["at"]) => (at !== undefined && "_tag" in at ? at : undefined)
export const fixedPoint = (at: BoxNode["at"]) => (at !== undefined && "x" in at ? at : undefined)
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
  const x = anchorOf(node.anchor, "x", across)
  const y = anchorOf(node.anchor, "y", down)
  return {
    x: share(x) * sized.width,
    y:
      y === "baseline"
        ? (sized.baseline ?? 0)
        : y === "lastBaseline"
          ? (sized.lastBaseline ?? 0)
          : share(y) * sized.height,
  }
}
