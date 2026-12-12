import * as Sheet from "./sheet.ts"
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
  | { readonly _tag: "LinkedPath"; readonly where: Where; readonly path: Scene.LinkedPath }

type Attachment = Extract<Placement, { readonly _tag: "Box" }> & { readonly at: Scene.AnchorRef }
const isAttachment = (placement: Placement | undefined): placement is Attachment =>
  placement?._tag === "Box" && placement.at !== undefined

type Problem = "MissingAnchor" | "DuplicateAnchor" | "AnchorCycle" | "AnchorTransform"

/**
 * A label's span with an id: its box on its line, in the label's parent's coordinates, and how it
 * moves about that box once it's laid out.
 */
export interface Span {
  readonly id: string
  readonly box: Drawn.Box
  readonly matrix: (box: Drawn.Box) => Affine
}

interface Canvas {
  readonly ids: Map<string, Array<Entry>>
  readonly outer?: Canvas | undefined
}

interface Entry {
  readonly node: Drawn.Node
  readonly placement: Placement | undefined
  readonly parent: Entry | undefined
  readonly canvas: Canvas
}

const zero: Drawn.Point = { x: 0, y: 0 }
const collapsed = Symbol("collapsed group")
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
  sources: WeakMap<Drawn.Node, Drawn.Source>,
  fail: (where: Where, problem: Problem, detail: string) => void,
  paint: (path: Scene.LinkedPath, d: string) => Drawn.Node,
  spansOf: (text: Drawn.Text) => ReadonlyArray<Span> = () => [],
): Drawn.Group => {
  const entries = new WeakMap<Drawn.Node, Entry>()
  const attachments: Array<Entry> = []
  const register = (canvas: Canvas, id: string, entry: Entry) => {
    const found = canvas.ids.get(id)
    if (found === undefined) canvas.ids.set(id, [entry])
    else found.push(entry)
  }
  const index = (node: Drawn.Node, parent: Entry | undefined, outer: Canvas): void => {
    const source = sources.get(node)?.node
    const scope = source?._tag === "Group" ? source.anchorScope : undefined
    const inside =
      scope === undefined
        ? outer
        : { ids: new Map<string, Array<Entry>>(), outer: scope === "inherit" ? outer : undefined }
    const placement = placements.get(node)
    const entry = { node, placement, parent, canvas: outer }
    entries.set(node, entry)
    if (isAttachment(placement)) attachments.push(entry)
    if (placement?._tag === "Box" && placement.id !== undefined) {
      if (scope !== "inherit") register(outer, placement.id, entry)
      if (inside !== outer) register(inside, placement.id, entry)
    }
    if (node._tag === "Group") {
      for (const child of node.children) index(child, entry, inside)
      for (const child of node.mask ?? []) index(child, entry, inside)
    }
    // A label's spans with ids are boxes inside it: each a group of its own that maps its box, where
    // its line put it and as it moves, into the label's, so a reference to it follows the span.
    if (node._tag === "Text") {
      const offset = placement?._tag === "Box" ? { x: placement.box.x, y: placement.box.y } : zero
      const where = placement?.where ?? { at: "", node: "label" }
      for (const span of spansOf(node)) {
        const box = { ...span.box, x: span.box.x - offset.x, y: span.box.y - offset.y }
        const moves = compose(span.matrix(box), moved(box.x, box.y))
        const group = Drawn.Group({
          transform: { matrix: [moves.a, moves.b, moves.c, moves.d, moves.e, moves.f] },
          children: [],
        })
        const spanEntry: Entry = {
          node: group,
          placement: {
            _tag: "Box",
            where: { ...where, node: `${where.node} › span "${span.id}"` },
            box: { x: 0, y: 0, width: box.width, height: box.height },
            id: span.id,
            at: undefined,
            pin: zero,
          },
          parent: entry,
          canvas: outer,
        }
        entries.set(group, spanEntry)
        register(outer, span.id, spanEntry)
      }
    }
    if (node._tag === "Pixels" || node._tag === "Instances") {
      for (const input of node.inputs ?? []) {
        const texture = { ids: new Map<string, Array<Entry>>() }
        for (const child of input.children) index(child, undefined, texture)
      }
    }
  }
  index(root, undefined, { ids: new Map() })

  // Stop at the shared group. Its transform applies to both drawings, even when it flattens
  // them, and never needs to be inverted.
  const sharedParent = (parent: Entry | undefined, target: Entry): Entry | undefined => {
    const above = new Set<Entry>()
    for (let up = parent; up !== undefined; up = up.parent) above.add(up)
    for (let up: Entry | undefined = target; up !== undefined; up = up.parent) if (above.has(up)) return up
    return undefined
  }
  const route = (from: Entry | undefined, end: Entry | undefined): ReadonlyArray<Entry> => {
    const path: Array<Entry> = []
    for (let up = from; up !== undefined && up !== end; up = up.parent) path.push(up)
    return path
  }

  interface Destination {
    readonly point: Drawn.Point
    readonly from: ReadonlyArray<Entry>
    readonly into: ReadonlyArray<Entry>
  }
  const lookup = (scope: Canvas, id: string): ReadonlyArray<Entry> => {
    for (let canvas: Canvas | undefined = scope; canvas !== undefined; canvas = canvas.outer) {
      const entries = canvas.ids.get(id)
      if (entries !== undefined) return entries
    }
    return []
  }
  const destination = (entry: Entry, anchor: Scene.AnchorRef, where: Where): Destination | undefined => {
    const candidates = lookup(entry.canvas, anchor.id)
    const [target] = candidates
    if (target === undefined || target.placement?._tag !== "Box") {
      fail(
        where,
        "MissingAnchor",
        `there is no node with id ${JSON.stringify(anchor.id)} here: give the target that id, or draw the reference only while its target is present`,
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
    const { width, height } = target.placement.box
    return {
      point: {
        x: origin(anchor.point.x, width) + (anchor.offset?.x ?? 0),
        y: origin(anchor.point.y, height) + (anchor.offset?.y ?? 0),
      },
      from: route(target, shared),
      into: route(entry.parent, shared),
    }
  }
  const shifts = new WeakMap<Entry, Drawn.Point | undefined>()
  const shiftOf = (entry: Entry) => (isAttachment(entry.placement) ? shifts.get(entry) : zero)
  const mapAlong = (path: ReadonlyArray<Entry>): Affine | undefined => {
    let map = identity
    for (const entry of path) {
      const shift = shiftOf(entry)
      if (shift === undefined) return undefined
      const { node, placement } = entry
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
  const cannotMap = (where: Where, id: string) =>
    fail(
      where,
      "AnchorTransform",
      `the point on ${JSON.stringify(id)} can't be mapped into this group: check the scale and coordinates of both drawings`,
    )
  const pointAt = (target: Destination, where: Where, id: string): Drawn.Point | typeof collapsed | undefined => {
    const sheetOf = (entry: Entry) => (entry.node._tag === "Group" ? entry.node.deformation : undefined)
    if (target.from.some(sheetOf) || target.into.some(sheetOf)) {
      let point = target.point
      for (const entry of target.from) {
        const local = mapAlong([entry])
        if (local === undefined) return undefined
        const sheet = sheetOf(entry)
        point = pointThrough(sheet === undefined ? point : Sheet.follow(sheet, point), local)
      }
      for (const entry of [...target.into].reverse()) {
        const local = mapAlong([entry])
        if (local === undefined) return undefined
        const back = invert(local)
        if (back === undefined) return collapsed
        point = pointThrough(point, back)
        const sheet = sheetOf(entry)
        if (sheet !== undefined) {
          const rest = Sheet.unwarp(sheet, point)
          if (rest === undefined) {
            fail(
              where,
              "AnchorTransform",
              "The point on " + id + " must fall on exactly one part of the deformed drawing",
            )
            return undefined
          }
          point = rest
        }
      }
      return point
    }
    const from = mapAlong(target.from)
    const into = mapAlong(target.into)
    if (from === undefined || into === undefined) return undefined
    const back = invert(into)
    // A group flattened by its transform has no drawable interior for this endpoint.
    if (back === undefined && into.a * into.d === into.b * into.c) return collapsed
    const point = back === undefined ? undefined : pointThrough(target.point, compose(back, from))
    if (point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y)) return point
    cannotMap(where, id)
    return undefined
  }

  // An attachment reads the moves of the attached drawings on both routes. Resolve those first,
  // keeping the active route so cycles get a layout error and long chains don't use the call stack.
  interface Step {
    readonly entry: Entry
    readonly placement: Attachment
    readonly target: Destination
    readonly dependencies: Iterator<Entry>
  }
  const steps: Array<Step> = []
  const active = new Set<Entry>()
  const visit = (entry: Entry) => {
    const { placement } = entry
    if (!isAttachment(placement) || shifts.has(entry)) return
    if (active.has(entry)) {
      fail(
        placement.where,
        "AnchorCycle",
        `its placement depends on itself through ${JSON.stringify(placement.at.id)}: attach to a different node`,
      )
      shifts.set(entry, undefined)
      return
    }
    const target = destination(entry, placement.at, placement.where)
    if (target === undefined) {
      shifts.set(entry, undefined)
      return
    }
    active.add(entry)
    steps.push({ entry, placement, target, dependencies: [...target.from, ...target.into].values() })
  }
  for (const attachment of attachments) {
    visit(attachment)
    for (let step = steps.at(-1); step !== undefined; step = steps.at(-1)) {
      const next = step.dependencies.next()
      if (!next.done) {
        visit(next.value)
        continue
      }
      const {
        entry,
        placement: { at, where, box, pin },
      } = step
      if (!shifts.has(entry)) {
        const point = pointAt(step.target, where, at.id)
        const shift =
          point === collapsed
            ? zero
            : point === undefined
              ? undefined
              : { x: point.x - box.x - pin.x, y: point.y - box.y - pin.y }
        if (shift === undefined || (Number.isFinite(shift.x) && Number.isFinite(shift.y))) shifts.set(entry, shift)
        else {
          cannotMap(where, at.id)
          shifts.set(entry, undefined)
        }
      }
      active.delete(entry)
      steps.pop()
    }
  }
  const pointOf = (entry: Entry, anchor: Scene.AnchorRef, where: Where) => {
    const target = destination(entry, anchor, where)
    return target === undefined ? undefined : pointAt(target, where, anchor.id)
  }

  const keepSource = (from: Drawn.Node, to: Drawn.Node, box?: Drawn.Box) => {
    const source = sources.get(from)
    if (source !== undefined) {
      const placed = box === undefined ? source : { node: source.node, box }
      sources.set(to, placed)
      if (box !== undefined) boxes.set(source.node, box)
      const child = to._tag === "Group" && to.same === true ? to.children[0] : undefined
      if (child !== undefined) sources.set(child, placed)
    }
    return to
  }
  const rewriteGroup = (node: Drawn.Group): Drawn.Group => {
    const entry = entries.get(node)
    const shift = entry === undefined ? zero : shiftOf(entry)
    if (shift === undefined) return Drawn.Group({ children: [] })
    const { placement } = entry ?? {}
    const box = isAttachment(placement) ? placement.box : undefined
    const group = Drawn.Group({
      ...node,
      ...(shift === zero
        ? {}
        : { translate: { x: (node.translate?.x ?? 0) + shift.x, y: (node.translate?.y ?? 0) + shift.y } }),
      children: node.children.map(rewrite),
      ...(node.mask === undefined ? {} : { mask: node.mask.map(rewrite) }),
    })
    keepSource(node, group, box === undefined ? undefined : { ...box, x: box.x + shift.x, y: box.y + shift.y })
    return group
  }
  const rewrite = (node: Drawn.Node): Drawn.Node => {
    const entry = entries.get(node)
    if (entry?.placement?._tag === "LinkedPath") {
      const { path, where } = entry.placement
      const commands = path.commands.map(([command, ...args]) => {
        const parts = args.map((value) => {
          if (typeof value === "number") return String(value)
          const point = "x" in value ? value : pointOf(entry, value, where)
          return point === undefined || point === collapsed ? undefined : `${point.x} ${point.y}`
        })
        return parts.some((part) => part === undefined) ? undefined : [command, ...parts].join(" ")
      })
      return commands.some((command) => command === undefined)
        ? node
        : keepSource(node, paint(path, commands.join(" ")))
    }
    if (node._tag === "Group") return rewriteGroup(node)
    if ((node._tag === "Pixels" || node._tag === "Instances") && node.inputs !== undefined) {
      return keepSource(node, {
        ...node,
        inputs: node.inputs.map((input) => ({ ...input, children: input.children.map(rewrite) })),
      })
    }
    return node
  }
  return rewriteGroup(root)
}
