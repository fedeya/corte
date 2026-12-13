import type * as Scene from "../scene.ts"
import { alignOf, anchorAlong, fixedPoint, pinOf, positioned, share } from "./alignment.ts"
import { fills, hasSize, missingAxes, resolve, type BoxNode, type Sized } from "./sizing.ts"
import { baselines, type Arrangement, type Child, type LayoutInput, type Placed } from "./arrangement.ts"

export const overlap = (
  layout: Scene.Overlap,
  { space, items, measurements: { lay, measure, byContent }, fail }: LayoutInput,
): Arrangement => {
  const { pad, innerW, innerH, maxW, maxH, settle, roomOf } = space
  const placed: Array<Placed> = []
  const flowing = items.filter(({ child }) => !positioned(child))
  const atPinned = items.filter(({ child }) => child.at !== undefined)
  const alignPinned = items.filter(({ child }) => child.at === undefined && child.anchor !== undefined)
  // What fills an axis the group has no size along waits until the others size it.
  const waits = (child: BoxNode) =>
    (fills(child, "width") && innerW === undefined) || (fills(child, "height") && innerH === undefined)
  // With `fit: "expand"`, what it places takes its whole inside along each axis it knows, as
  // Flutter's `StackFit.expand`: how a parent makes a component fill. A child with an `align`
  // of its own is placed there at its own size, as Flutter's `Align` takes the room and not
  // what it holds, and as the frame places an aligned root.
  const expands = (child: BoxNode) => layout.fit === "expand" && child.align === undefined
  const flowRoom = (child: BoxNode, width: number | undefined, height: number | undefined) => {
    const tightW = fills(child, "width") || (expands(child) && width !== undefined)
    const tightH = fills(child, "height") || (expands(child) && height !== undefined)
    return roomOf(tightW ? width : maxW, tightW, tightH ? height : maxH, tightH)
  }
  // Pinned at a point, it gets no room but what it fills, as Flutter's positioned children.
  const atRoom = (child: BoxNode, width: number | undefined, height: number | undefined) =>
    roomOf(
      fills(child, "width") ? width : undefined,
      fills(child, "width"),
      fills(child, "height") ? height : undefined,
      fills(child, "height"),
    )
  const laid = new Map<Child, Sized>()
  for (const item of flowing.filter(({ child }) => !waits(child))) {
    const { child, where } = item
    laid.set(item, lay(child, flowRoom(child, innerW, innerH), where))
  }
  for (const item of atPinned.filter(({ child }) => !waits(child))) {
    const { child, where } = item
    laid.set(item, lay(child, atRoom(child, innerW, innerH), where))
  }
  // Padding insets all it holds, placed or pinned: `at` and `align` measure the same inside,
  // `width` by `height`.
  const pin = (child: BoxNode, sized: Sized, width: number, height: number) => {
    const at = fixedPoint(child.at)
    const align = alignOf(child.align, layout.align)
    const x = pad.left + (at === undefined ? share(align.x) * width : resolve(at.x, width))
    const y = pad.top + (at === undefined ? share(align.y) * height : resolve(at.y, height))
    const pin = at === undefined ? pinOf(child, sized, align.x ?? "start", align.y) : pinOf(child, sized)
    return { x: x - pin.x, y: y - pin.y }
  }
  // Its size: its placed children's biggest, and as far as what's pinned by `at` reaches from
  // its top-left, as an SVG `<g>`'s drawings and a path's outline do. What's pinned by `align`
  // is placed by its size, so it doesn't size it, as SwiftUI's `overlay` doesn't.
  // Keep an absent contribution distinct from a measured zero until each axis is settled.
  let right: number | undefined
  let bottom: number | undefined
  const reach = (child: BoxNode, sized: Sized) => {
    const at = fixedPoint(child.at)
    if (at === undefined && positioned(child)) return
    const corner = at === undefined ? undefined : pin(child, sized, 0, 0)
    if (!fills(child, "width") && (at === undefined || typeof at.x === "number")) {
      const x = corner === undefined ? 0 : corner.x - pad.left
      if (hasSize(sized, "width") || x > 0) right = Math.max(right ?? 0, x + sized.width)
    }
    if (!fills(child, "height") && (at === undefined || typeof at.y === "number")) {
      const y = corner === undefined ? 0 : corner.y - pad.top
      if (hasSize(sized, "height") || y > 0) bottom = Math.max(bottom ?? 0, y + sized.height)
    }
  }
  for (const [{ child }, sized] of laid) reach(child, sized)
  // A child waiting to fill one axis can still supply the other.
  const waiting = [...flowing, ...atPinned].filter(({ child }) => waits(child))
  for (const { child, where } of waiting) {
    const make = child.at === undefined ? flowRoom : atRoom
    const measured = byContent(child, ["width", "height"])
    reach(
      child,
      measure(() => lay(measured, make(measured, innerW, innerH), where)),
    )
  }
  const inW = settle("width", right ?? 0)
  const inH = settle("height", bottom ?? 0)
  const noWidth = innerW === undefined && right === undefined && space.minWidth === undefined
  const noHeight = innerH === undefined && bottom === undefined && space.minHeight === undefined
  for (const item of waiting) {
    const { child, where } = item
    const missing = missingAxes(noWidth && fills(child, "width"), noHeight && fills(child, "height"))
    if (missing !== undefined) {
      const side = missing === "both" ? "width and height" : missing
      fail(
        where,
        "FillWithoutRoom",
        `it fills a group with no source for its ${side}. Set the group's ${side} in pixels or use "fill"`,
      )
    }
    const make = child.at === undefined ? flowRoom : atRoom
    laid.set(item, lay(child, make(child, inW, inH), where))
  }
  // Pinned to a point of its inside, it may take up to the inside, as SwiftUI's `overlay`
  // proposes its base's size; a group nothing sized has no inside to offer.
  for (const item of alignPinned) {
    const { child, where } = item
    const width = noWidth ? undefined : inW
    const height = noHeight ? undefined : inH
    laid.set(item, lay(child, roomOf(width, fills(child, "width"), height, fills(child, "height")), where))
  }
  const placedOnes: Array<Placed> = []
  for (const [{ child, index }, sized] of laid) {
    if (positioned(child)) {
      const at = pin(child, sized, inW, inH)
      const lineAlign =
        anchorAlong(child.anchor) ?? (child.at === undefined ? alignOf(child.align, layout.align).x : undefined)
      placed.push({ index, sized, x: at.x, y: at.y, lineAlign })
    } else {
      const align = alignOf(child.align, layout.align)
      const entry = {
        index,
        sized,
        lineAlign: align.x,
        x: pad.left + share(align.x) * (inW - sized.width),
        y: pad.top + share(align.y) * (inH - sized.height),
      }
      placed.push(entry)
      placedOnes.push(entry)
    }
  }
  placed.sort((a, b) => a.index - b.index)
  // Its baseline is its highest placed child's, as Flutter's `Stack`'s is.
  return { placed, inW, inH, missing: missingAxes(noWidth, noHeight), ...baselines(placedOnes, layout.direction) }
}
