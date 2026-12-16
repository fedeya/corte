// Layout: where every node of a frame goes, and how big it is. A pure pass from the Scene IR, which
// says what a view means, to the laid tree Skia draws, which says where each thing is.
//
// Constraints go down, sizes go up, and the parent places, as in Flutter, SwiftUI, Compose and
// Yoga. A parent offers each child a room, each axis bounded or not and tight or loose; the child
// sizes itself in it; the parent places it. Each node is laid out once per room: measuring a child
// and then placing it share the work, so a frame's cost grows with its nodes, not their depth.
import * as Effect from "effect/Effect"
import * as DrawnBy from "../scene/drawn-by.ts"
import type * as Scene from "../scene.ts"
import type * as Metrics from "../text/metrics.ts"
import * as Anchors from "./anchors.ts"
import * as Drawn from "./drawn.ts"
import { alignOf, anchorPoint, attached as placedAfter, pinOf, share } from "./alignment.ts"
import { diagnostics, type FrameLayoutError, type Finding, type Said, type Where } from "./diagnostics.ts"
import { allocated, sizing, tightRoom, type Room, type Sized, type BoxNode } from "./sizing.ts"
import { paints } from "./paint.ts"
import { measurements } from "./measurement.ts"
import { type GroupAlignment, groupLayout } from "./groups.ts"
import { leafLayout, type Sizes } from "./leaves.ts"
import { textLayout } from "./text.ts"

export { FrameLayoutError, LayoutProblem, Finding } from "./diagnostics.ts"
export type { Sizes } from "./leaves.ts"

/** A box in its parent group's coordinates, before its own `translate` and `transform`. */
export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A frame laid out: the tree to draw, and what layout found on the way. */
export interface Laid {
  readonly frame: Drawn.Frame
  /** What can't be laid out, each node once. */
  readonly errors: ReadonlyArray<FrameLayoutError>
  readonly findings: ReadonlyArray<Finding>
  /** Where layout put each node of the frame, in its group's coordinates. */
  readonly boxes: WeakMap<Scene.Node, Box>
  readonly measurements: WeakMap<Scene.Group, ReadonlyMap<string, Anchors.Measurement>>
  /** The points each drawn occurrence of a `Video.measure` read. */
  readonly points: WeakMap<Drawn.Node, ReadonlyMap<string, Anchors.Measurement>>
  /** Where each drawing pinned at a point met it. */
  readonly joints: WeakMap<Drawn.Node, Anchors.Joint>
  /** The source and placed box of each occurrence in the drawn tree. */
  readonly sources: WeakMap<Drawn.Node, Drawn.Source>
  /** The natural sizes of the pictures it was laid out with. */
  readonly sizes: Sizes
}

/** A node's `align` point of its group's inside, over its group's own, as a point there. */
const alignedAt = (own: Scene.Align | undefined, group: Scene.Align | undefined): Scene.Position => {
  const { x, y } = alignOf(own, group)
  return { x: `${share(x) * 100}%`, y: `${share(y) * 100}%` }
}

const cache = new WeakMap<Scene.Frame, WeakMap<Metrics.Fonts, WeakMap<Sizes, Laid>>>()

/**
 * Lays a frame out with the declared fonts and the natural sizes of its pictures: the tree to draw,
 * what can't be laid out, and what likely isn't meant. The same frame, fonts and sizes give the
 * same object.
 */
export const lay = (frame: Scene.Frame, fonts: Metrics.Fonts, sizes: Sizes): Laid => {
  let byFonts = cache.get(frame)
  if (byFonts === undefined) cache.set(frame, (byFonts = new WeakMap()))
  let bySizes = byFonts.get(fonts)
  if (bySizes === undefined) byFonts.set(fonts, (bySizes = new WeakMap()))
  const known = bySizes.get(sizes)
  if (known !== undefined) return known
  const laid = layFrame(frame, fonts, sizes)
  bySizes.set(sizes, laid)
  return laid
}

const layFrame = (frame: Scene.Frame, fonts: Metrics.Fonts, sizes: Sizes): Laid => {
  const reports = diagnostics()
  const { errors, findings, fail, warn, ignoreSpan, placing } = reports
  const boxes = new WeakMap<Scene.Node, Box>()
  const sources = new WeakMap<Drawn.Node, Drawn.Source>()
  const roomMeasurements = new WeakMap<Scene.Group, ReadonlyMap<string, Anchors.Measurement>>()
  const points = new WeakMap<Drawn.Node, ReadonlyMap<string, Anchors.Measurement>>()
  const joints = new WeakMap<Drawn.Node, Anchors.Joint>()
  const anchors = new WeakMap<Drawn.Node, Anchors.Placement>()
  let hasReferences = false
  const size = sizing(reports)
  const paint = paints((name, tile) => {
    const inside = groups.layInside(tile.children, tile.width, tile.height, { at: name, node: name }, ".", {
      direction: "overlap",
      fit: "expand",
    })
    if (!hasReferences) return inside
    return { ...inside, children: resolve(Drawn.Group(inside), tile).children }
  })
  const alignments: GroupAlignment = { current: undefined }
  const groups = groupLayout({
    alignments,
    measurements: measurements(lay, reports.measure),
    diagnostics: reports,
    sizing: size,
    paints: paint,
    linkedPath,
  })
  const { layGroup } = groups
  const { layText, spansOf } = textLayout({ fonts, sizing: size, paints: paint, warn })
  const layLeaf = leafLayout({ fonts, sizes, sizing: size, paints: paint, warn, groups })

  function resolve(top: Drawn.Group, picture: Scene.Viewport) {
    return Anchors.resolve(
      top,
      picture,
      anchors,
      boxes,
      sources,
      sizes,
      fail,
      paint.paintLinkedPath,
      roomMeasurements,
      points,
      spansOf,
      joints,
    )
  }

  function linkedPath(child: Scene.LinkedPath, where: Where) {
    const drawn = Drawn.Group({ children: [] })
    if (placing()) {
      hasReferences = true
      sources.set(drawn, { node: child })
      anchors.set(drawn, { _tag: "LinkedPath", path: child, where })
    }
    return drawn
  }

  // Each node laid out once per room: measuring and then placing don't lay a subtree out again.
  interface Remembered {
    readonly sized: Sized
    readonly said: ReadonlyArray<Said>
  }
  const laidByRoom = new WeakMap<BoxNode, Map<string, Remembered>>()
  function lay(node: BoxNode, room: Room, where: Where): Sized {
    const key = [
      room.width,
      room.height,
      room.tightWidth,
      room.tightHeight,
      room.basisWidth,
      room.basisHeight,
      room.shared,
      room.missing,
      where.node,
      where.at,
    ].join("|")
    let byRoom = laidByRoom.get(node)
    if (byRoom === undefined) laidByRoom.set(node, (byRoom = new Map<string, Remembered>()))
    const hit = byRoom.get(key)
    if (hit !== undefined) {
      reports.replay(hit.said)
      return remembered(node, hit.sized, where)
    }
    const { value: sized, said } = reports.capture(() => allocated(node, layOnce(node, room, where), room))
    byRoom.set(key, { sized, said })
    return remembered(node, sized, where)
  }

  /** The node, emitted where it's placed, remembered with its box and what it was laid out from. */
  const remembered = (node: BoxNode, sized: Sized, where: Where): Sized => ({
    ...sized,
    emit: (x, y, lineAlign) => {
      const box = { x, y, width: sized.width, height: sized.height }
      // Its group's alignment, read before what it holds is drawn and sets its own.
      const groupAlign = alignments.current
      const drawn = sized.emit(x, y, lineAlign)
      const source: Drawn.Source = { node, box: placing() ? box : undefined }
      if (placing()) {
        boxes.set(node, box)
        // Placed after layout, it's pinned at its `at`, or at its own `align` point of its group's inside.
        const at = placedAfter(node) ? (node.at ?? alignedAt(node.align, groupAlign)) : undefined
        const namedSpans = node._tag === "Text" && node.runs?.some((run) => run.id !== undefined) === true
        const framing = node._tag === "Group" ? node.framing : undefined
        const resolves =
          at !== undefined || framing !== undefined || (node._tag === "Group" && node.measures !== undefined)
        if (node.id !== undefined || namedSpans || resolves) {
          anchors.set(drawn, {
            _tag: "Box",
            id: node.id,
            box,
            where,
            at,
            pin: pinOf(node, sized),
            framing,
            anchor: anchorPoint(node.anchor),
            // Without an `at` there's no point to take a turn from: layout says it's ignored.
            inherit: node.at === undefined ? undefined : node.inherit,
          })
          if (resolves) hasReferences = true
        }
      }
      sources.set(drawn, source)
      if (drawn._tag === "Group" && drawn.same === true) {
        const [inner] = drawn.children
        if (inner !== undefined) sources.set(inner, source)
      }
      return drawn
    },
  })

  const layOnce = (node: BoxNode, room: Room, where: Where): Sized => {
    if (node.aspect !== undefined && (node._tag === "Text" || node._tag === "TextPath")) {
      warn(where, "ignored", "text has no aspect: its lines size it. Remove `aspect`")
    }
    if (node.inherit !== undefined && node.at === undefined) {
      warn(
        where,
        "ignored",
        "inherit takes the turn and scale of the point it's pinned at: give it an `at`, or remove `inherit`",
      )
    }
    if (node._tag === "Group") return layGroup(node, room, where)
    if (node._tag === "Text") return layText(node, room, where)
    return layLeaf(node, room, where)
  }

  const root = frame.root
  const rootWhere: Where = { at: DrawnBy.of(root).at(-1)?.view ?? DrawnBy.ownerOf(root) ?? "frame", node: "r" }
  // A root pinned or aligned is placed in the frame as in a group the frame's size; one that
  // isn't fills it.
  const placedRoot = root.at !== undefined || root.align !== undefined || root.anchor !== undefined
  if (!placedRoot && root.span !== undefined) ignoreSpan(rootWhere)
  const sized = placedRoot
    ? layGroup(
        {
          _tag: "Group",
          width: frame.width,
          height: frame.height,
          layout: { direction: "overlap", fit: "expand" },
          children: [root],
        },
        tightRoom(frame.width, frame.height),
        rootWhere,
        ".",
        () => rootWhere,
      )
    : lay(root, tightRoom(frame.width, frame.height), rootWhere)
  const drawn = sized.emit(0, 0)
  const top: Drawn.Group = placedRoot
    ? Drawn.Group({ same: true, children: drawn._tag === "Group" ? drawn.children : [drawn] })
    : drawn._tag === "Group"
      ? drawn
      : Drawn.Group({ children: [drawn] })
  const attached = hasReferences ? resolve(top, frame) : top
  return {
    frame: Drawn.Frame({ width: frame.width, height: frame.height, root: attached }),
    errors,
    findings,
    boxes,
    measurements: roomMeasurements,
    points,
    joints,
    sources,
    sizes,
  }
}

const sizesByAssets = new WeakMap<object, Sizes>()

/**
 * The natural sizes of loaded pictures, for `lay`: the same object for the same assets, so every
 * frame drawn with them shares the layout cache.
 */
export const sizesOf = (assets: {
  readonly images: ReadonlyMap<string, Scene.Viewport>
  readonly videos: ReadonlyMap<string, Scene.Viewport>
}): Sizes => {
  const known = sizesByAssets.get(assets)
  if (known !== undefined) return known
  // A frame may be the first to use a file, even after layout has been prepared.
  const sizes: Sizes = { get: (id) => assets.images.get(id) ?? assets.videos.get(id) }
  sizesByAssets.set(assets, sizes)
  return sizes
}

/** A frame laid out to draw, or the first node in it that can't be. */
export const laidOut = (
  frame: Scene.Frame,
  fonts: Metrics.Fonts,
  sizes: Sizes,
): Effect.Effect<Drawn.Frame, FrameLayoutError> => {
  const laid = lay(frame, fonts, sizes)
  const [first] = laid.errors
  return first === undefined ? Effect.succeed(laid.frame) : Effect.fail(first)
}
