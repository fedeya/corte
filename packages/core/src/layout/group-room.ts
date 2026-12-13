import type * as Scene from "../scene.ts"
import { round, type Diagnostics, type Where } from "./diagnostics.ts"
import { anchorRef } from "./alignment.ts"
import { sides } from "./padding.ts"
import { bound, fills, isShape, least, type Axis, type BoxNode, type Lay, type Room, type Sized } from "./sizing.ts"

type Point = Scene.Point

export interface Placed {
  readonly index: number
  readonly sized: Sized
  readonly x: number
  readonly y: number
}

export interface Arrangement {
  readonly inW: number
  readonly inH: number
  readonly placed: Array<Placed>
  readonly baseline?: number | undefined
  readonly lastBaseline?: number | undefined
}

/** A column takes its first baseline in child order. Rows and overlaps take the highest. */
export const baselines = (placed: ReadonlyArray<Placed>, direction: "column" | "row" | "overlap") => {
  const firsts = placed.flatMap(({ y, sized }) => (sized.baseline === undefined ? [] : [y + sized.baseline]))
  const lasts = placed.flatMap(({ y, sized }) => (sized.lastBaseline === undefined ? [] : [y + sized.lastBaseline]))
  return {
    baseline: direction === "column" || firsts.length === 0 ? firsts[0] : Math.min(...firsts),
    lastBaseline: lasts.length > 0 ? Math.max(...lasts) : undefined,
  }
}

const article = (direction: string) => (direction === "overlap" ? "an overlap" : `a ${direction}`)

export const sum = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0)

export const gaps = (gap: Scene.Gap | undefined) =>
  typeof gap === "number" ? { x: gap, y: gap } : { x: gap?.x ?? 0, y: gap?.y ?? 0 }

/** The level where what each wants, capped there, adds up to `room`: the shares of a crowded row. */
export const waterLevel = (wants: ReadonlyArray<number>, room: number, growing = 0) => {
  // What grows claims its weight times the level: a weight of 0.001 takes next to nothing, so
  // animating a weight up from 0 moves its neighbors smoothly.
  if (growing > 0) {
    let [low, high] = [0, room / growing]
    for (let step = 0; step < 60; step++) {
      const middle = (low + high) / 2
      if (sum(wants.map((want) => Math.min(want, middle))) + growing * middle > room) high = middle
      else low = middle
    }
    return low
  }
  if (sum(wants) <= room) return Number.POSITIVE_INFINITY
  const sorted = [...wants].sort((a, b) => a - b)
  let left = room
  for (const [index, want] of sorted.entries()) {
    const level = left / (sorted.length - index)
    if (want >= level) return level
    left -= want
  }
  return Number.POSITIVE_INFINITY
}

/** Share measurements across groups for this frame, including each child's content-only sizes. */
export const childLayout = (lay: Lay, { measure, fail, warn, ignoreSpan }: Diagnostics) => {
  // Where its group places each text across, which its lines follow unless it says `textAlign`: a
  // title centered in its group, or pinned by its middle, has its lines centered too.
  const placedAlong = new WeakMap<BoxNode, Point>()
  const placeAlong = (child: BoxNode, point: Point | undefined) => {
    if (child._tag === "Text" && point !== undefined) placedAlong.set(child, point)
  }

  // A child measured by its content along the axes it would fill, as CSS's stretch measures it.
  // Axes marked here are being measured by content on behalf of a parent that doesn't know its size
  // yet, so growing grandchildren inside don't collapse to zero while measured.
  const contentOnly = new WeakMap<BoxNode, Map<string, BoxNode>>()
  const strippedAxes = new WeakMap<BoxNode, ReadonlySet<Axis>>()
  const byContent = (child: BoxNode, axes: ReadonlyArray<Axis>, mark: ReadonlyArray<Axis> = []): BoxNode => {
    const along = axes.filter((axis) => fills(child, axis))
    const marked = new Set([...along, ...mark])
    if (marked.size === 0) return child
    const key = `${along.join(",")}|${[...marked].sort().join(",")}`
    let held = contentOnly.get(child)
    if (held === undefined) contentOnly.set(child, (held = new Map<string, BoxNode>()))
    const cached = held.get(key)
    if (cached !== undefined) return cached
    // A shape by content is nothing; anything else is as big as what it holds.
    const unsized = isShape(child) ? 0 : undefined
    const made: Scene.Node = {
      ...child,
      ...(along.includes("width") ? { width: unsized } : {}),
      ...(along.includes("height") ? { height: unsized } : {}),
    }
    strippedAxes.set(made, marked)
    held.set(key, made)
    const placed = placedAlong.get(child)
    if (placed !== undefined) placedAlong.set(made, placed)
    return made
  }
  const alignmentOf = (child: Scene.Text) => placedAlong.get(child)
  const measuredByContent = (child: BoxNode, axis: Axis) => strippedAxes.get(child)?.has(axis) === true
  return { lay, measure, fail, warn, ignoreSpan, alignmentOf, placeAlong, byContent, measuredByContent }
}
export type Children = ReturnType<typeof childLayout>

/** Separate attachments before distributing the group's available space among its children. */
export const groupRoom = ({
  node,
  room,
  here,
  childAt,
  layout,
  ownW,
  ownH,
  children: { warn, ignoreSpan },
}: {
  readonly node: Scene.Group
  readonly room: Room
  readonly here: Where
  readonly childAt: (child: Scene.Node, index: number) => Where
  readonly layout: Scene.Layout
  readonly ownW: number | undefined
  readonly ownH: number | undefined
  readonly children: Children
}) => {
  const pad = sides(layout.padding)
  const padX = pad.left + pad.right
  const padY = pad.top + pad.bottom
  const inside = (outer: number | undefined, padding: number) =>
    outer === undefined ? undefined : Math.max(0, outer - padding)
  const innerW = inside(ownW, padX)
  const innerH = inside(ownH, padY)
  const maxW = inside(ownW ?? least(room.width, node.maxWidth), padX)
  const maxH = inside(ownH ?? least(room.height, node.maxHeight), padY)
  if ((ownW !== undefined && padX > ownW + 1e-6) || (ownH !== undefined && padY > ownH + 1e-6)) {
    warn(here, "overflow", `its padding is bigger than its box, ${round(ownW ?? 0)} by ${round(ownH ?? 0)}`)
  }
  /** Its inside, from what its children take, within its least and most. */
  const settle = (axis: Axis, given: number | undefined, content: number, padding: number) =>
    given ?? bound(node, axis, content + padding) - padding
  const flowingChildren: Array<{ child: BoxNode; index: number }> = []
  const attachedChildren: Array<{ child: Scene.Node; index: number }> = []
  const flowByIndex = new Map<number, BoxNode>()
  node.children.forEach((child, index) => {
    if (child._tag === "LinkedPath" || anchorRef(child.at) !== undefined) {
      attachedChildren.push({ child, index })
    } else {
      flowingChildren.push({ child, index })
      flowByIndex.set(index, child)
    }
  })
  if (layout.direction !== "grid") {
    for (const { child, index } of flowingChildren) {
      if (child.span !== undefined) ignoreSpan(childAt(child, index))
    }
  }
  const roomOf = (
    width: number | undefined,
    tightWidth: boolean,
    height: number | undefined,
    tightHeight: boolean,
  ): Room => ({ width, height, tightWidth, tightHeight, basisWidth: innerW, basisHeight: innerH })
  const ignoreGrow = (child: BoxNode, index: number) => {
    if (child.grow !== undefined) {
      warn(
        childAt(child, index),
        "ignored",
        `grow shares what a row or a column leaves, and its group is ${article(layout.direction)}: remove it`,
      )
    }
  }
  return {
    node,
    here,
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
    attachedChildren,
    flowByIndex,
    roomOf,
    ignoreGrow,
  }
}

export type GroupRoom = ReturnType<typeof groupRoom>
