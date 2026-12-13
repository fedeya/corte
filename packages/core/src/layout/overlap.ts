import type * as Scene from "../scene.ts"
import { alignOf, anchorAlong, fixedPoint, pinOf, positioned, share } from "./alignment.ts"
import { fills, resolve, type Axis, type BoxNode, type Sized } from "./sizing.ts"
import { baselines, type Arrangement, type Children, type GroupRoom, type Placed } from "./group-room.ts"

export const overlap = (layout: Scene.Overlap, space: GroupRoom, children: Children): Arrangement => {
  const { lay, measure, fail, byContent } = children
  const {
    node,
    pad,
    padX,
    padY,
    innerW,
    innerH,
    maxW,
    maxH,
    childAt,
    settle,
    flowingChildren,
    flowByIndex,
    roomOf,
    ignoreGrow,
  } = space
  const placed: Array<Placed> = []
  for (const { child, index } of flowingChildren) {
    ignoreGrow(child, index)
  }
  const flowing = flowingChildren.filter(({ child }) => !positioned(child))
  const atPinned = flowingChildren.filter(({ child }) => child.at !== undefined)
  const alignPinned = flowingChildren.filter(({ child }) => child.at === undefined && child.anchor !== undefined)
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
  const laid = new Map<number, Sized>()
  for (const { child, index } of flowing.filter(({ child }) => !waits(child))) {
    laid.set(index, lay(child, flowRoom(child, innerW, innerH), childAt(child, index)))
  }
  for (const { child, index } of atPinned.filter(({ child }) => !waits(child))) {
    laid.set(index, lay(child, atRoom(child, innerW, innerH), childAt(child, index)))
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
  const reachOf = (child: BoxNode, sized: Sized) => {
    const at = fixedPoint(child.at)
    if (at === undefined) return positioned(child) ? [] : [{ right: sized.width, bottom: sized.height }]
    const corner = pin(child, sized, 0, 0)
    return [
      {
        right: typeof at.x === "number" ? Math.max(0, corner.x - pad.left + sized.width) : 0,
        bottom: typeof at.y === "number" ? Math.max(0, corner.y - pad.top + sized.height) : 0,
      },
    ]
  }
  const reached = [...laid].flatMap(([index, sized]) => reachOf(flowByIndex.get(index) ?? node, sized))
  // What waits to fill an axis has a size of its own along the other, which sizes the group
  // too: measured by its content where it fills, it reaches along the axes it doesn't.
  const waiting = [...flowing, ...atPinned].filter(({ child }) => waits(child))
  const partly = waiting.flatMap(({ child, index }) => {
    const make = child.at === undefined ? flowRoom : atRoom
    const measured = byContent(child, ["width", "height"])
    const sized = measure(() => lay(measured, make(measured, innerW, innerH), childAt(child, index)))
    return reachOf(child, sized).map(({ right, bottom }) => ({
      right: fills(child, "width") ? 0 : right,
      bottom: fills(child, "height") ? 0 : bottom,
    }))
  })
  const all = [...reached, ...partly]
  const inW = settle("width", innerW, Math.max(0, ...all.map(({ right }) => right)), padX)
  const inH = settle("height", innerH, Math.max(0, ...all.map(({ bottom }) => bottom)), padY)
  // Whether it has a size along an axis to fill: its own, what it holds, one that doesn't fill
  // it, or its least.
  const roomAlong = (axis: Axis) =>
    (axis === "width" ? innerW : innerH) !== undefined ||
    reached.length > 0 ||
    waiting.some(({ child }) => !fills(child, axis)) ||
    (axis === "width" ? node.minWidth : node.minHeight) !== undefined
  for (const { child, index } of waiting) {
    if ((fills(child, "width") && !roomAlong("width")) || (fills(child, "height") && !roomAlong("height"))) {
      fail(
        childAt(child, index),
        "FillWithoutRoom",
        `it fills a group that has no size, and nothing else in the group sizes it: give the group a width and a height, or "fill"`,
      )
    }
    const make = child.at === undefined ? flowRoom : atRoom
    laid.set(index, lay(child, make(child, inW, inH), childAt(child, index)))
  }
  // Pinned to a point of its inside, it may take up to the inside, as SwiftUI's `overlay`
  // proposes its base's size; a group nothing sized has no inside to offer.
  for (const { child, index } of alignPinned) {
    const width = roomAlong("width") ? inW : undefined
    const height = roomAlong("height") ? inH : undefined
    laid.set(
      index,
      lay(child, roomOf(width, fills(child, "width"), height, fills(child, "height")), childAt(child, index)),
    )
  }
  for (const [index, sized] of laid) {
    const child = flowByIndex.get(index) ?? node
    if (positioned(child)) {
      const at = pin(child, sized, inW, inH)
      const lineAlign =
        anchorAlong(child.anchor) ?? (child.at === undefined ? alignOf(child.align, layout.align).x : undefined)
      placed.push({ index, sized, x: at.x, y: at.y, lineAlign })
    } else {
      const align = alignOf(child.align, layout.align)
      placed.push({
        index,
        sized,
        lineAlign: align.x,
        x: pad.left + share(align.x) * (inW - sized.width),
        y: pad.top + share(align.y) * (inH - sized.height),
      })
    }
  }
  placed.sort((a, b) => a.index - b.index)
  // Its baseline is its highest placed child's, as Flutter's `Stack`'s is.
  const placedOnes = placed.filter(({ index }) => !positioned(flowByIndex.get(index) ?? node))
  return { placed, inW, inH, ...baselines(placedOnes, layout.direction) }
}
