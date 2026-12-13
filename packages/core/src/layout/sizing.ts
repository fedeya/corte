import type * as Scene from "../scene.ts"
import type * as Drawn from "./drawn.ts"
import { kindOf, round, type Diagnostics, type MissingSize, type Where } from "./diagnostics.ts"

/**
 * What a parent offers along each axis: at most `width`, or exactly it when tight; none is
 * unbounded. `basis` is the group's inside, what a percentage is of.
 */
export interface Room {
  /** A line or track resolved to zero because it lacked content to measure. */
  readonly missing?: MissingSize | undefined
  readonly width: number | undefined
  readonly height: number | undefined
  readonly tightWidth: boolean
  readonly tightHeight: boolean
  readonly basisWidth: number | undefined
  readonly basisHeight: number | undefined
  /** The axis a row or a column shares out, when it offers the room to one that grows: its share is its size there. */
  readonly shared?: Axis | undefined
}

/** A node laid out in a room: its size, its baselines, and how to emit it once placed. */
export interface Sized {
  /** A content-sized box can collapse without anyone giving it a size. A real zero still counts. */
  readonly missing?: MissingSize | undefined
  readonly width: number
  readonly height: number
  /** Its first and last baselines, from its top. */
  readonly baseline?: number | undefined
  readonly lastBaseline?: number | undefined
  /** The laid node, its box's top-left at (`x`, `y`) of its parent. */
  readonly emit: (x: number, y: number, lineAlign?: Scene.Point) => Drawn.Node
}

export const missingAxes = (width: boolean, height: boolean): MissingSize | undefined =>
  width ? (height ? "both" : "width") : height ? "height" : undefined

export const hasSize = (sized: Pick<Sized, "missing">, axis: Axis) => sized.missing !== "both" && sized.missing !== axis

export type Axis = "width" | "height"
export type BoxNode = Exclude<Scene.Node, Scene.LinkedPath>

export type Lay = (node: BoxNode, room: Room, where: Where) => Sized

export const tightRoom = (width: number, height: number): Room => ({
  width,
  height,
  tightWidth: true,
  tightHeight: true,
  basisWidth: width,
  basisHeight: height,
})

export const percent = (value: unknown) =>
  typeof value === "string" && value.endsWith("%") ? Number(value.slice(0, -1)) / 100 : undefined
export const resolve = (coordinate: Scene.Coordinate, size: number) =>
  percent(coordinate) === undefined ? Number(coordinate) : (percent(coordinate) ?? 0) * size

/** What has no content to size it: it fills its room, as SwiftUI's shapes do. */
export const isShape = (node: Scene.Node) =>
  node._tag === "Rect" || node._tag === "Ellipse" || node._tag === "Pixels" || node._tag === "Instances"
/** Whether it fills along an axis: said, or a shape without a size there. */
export const fills = (node: BoxNode, axis: Axis) =>
  node[axis] === "fill" || (isShape(node) && node[axis] === undefined && node.aspect === undefined)
export const least = (a: number | undefined, b: number | undefined) =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b)

// During a content measurement a shape that normally fills is measured with a synthetic zero.
export const supplies = (child: BoxNode, size: Sized, axis: Axis) =>
  size[axis] !== 0 || (hasSize(size, axis) && !(isShape(child) && fills(child, axis)))

// A tight zero allocated by an empty track or line carries the same missing axis into its paint.
export const allocated = (child: BoxNode, sized: Sized, room: Room): Sized => {
  if (room.missing === undefined) return sized
  const absent = (axis: Axis) => sized[axis] === 0 && (child[axis] === undefined || child[axis] === "fill")
  return {
    ...sized,
    missing: missingAxes(
      !hasSize(sized, "width") || (!hasSize(room, "width") && absent("width")),
      !hasSize(sized, "height") || (!hasSize(room, "height") && absent("height")),
    ),
  }
}

/** A size clamped to its node's least and most. */
export const bound = (node: BoxNode, axis: Axis, value: number) => {
  const low = axis === "width" ? node.minWidth : node.minHeight
  const high = axis === "width" ? node.maxWidth : node.maxHeight
  return Math.max(low ?? 0, Math.min(high ?? Number.POSITIVE_INFINITY, value))
}

/** A size from what's given, keeping `aspect`; given neither, as big as the room lets it be. */
const keepAspect = (aspect: number, width: number | undefined, height: number | undefined, room: Room) => {
  if (width !== undefined && height === undefined) return { width, height: width / aspect }
  if (height !== undefined && width === undefined) return { width: height * aspect, height }
  if (width !== undefined && height !== undefined) return { width, height }
  const scale = Math.min((room.width ?? Number.POSITIVE_INFINITY) / aspect, room.height ?? Number.POSITIVE_INFINITY)
  return scale === Number.POSITIVE_INFINITY ? undefined : { width: scale * aspect, height: scale }
}

/**
 * A picture's or a path's natural size, `natural`, scaled down into its room and its most, or up to
 * its least, keeping its aspect; its least wins, as CSS's min wins over its max.
 */
export const naturally = (node: BoxNode, natural: { readonly width: number; readonly height: number }, room: Room) => {
  const down = Math.min(
    1,
    (least(room.width, node.maxWidth) ?? Number.POSITIVE_INFINITY) / natural.width,
    (least(room.height, node.maxHeight) ?? Number.POSITIVE_INFINITY) / natural.height,
  )
  const scale = Math.max(down, (node.minWidth ?? 0) / natural.width, (node.minHeight ?? 0) / natural.height)
  return { width: natural.width * scale, height: natural.height * scale }
}

export const sizing = ({ fail, warn }: Pick<Diagnostics, "warn" | "fail">) => {
  /** Its size along one axis before its content: its own, a share, or its room when it fills or the room is tight. */
  const own = (node: BoxNode, axis: Axis, room: Room, where: Where): number | undefined => {
    const extent = node[axis]
    const offer = room[axis]
    const tight = axis === "width" ? room.tightWidth : room.tightHeight
    if (room.shared === axis && offer !== undefined) return bound(node, axis, offer)
    if (typeof extent === "number") return bound(node, axis, extent)
    const fraction = percent(extent)
    if (fraction !== undefined) {
      const basis = axis === "width" ? room.basisWidth : room.basisHeight
      if (basis === undefined) {
        fail(
          where,
          "ShareWithoutRoom",
          `its ${axis} is a share of its group's, and its group has none: give the group a ${axis}, or "fill"`,
        )
        return 0
      }
      return bound(node, axis, basis * fraction)
    }
    if (fills(node, axis)) {
      if (offer === undefined) {
        fail(
          where,
          "FillWithoutRoom",
          isShape(node) && extent === undefined
            ? `a ${kindOf[node._tag]} without a ${axis} takes its group's, and its group has none: give the ${kindOf[node._tag]} a ${axis}, or its group one`
            : `it fills its ${axis}, and nothing gives it one: give it a ${axis} in pixels, or give its group a ${axis}`,
        )
        return 0
      }
      return bound(node, axis, offer)
    }
    return tight && offer !== undefined ? bound(node, axis, offer) : undefined
  }

  /**
   * A size that keeps `aspect` from the side given, or as big as its room and its most let it be,
   * held to its least and most: held off its aspect by them, it says so when the aspect is its own.
   */
  const aspectKept = (
    node: BoxNode,
    aspect: number,
    width: number | undefined,
    height: number | undefined,
    room: Room,
    where: Where,
  ) => {
    const kept = keepAspect(aspect, width, height, {
      ...room,
      width: least(room.width, node.maxWidth),
      height: least(room.height, node.maxHeight),
    })
    if (kept === undefined) return undefined
    const held = { width: bound(node, "width", kept.width), height: bound(node, "height", kept.height) }
    if (
      node.aspect !== undefined &&
      (Math.abs(held.width - kept.width) > 0.5 || Math.abs(held.height - kept.height) > 0.5)
    ) {
      warn(
        where,
        "aspectLost",
        `its aspect ${aspect} is lost: its least and most hold it to ${round(held.width)} by ${round(held.height)}`,
      )
    }
    return held
  }

  /** Its `aspect` kept or lost: lost to a tight room on both axes, or to sizes given both ways. */
  const aspectSized = (
    node: BoxNode,
    width: number | undefined,
    height: number | undefined,
    room: Room,
    where: Where,
  ) => {
    const { aspect } = node
    if (aspect === undefined) return { width, height }
    if (width !== undefined && height !== undefined) {
      if (Math.abs(width / Math.max(height, 1e-9) - aspect) > 1e-3) {
        warn(
          where,
          "aspectLost",
          `its aspect ${aspect} is lost: it's ${round(width)} by ${round(height)}, ${room.tightWidth && room.tightHeight ? "its room's size" : "both sides given"}`,
        )
      }
      return { width, height }
    }
    const kept = aspectKept(node, aspect, width, height, room, where)
    if (kept === undefined) {
      fail(where, "AspectWithoutSize", "nothing gives it a width or a height to keep its aspect from: give it one")
      return { width: 0, height: 0 }
    }
    return kept
  }
  return { own, aspectKept, aspectSized }
}

export type Sizing = ReturnType<typeof sizing>
