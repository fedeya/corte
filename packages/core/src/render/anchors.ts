import type * as Scene from "../scene.ts"
import { affineOf, compose, identity, invert, moved, pointThrough, type Affine } from "./affine.ts"
import * as Drawn from "./drawn.ts"

interface Where {
  readonly at: string
  readonly node: string
}

export type Placement =
  | {
      readonly _tag: "Box"
      readonly where: Where
      readonly box: Drawn.Box
      readonly id: string | undefined
      readonly at: Scene.AnchorRef | undefined
      readonly pin: Drawn.Point
    }
  | { readonly _tag: "Line"; readonly where: Where; readonly line: Scene.Line }

type Problem = "MissingAnchor" | "DuplicateAnchor" | "AnchorCycle" | "AnchorTransform"

interface Canvas {
  readonly ids: Map<string, Array<Entry>>
}

interface Entry {
  readonly node: Drawn.Node
  readonly placement: Placement | undefined
  readonly parent: Entry | undefined
  readonly canvas: Canvas
}

const zero: Drawn.Point = { x: 0, y: 0 }
const origin = (coordinate: Scene.AnchorRef["point"]["x"], size: number) => {
  switch (coordinate) {
    case "start":
      return 0
    case "center":
      return size / 2
    case "end":
      return size
    default:
      return size * (Number(coordinate.slice(0, -1)) / 100)
  }
}

/** Resolve references after sizes and transforms are known, before any painter sees the tree. */
export const resolve = (
  root: Drawn.Group,
  placements: WeakMap<Drawn.Node, Placement>,
  boxes: WeakMap<Scene.Node, Drawn.Box>,
  sources: WeakMap<Drawn.Node, Scene.Node>,
  fail: (where: Where, problem: Problem, detail: string) => void,
): Drawn.Group => {
  const entries = new WeakMap<Drawn.Node, Entry>()
  const index = (node: Drawn.Node, parent: Entry | undefined, outer: Canvas): void => {
    const source = sources.get(node)
    const canvas =
      source?._tag === "Group" && source.anchorScope === true ? { ids: new Map<string, Array<Entry>>() } : outer
    const placement = placements.get(node)
    const entry = { node, placement, parent, canvas }
    entries.set(node, entry)
    if (placement?._tag === "Box" && placement.id !== undefined) {
      const found = canvas.ids.get(placement.id)
      if (found === undefined) canvas.ids.set(placement.id, [entry])
      else found.push(entry)
    }
    if (node._tag === "Group") {
      for (const child of node.children) index(child, entry, canvas)
      for (const child of node.mask ?? []) index(child, entry, canvas)
    }
    if (node._tag === "Pixels") {
      for (const input of node.inputs ?? []) {
        const texture = { ids: new Map<string, Array<Entry>>() }
        for (const child of input.children) index(child, undefined, texture)
      }
    }
  }
  index(root, undefined, { ids: new Map() })

  const shifting = new WeakSet<Entry>()
  const shifted = new WeakMap<Entry, Drawn.Point | undefined>()
  const shiftOf = (entry: Entry): Drawn.Point | undefined => {
    const { placement } = entry
    if (placement?._tag !== "Box" || placement.at === undefined) return zero
    if (shifted.has(entry)) return shifted.get(entry)
    if (shifting.has(entry)) {
      fail(
        placement.where,
        "AnchorCycle",
        `its placement depends on itself through ${JSON.stringify(placement.at.id)}: attach to a different node`,
      )
      return undefined
    }
    shifting.add(entry)
    const point = pointOf(entry, placement.at, placement.where)
    shifting.delete(entry)
    const shift =
      point === undefined
        ? undefined
        : { x: point.x - placement.box.x - placement.pin.x, y: point.y - placement.box.y - placement.pin.y }
    shifted.set(entry, shift)
    return shift
  }

  // Only go as far as the shared group. Its transform applies to both nodes, even when it scales
  // them to zero, and never needs to be inverted. The target itself is included in its route.
  const sharedParent = (parent: Entry | undefined, target: Entry): Entry | undefined => {
    const above = new Set<Entry>()
    for (let up = parent; up !== undefined; up = up.parent) above.add(up)
    for (let up: Entry | undefined = target; up !== undefined; up = up.parent) if (above.has(up)) return up
    return undefined
  }

  const upTo = (entry: Entry | undefined, end: Entry | undefined): Affine | undefined => {
    let map = identity
    for (let up = entry; up !== undefined && up !== end; up = up.parent) {
      const shift = shiftOf(up)
      if (shift === undefined) return undefined
      const { node, placement } = up
      const local =
        node._tag === "Group"
          ? affineOf(node)
          : placement?._tag === "Box"
            ? moved(placement.box.x, placement.box.y)
            : identity
      map = compose(compose(moved(shift.x, shift.y), local), map)
    }
    return map
  }

  const pointOf = (entry: Entry, anchor: Scene.AnchorRef, where: Where): Drawn.Point | undefined => {
    const candidates = entry.canvas.ids.get(anchor.id) ?? []
    const [target] = candidates
    if (target === undefined || target.placement?._tag !== "Box") {
      fail(
        where,
        "MissingAnchor",
        `there is no node with id ${JSON.stringify(anchor.id)} in this frame or texture: give the target that id, or draw the reference only while its target is present`,
      )
      return undefined
    }
    if (candidates.length > 1) {
      const paths = candidates.flatMap(({ placement }) => (placement === undefined ? [] : [placement.where.node]))
      fail(
        where,
        "DuplicateAnchor",
        `id ${JSON.stringify(anchor.id)} matches ${paths.join(", ")}: give each target a distinct id`,
      )
      return undefined
    }
    const shared = sharedParent(entry.parent, target)
    const from = upTo(target, shared)
    const into = upTo(entry.parent, shared)
    if (from === undefined || into === undefined) return undefined
    const back = invert(into)
    const { width, height } = target.placement.box
    const point =
      back === undefined
        ? undefined
        : pointThrough({ x: origin(anchor.point.x, width), y: origin(anchor.point.y, height) }, compose(back, from))
    if (point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y)) return point
    fail(
      where,
      "AnchorTransform",
      `the point on ${JSON.stringify(anchor.id)} can't be mapped into this group: move the reference out of the collapsed group or give the group a finite, nonzero scale`,
    )
    return undefined
  }

  const keepSource = (from: Drawn.Node, to: Drawn.Node) => {
    const source = sources.get(from)
    if (source !== undefined) sources.set(to, source)
    return to
  }
  const rewriteGroup = (node: Drawn.Group): Drawn.Group => {
    const entry = entries.get(node)
    const shift = entry === undefined ? zero : shiftOf(entry)
    if (shift === undefined) return Drawn.Group({ children: [] })
    const { placement } = entry ?? {}
    if (placement?._tag === "Box" && placement.at !== undefined) {
      const source = sources.get(node)
      const { box } = placement
      if (source !== undefined) boxes.set(source, { ...box, x: box.x + shift.x, y: box.y + shift.y })
    }
    const group = Drawn.Group({
      ...node,
      ...(shift === zero
        ? {}
        : { translate: { x: (node.translate?.x ?? 0) + shift.x, y: (node.translate?.y ?? 0) + shift.y } }),
      children: node.children.map(rewrite),
      ...(node.mask === undefined ? {} : { mask: node.mask.map(rewrite) }),
    })
    keepSource(node, group)
    return group
  }
  const rewrite = (node: Drawn.Node): Drawn.Node => {
    const entry = entries.get(node)
    if (entry?.placement?._tag === "Line") {
      const { line, where } = entry.placement
      const from = pointOf(entry, line.from, where)
      const to = pointOf(entry, line.to, where)
      if (from === undefined || to === undefined) return node
      return keepSource(node, {
        _tag: "Path",
        d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
        line: { from, to },
        stroke: line.stroke ?? { color: "#FFFFFF", width: 1 },
        opacity: line.opacity,
      })
    }
    if (node._tag === "Group") return rewriteGroup(node)
    if (node._tag === "Pixels" && node.inputs !== undefined) {
      return keepSource(node, {
        ...node,
        inputs: node.inputs.map((input) => ({ ...input, children: input.children.map(rewrite) })),
      })
    }
    return node
  }
  return rewriteGroup(root)
}
