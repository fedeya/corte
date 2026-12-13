import type * as Scene from "../scene.ts"
import { anchorRef } from "./alignment.ts"
import type { Diagnostics, MissingSize, Where } from "./diagnostics.ts"
import type { GroupRoom } from "./group-room.ts"
import type { MeasureChildren } from "./measurement.ts"
import type { BoxNode, Sized } from "./sizing.ts"

export interface Child {
  readonly child: BoxNode
  readonly index: number
  readonly where: Where
}

/** Only children participating in the layout reach the placement algorithms. */
export interface LayoutInput {
  readonly space: GroupRoom
  readonly items: ReadonlyArray<Child>
  readonly measurements: MeasureChildren
  readonly fail: Diagnostics["fail"]
}

export interface Placed {
  readonly index: number
  readonly sized: Sized
  readonly x: number
  readonly y: number
  /** How a label aligns its lines in this occurrence, unless it sets textAlign. */
  readonly lineAlign: Scene.Point | undefined
}

export interface Arrangement {
  readonly missing?: MissingSize | undefined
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

/** Keep the original indices for painting and diagnostics. Attachments wait for the final size. */
export const partition = (
  nodes: ReadonlyArray<Scene.Node>,
  layout: Scene.Layout,
  childAt: (node: Scene.Node, index: number) => Where,
  { warn, ignoreSpan }: Pick<Diagnostics, "warn" | "ignoreSpan">,
) => {
  const items: Array<Child> = []
  const attachments: Array<{ readonly child: Scene.Node; readonly index: number; readonly where: Where }> = []
  nodes.forEach((child, index) => {
    const where = childAt(child, index)
    if (child._tag === "LinkedPath" || anchorRef(child.at) !== undefined) attachments.push({ child, index, where })
    else items.push({ child, index, where })
  })
  if (layout.direction !== "grid") {
    for (const { child, where } of items) if (child.span !== undefined) ignoreSpan(where)
  }
  if (layout.direction === "overlap" || layout.direction === "grid") {
    for (const { child, where } of items) {
      if (child.grow !== undefined) {
        warn(
          where,
          "ignored",
          `grow shares what a row or a column leaves, and its group is ${article(layout.direction)}: remove it`,
        )
      }
    }
  }
  return { items, attachments }
}
