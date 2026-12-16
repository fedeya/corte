import { projection } from "../scene/deformation.ts"
import type * as Scene from "../scene.ts"
import * as Drawn from "./drawn.ts"
import { anchorAlong, attached } from "./alignment.ts"
import { named, round, type Where, type Diagnostics } from "./diagnostics.ts"
import { effectsOf, radiusOf, type Inside, type Paints } from "./paint.ts"
import {
  fills,
  hasSize,
  missingAxes,
  least,
  tightRoom,
  type Axis,
  type BoxNode,
  type Room,
  type Sized,
  type Sizing,
} from "./sizing.ts"
import { groupRoom } from "./group-room.ts"
import { measuring, partition } from "./arrangement.ts"
import type { Measurements } from "./measurement.ts"
import { flow } from "./flow.ts"
import { grid } from "./grid.ts"
import { overlap } from "./overlap.ts"

const painted = (child: BoxNode) => {
  if (child.opacity === 0) return false
  switch (child._tag) {
    case "Group":
    case "Rect":
    case "Ellipse":
      return (
        (child.fill !== undefined && child.fillOpacity !== 0) ||
        (child.stroke !== undefined && child.stroke.width !== 0)
      )
    case "Pixels":
    case "Instances":
      return true
    default:
      return false
  }
}

/** The alignment of the group whose child is being drawn, if it aligns its children to a point. */
export interface GroupAlignment {
  current: Scene.Align | undefined
}

export const groupLayout = ({
  measurements,
  diagnostics,
  sizing: { own, aspectSized },
  paints: { paintIn, strokeIn },
  linkedPath,
  alignments,
}: {
  /**
   * The alignment a child placed after layout takes from its group, for when it has no `at`: set
   * while that child is drawn, since the same node can be drawn in groups aligned apart.
   */
  readonly alignments: GroupAlignment
  readonly measurements: Measurements
  readonly diagnostics: Pick<Diagnostics, "warn" | "fail" | "ignoreSpan" | "missingSize">
  readonly sizing: Pick<Sizing, "own" | "aspectSized">
  readonly paints: Pick<Paints, "paintIn" | "strokeIn">
  readonly linkedPath: (node: Scene.LinkedPath, where: Where) => Drawn.Node
}) => {
  const { measure, lay } = measurements
  const { warn, fail } = diagnostics
  /**
   * Nodes laid out in a box of their own, `width` by `height`, tight, as a frame's root is: each laid
   * node at its index, and the order they're painted in when their `zIndex` changes it.
   */
  const layInside = (
    children: ReadonlyArray<Scene.Node>,
    width: number,
    height: number,
    where: Where,
    sign = ".",
    layout?: Scene.Overlap,
  ): Inside => {
    const inside: Scene.Group = { _tag: "Group", width, height, children, ...(layout === undefined ? {} : { layout }) }
    const laid = layGroup(inside, tightRoom(width, height), where, sign)
    const drawn = laid.emit(0, 0)
    if (drawn._tag !== "Group") return { children: [drawn] }
    return drawn.order === undefined ? { children: drawn.children } : { children: drawn.children, order: drawn.order }
  }

  const layGroup = (
    node: Scene.Group,
    room: Room,
    here: Where,
    sign = ".",
    whereOf?: (child: Scene.Node, index: number) => Where,
  ): Sized => {
    const layout: Scene.Layout = node.layout ?? { direction: "overlap" }
    let ownW = own(node, "width", room, here)
    let ownH = own(node, "height", room, here)
    const { aspect } = node
    if (aspect !== undefined) {
      // Sized by what it holds, it's the least box of its aspect around that, as wide as its room
      // and its most let it be: a group keeps its aspect as a leaf does.
      const content =
        ownW === undefined && ownH === undefined
          ? measure(() => layGroup({ ...node, aspect: undefined }, room, here, sign, whereOf))
          : undefined
      const wide =
        content === undefined
          ? ownW
          : Math.min(
              Math.max(content.width, content.height * aspect),
              least(room.width, node.maxWidth) ?? Number.POSITIVE_INFINITY,
            )
      // A ratio relates dimensions. It cannot supply a size to an empty group by itself.
      if (content?.missing !== "both") {
        const kept = aspectSized(node, wide, content === undefined ? ownH : undefined, room, here)
        ownW = kept.width
        ownH = kept.height
      }
    }
    const childAt =
      whereOf ?? ((child: Scene.Node, index: number) => named(here, child, index, `${here.node}${sign}${index}`))
    const space = groupRoom(node, room, ownW, ownH)
    const { padX, padY } = space
    if ((ownW !== undefined && padX > ownW + 1e-6) || (ownH !== undefined && padY > ownH + 1e-6)) {
      warn(here, "overflow", `its padding is bigger than its box, ${round(ownW ?? 0)} by ${round(ownH ?? 0)}`)
    }
    const { items, attachments } = partition(node.children, layout, childAt, diagnostics)
    const input = { space, items, measurements, fail }
    const { inW, inH, placed, baseline, lastBaseline, missing } =
      layout.direction === "overlap"
        ? overlap(layout, input)
        : layout.direction === "grid"
          ? grid(layout, input, { warn, here })
          : flow(layout, input, {
              warn,
              contentMain: measurements.measuredByContent(node, layout.direction === "row" ? "width" : "height"),
            })
    // What its content takes is held to its room, as Flutter's and Compose's are: more is overflow.
    const width = ownW ?? Math.min(inW + padX, room.width ?? Number.POSITIVE_INFINITY)
    const height = ownH ?? Math.min(inH + padY, room.height ?? Number.POSITIVE_INFINITY)
    // Only layout participants size this group. Attachments are placed afterwards.
    const absent = (axis: Axis) =>
      layout.direction === "overlap"
        ? missing === axis || missing === "both"
        : !placed.some(({ sized }) => hasSize(sized, axis))
    const unsized = missingAxes(
      width === 0 && ownW === undefined && node.minWidth === undefined && node.maxWidth !== 0 && absent("width"),
      height === 0 && ownH === undefined && node.minHeight === undefined && node.maxHeight !== 0 && absent("height"),
    )
    // Held by its room to less than what it holds takes, its content runs past its own laid box:
    // check it against its own box, not its parent's, so a squeezed sibling is reported even when it
    // stays inside its parent.
    const heldW = ownW === undefined && inW + padX > width + 0.5
    const heldH = ownH === undefined && inH + padY > height + 0.5
    if (heldW || heldH) {
      warn(
        here,
        "overflow",
        `what it holds takes ${round(inW + padX)} by ${round(inH + padY)}, more than the ${round(width)} by ${round(height)} its group gives it: give it more room, or hold less`,
        here,
      )
    }
    // A group with a size of its own, or held to its most, says what it places runs past it.
    const sizedOwn =
      ownW !== undefined || ownH !== undefined || node.maxWidth !== undefined || node.maxHeight !== undefined
    if (!heldW && !heldH && sizedOwn) {
      for (const { index, sized: child, x, y } of placed) {
        const past = [
          x < -0.5 ? "left" : undefined,
          y < -0.5 ? "top" : undefined,
          x + child.width > width + 0.5 ? "right" : undefined,
          y + child.height > height + 0.5 ? "bottom" : undefined,
        ].filter((side) => side !== undefined)
        const kid = node.children[index]
        // A child pinned with `at` is where its author put it: only what the layout placed is its to answer for.
        if (past.length > 0 && kid !== undefined && kid._tag !== "LinkedPath" && kid.at === undefined) {
          warn(
            childAt(kid, index),
            "overflow",
            `it runs past its group's ${past.join(" and ")} edge${past.length > 1 ? "s" : ""}: it's ${round(child.width)} by ${round(child.height)} at (${round(x)}, ${round(y)}) in a group ${round(width)} by ${round(height)}`,
            here,
          )
        }
      }
    }
    // References use the finished group's room, without contributing to its size.
    for (const { child, index, where } of attachments) {
      let sized: Sized
      if (child._tag === "LinkedPath") {
        sized = { width: 0, height: 0, emit: () => linkedPath(child, where) }
      } else {
        if (child.grow !== undefined || child.span !== undefined) {
          warn(where, "ignored", "an anchored node is outside the group's layout: remove its grow or span")
        }
        const basisWidth = Math.max(0, width - padX)
        const basisHeight = Math.max(0, height - padY)
        const fillWidth = fills(child, "width")
        const fillHeight = fills(child, "height")
        sized = lay(
          child,
          {
            width: fillWidth ? basisWidth : undefined,
            height: fillHeight ? basisHeight : undefined,
            tightWidth: fillWidth,
            tightHeight: fillHeight,
            basisWidth,
            basisHeight,
          },
          where,
        )
      }
      // Nothing moves a measuring group after layout: it starts where its group's inside does.
      const inside = child._tag !== "LinkedPath" && measuring(child) && !attached(child)
      // An overlap aligns what it holds to a point of its inside, as the drawing's own align would.
      const align = layout.direction === "overlap" ? layout.align : undefined
      const laid = sized
      placed.push({
        index,
        sized: {
          ...laid,
          emit: (x, y, line) => {
            const outer = alignments.current
            alignments.current = align
            try {
              return laid.emit(x, y, line)
            } finally {
              alignments.current = outer
            }
          },
        },
        x: inside ? space.pad.left : 0,
        y: inside ? space.pad.top : 0,
        lineAlign: child._tag === "LinkedPath" ? undefined : anchorAlong(child.anchor),
      })
    }
    for (const { index, sized } of placed) {
      if (sized.missing === undefined) continue
      const child = node.children[index]
      if (child !== undefined && child._tag !== "LinkedPath" && painted(child)) {
        diagnostics.missingSize(childAt(child, index), sized.missing)
      }
    }
    // Paint by `zIndex`, then in the view's order.
    const depth = (index: number) => node.children[index]?.zIndex ?? 0
    const order = [...placed]
      .sort((a, b) => depth(a.index) - depth(b.index) || a.index - b.index)
      .map(({ index }) => index)
    const reordered = order.some((index, position) => index !== position)
    const { fill, stroke, fillOpacity } = node
    return {
      width,
      height,
      missing: unsized,
      ...(baseline === undefined ? {} : { baseline }),
      ...(lastBaseline === undefined ? {} : { lastBaseline }),
      emit: (x, y) => {
        const byIndex = new Map(placed.map((entry) => [entry.index, entry]))
        const children = node.children.map((_, index) => {
          const entry = byIndex.get(index)
          return entry === undefined
            ? Drawn.Group({ children: [] })
            : entry.sized.emit(entry.x, entry.y, entry.lineAlign)
        })
        // A mask lets through the alpha it paints, the same in any order.
        const mask =
          node.mask === undefined
            ? undefined
            : layInside(node.mask, width, height, { at: `${here.at} › mask`, node: here.node }, "~").children
        return Drawn.Group({
          ...effectsOf(node, { width, height, baseline, lastBaseline }, x, y),
          ...(node.deformation === undefined
            ? {}
            : {
                deformation: {
                  ...("points" in node.deformation
                    ? {
                        columns: node.deformation.columns,
                        rows: node.deformation.rows,
                        points: node.deformation.points,
                      }
                    : { projection: projection(node.deformation) }),
                  width,
                  height,
                },
              }),
          ...(mask === undefined ? {} : { mask }),
          ...(node.inputs === undefined
            ? {}
            : {
                inputs: node.inputs.map((input, index) => ({
                  ...layTexture(layInside, input, index, width, height, here),
                  pass: input.pass,
                })),
              }),
          ...(node.layer === undefined ? {} : { layer: node.layer, size: { width, height } }),
          ...(fill === undefined && stroke === undefined
            ? {}
            : {
                backdrop: {
                  _tag: "Rect",
                  x: 0,
                  y: 0,
                  width,
                  height,
                  ...radiusOf(node.radius, width, height),
                  ...(fill === undefined ? {} : { fill: paintIn(fill, 0, 0, width, height) }),
                  ...(fillOpacity === undefined ? {} : { fillOpacity }),
                  ...(stroke === undefined ? {} : { stroke: strokeIn(stroke, 0, 0, width, height) }),
                },
              }),
          ...(reordered ? { order } : {}),
          children,
        })
      },
    }
  }
  return { layInside, layGroup }
}

export type Groups = ReturnType<typeof groupLayout>

export const layTexture = (
  layInside: Groups["layInside"],
  input: Scene.PixelsInput,
  index: number,
  width: number,
  height: number,
  where: Where,
): Drawn.PixelsInput => ({
  name: input.name,
  ...(input.width === "fill" ? { width, height, followsSource: true } : { width: input.width, height: input.height }),
  // A texture is its contents' frame: what it holds is laid out there as a frame's root is,
  // and painted in the order of their `zIndex`.
  ...layInside(
    input.children,
    input.width === "fill" ? width : input.width,
    input.height === "fill" ? height : input.height,
    { at: `${where.at} › texture[${index}] "${input.name}"`, node: `${where.node}:${index}` },
    ".",
    { direction: "overlap", fit: "expand" },
  ),
})
