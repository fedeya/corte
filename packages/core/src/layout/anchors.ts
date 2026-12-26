import * as Steps from "@corte/shapes/Commands"
import { sides } from "./padding.ts"
import * as Sheet from "./sheet.ts"
import * as Framing from "./framing.ts"
import type * as Scene from "../scene.ts"
import { affineOf, compose, identity, invert, moved, pointThrough, type Affine } from "./affine.ts"
import { pictureFit } from "./picture-fit.ts"
import * as Drawn from "./drawn.ts"
import type { Where } from "./diagnostics.ts"
import { resolve as coordinate } from "./sizing.ts"

type AttachmentPoint = Scene.DrawingPoint
const nameOf = (point: AttachmentPoint) =>
  point._tag === "AnchorRef"
    ? point.id
    : point._tag === "PictureOffset" && "id" in point.point
      ? point.point.id
      : "local point"

export interface Measurement {
  readonly local: Drawn.Point
  readonly picture: Drawn.Point
}

/**
 * Where a drawing pinned at a point met it, in pixels of the picture it's drawn in: the point,
 * where its anchor landed and how far apart they are, and how much it turned (degrees) and
 * scaled (times) with the point.
 */
export interface Joint {
  readonly at: Drawn.Point
  readonly anchor: Drawn.Point
  readonly gap: number
  readonly rotation: number
  readonly scale: number
}

export type Placement =
  | {
      readonly _tag: "Box"
      readonly where: Where
      readonly box: Drawn.Box
      readonly id: string | undefined
      readonly at: AttachmentPoint | undefined
      readonly pin: Drawn.Point
      readonly framing?: Scene.Framing | undefined
      /** A point of itself or of a drawing inside it that sits at `at`. */
      readonly anchor?: Scene.AnchorRef | undefined
      readonly inherit?: Scene.Inherit | undefined
    }
  | { readonly _tag: "LinkedPath"; readonly where: Where; readonly path: Scene.LinkedPath }

type Box = Extract<Placement, { readonly _tag: "Box" }>
type Attachment = Box & { readonly at: AttachmentPoint }
const depends = (placement: Placement | undefined): placement is Box =>
  placement?._tag === "Box" && (placement.at !== undefined || placement.framing !== undefined)
const isAttachment = (placement: Placement | undefined): placement is Attachment =>
  placement?._tag === "Box" && placement.at !== undefined

type Problem =
  | "MissingAnchor"
  | "DuplicateAnchor"
  | "AnchorCycle"
  | "AnchorTransform"
  | "MissingPoint"
  | "AnchorOutside"
  | "UnavailableRegion"
  | "InvalidFraming"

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
  readonly size: Scene.Viewport
  readonly ids: Map<string, Array<Entry>>
  readonly outer?: Canvas | undefined
}

interface Entry {
  readonly node: Drawn.Node
  readonly placement: Placement | undefined
  readonly parent: Entry | undefined
  /** The first transform outside this picture, independent of which IDs are visible. */
  readonly boundary: Entry | undefined
  /** Padding of the layout that placed this node. A mask uses the full box. */
  readonly padding?: Scene.Padding | undefined
  readonly canvas: Canvas
  readonly inside: Canvas
}

const zero: Drawn.Point = { x: 0, y: 0 }
const collapsed = Symbol("collapsed group")
const paddingOf = (node: Scene.Node | undefined) => (node?._tag === "Group" ? node.layout?.padding : undefined)
type BoxPoint = Exclude<Scene.AnchorRef["point"], string>
const origin = (value: BoxPoint["x"], size: number) => {
  switch (value) {
    case "start":
      return 0
    case "center":
      return size / 2
    case "end":
      return size
    default:
      return coordinate(value, size)
  }
}

/** Resolve references after sizes and transforms are known, before any painter sees the tree. */
export const resolve = (
  root: Drawn.Group,
  size: Scene.Viewport,
  placements: WeakMap<Drawn.Node, Placement>,
  boxes: WeakMap<Scene.Node, Drawn.Box>,
  sources: WeakMap<Drawn.Node, Drawn.Source>,
  sizes: Pick<ReadonlyMap<string, Scene.Viewport>, "get">,
  fail: (where: Where, problem: Problem, detail: string) => void,
  paint: (path: Scene.LinkedPath, d: string) => Drawn.Node,
  measurements: WeakMap<Scene.Group, ReadonlyMap<string, Measurement>>,
  occurrences: WeakMap<Drawn.Node, ReadonlyMap<string, Measurement>>,
  spansOf: (text: Drawn.Text) => ReadonlyArray<Span> = () => [],
  joints: WeakMap<Drawn.Node, Joint> = new WeakMap(),
): Drawn.Group => {
  const entries = new WeakMap<Drawn.Node, Entry>()
  const attachments: Array<Entry> = []
  const rooms: Array<Entry> = []
  const register = (canvas: Canvas, id: string, entry: Entry) => {
    const found = canvas.ids.get(id)
    if (found === undefined) canvas.ids.set(id, [entry])
    else found.push(entry)
  }
  const index = (
    node: Drawn.Node,
    parent: Entry | undefined,
    outer: Canvas,
    boundary?: Entry,
    padding?: Scene.Padding,
  ): void => {
    const source = sources.get(node)?.node
    const scope = source?._tag === "Group" ? source.anchorScope : undefined
    const inside =
      scope === undefined
        ? outer
        : { ids: new Map<string, Array<Entry>>(), size: outer.size, outer: scope === "inherit" ? outer : undefined }
    const placement = placements.get(node)
    const entry = { node, placement, parent, boundary, padding, canvas: outer, inside }
    entries.set(node, entry)
    if (depends(placement)) attachments.push(entry)
    if (source?._tag === "Group" && source.measures !== undefined) rooms.push(entry)
    if (placement?._tag === "Box" && placement.id !== undefined) {
      if (scope !== "inherit") register(outer, placement.id, entry)
      if (inside !== outer) register(inside, placement.id, entry)
    }
    if (node._tag === "Group") {
      const stop = source?._tag === "Group" && source.pictureBoundary ? entry : boundary
      const inset = paddingOf(source)
      for (const child of node.children) index(child, entry, inside, stop, inset)
      for (const child of node.mask ?? []) index(child, entry, inside, stop)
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
          boundary,
          canvas: outer,
          inside: outer,
        }
        entries.set(group, spanEntry)
        register(outer, span.id, spanEntry)
      }
    }
    if (node._tag === "Group" || node._tag === "Pixels" || node._tag === "Instances") {
      for (const input of node.inputs ?? []) {
        const texture = { ids: new Map<string, Array<Entry>>(), size: input }
        for (const child of input.children) index(child, undefined, texture)
      }
    }
  }
  index(root, undefined, { ids: new Map(), size })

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
    readonly by?: Drawn.Point | undefined
    /** Which way the point faces where it's declared, in radians from that drawing's right. */
    readonly angle: number
    /** How many of that drawing's pixels one of the point's own is: a picture's fit for a point it declares. */
    readonly unit: number
  }
  /** A point to carry along routes, without the way it faces. */
  type Located = Pick<Destination, "point" | "from" | "into" | "by">
  const lookup = (scope: Canvas, id: string): ReadonlyArray<Entry> => {
    for (let canvas: Canvas | undefined = scope; canvas !== undefined; canvas = canvas.outer) {
      const entries = canvas.ids.get(id)
      if (entries !== undefined) return entries
    }
    return []
  }
  type Purpose = "attachment" | "framing" | "room"
  const position = (point: Scene.Position, entry: Entry, purpose: Purpose) => {
    const parent = purpose === "attachment" ? entry.parent : entry
    const source = parent === undefined ? undefined : sources.get(parent.node)
    const { width, height } = source?.box ?? entry.canvas.size
    // Percentages share layout's padded inside. Numeric path coordinates start at the drawing origin.
    const inset = purpose === "attachment" && entry.placement?._tag === "Box"
    if (!inset && typeof point.x === "number" && typeof point.y === "number") return { x: point.x, y: point.y }
    const pad = sides(purpose === "attachment" ? entry.padding : paddingOf(source?.node))
    return {
      x:
        !inset && typeof point.x === "number"
          ? point.x
          : pad.left + coordinate(point.x, Math.max(0, width - pad.left - pad.right)),
      y:
        !inset && typeof point.y === "number"
          ? point.y
          : pad.top + coordinate(point.y, Math.max(0, height - pad.top - pad.bottom)),
    }
  }
  const within = (entry: Entry, ancestor: Entry) => {
    for (let at: Entry | undefined = entry; at !== undefined; at = at.parent) if (at === ancestor) return true
    return false
  }
  const destination = (
    entry: Entry,
    requested: AttachmentPoint,
    where: Where,
    purpose: Purpose = "attachment",
  ): Destination | undefined => {
    const parent = purpose === "attachment" ? entry.parent : entry
    const canvas = purpose === "attachment" ? entry.canvas : entry.inside
    const anchor = requested._tag === "PictureOffset" ? requested.point : requested
    const by = requested._tag === "PictureOffset" ? requested.by : undefined
    if (anchor._tag === undefined) {
      // A point of the receiving group's own is there whatever moves around it, unless it's then
      // moved in the picture, which it reaches through every group above.
      const path = by === undefined ? [] : route(parent, entry.boundary)
      const point = position(anchor, entry, purpose)
      return { point, from: path, into: path, by, angle: 0, unit: 1 }
    }
    const candidates = lookup(canvas, anchor.id)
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
    // A measure draws only once its points are known, so a point of what it draws would decide itself.
    if (purpose === "room" && within(target, entry)) {
      fail(
        where,
        "AnchorCycle",
        `${JSON.stringify(anchor.id)} is drawn inside the Video.measure that reads it: draw it outside, beside the measure`,
      )
      return undefined
    }
    // A displacement in picture pixels must traverse even a camera common to both drawings.
    const shared = by === undefined ? sharedParent(parent, target) : entry.boundary
    if (purpose === "framing" && (shared !== entry || target === entry)) {
      fail(where, "InvalidFraming", `draw ${JSON.stringify(anchor.id)} inside this camera to frame it`)
      return undefined
    }
    const on = pointOn(target, anchor, where)
    return on === undefined ? undefined : { ...on, by, from: route(target, shared), into: route(parent, shared) }
  }
  // A referenced point in its drawing's box, the way it faces there and the size of its pixels.
  const pointOn = (
    target: Entry,
    anchor: Scene.AnchorRef,
    where: Where,
  ): Pick<Destination, "point" | "angle" | "unit"> | undefined => {
    const box = target.placement?._tag === "Box" ? target.placement.box : undefined
    if (box === undefined) return undefined
    if (typeof anchor.point === "string") {
      const named = namedPoint(target, anchor.id, anchor.point, where)
      if (named === undefined) return undefined
      const { fit } = named
      return {
        point: {
          x: fit.x + (named.point.x + (anchor.offset?.x ?? 0)) * fit.scaleX,
          y: fit.y + (named.point.y + (anchor.offset?.y ?? 0)) * fit.scaleY,
        },
        angle: Math.atan2(Math.sin(named.angle) * fit.scaleY, Math.cos(named.angle) * fit.scaleX),
        unit: Math.sqrt(Math.abs(fit.scaleX * fit.scaleY)),
      }
    }
    const region =
      anchor.region === undefined
        ? { ...box, x: 0, y: 0 }
        : Framing.fitted(anchor.region, sources.get(target.node)?.node, box, sizes)
    if (typeof region === "string") {
      fail(where, "UnavailableRegion", `${JSON.stringify(anchor.id)}: ${region}`)
      return undefined
    }
    return {
      point: {
        x: region.x + origin(anchor.point.x, region.width) + (anchor.offset?.x ?? 0),
        y: region.y + origin(anchor.point.y, region.height) + (anchor.offset?.y ?? 0),
      },
      angle: 0,
      unit: 1,
    }
  }
  // A point an image declares, by name, and how its picture is fitted into the drawing's box.
  const namedPoint = (target: Entry, id: string, name: string, where: Where) => {
    const source = sources.get(target.node)?.node
    const box = target.placement?._tag === "Box" ? target.placement.box : undefined
    if (source?._tag !== "Image" || box === undefined) {
      fail(
        where,
        "MissingPoint",
        `${JSON.stringify(id)} is a ${source?._tag.toLowerCase() ?? "drawing"}, and only an image declares points by name: read a point of its box, point({ x, y }), or draw an image with points`,
      )
      return undefined
    }
    const points = source.points ?? {}
    const point = Object.hasOwn(points, name) ? points[name] : undefined
    if (point === undefined) {
      const names = Object.keys(points)
      fail(
        where,
        "MissingPoint",
        names.length === 0
          ? `${JSON.stringify(id)} draws the image ${JSON.stringify(source.asset)}, which declares no points: give its Assets.image a points option with ${JSON.stringify(name)}`
          : `${JSON.stringify(id)} draws the image ${JSON.stringify(source.asset)}, which has no point ${JSON.stringify(name)}: its points are ${names.map((n) => JSON.stringify(n)).join(", ")}`,
      )
      return undefined
    }
    const size = sizes.get(source.asset)
    if (size === undefined || !(size.width > 0 && size.height > 0)) {
      fail(
        where,
        "UnavailableRegion",
        `${JSON.stringify(id)}: its picture has no size yet, so its points can't be placed`,
      )
      return undefined
    }
    return { point, angle: ((point.angle ?? 0) * Math.PI) / 180, fit: pictureFit(size, box, source.fit) }
  }
  const shifts = new WeakMap<Entry, Drawn.Point | undefined>()
  const aimed = new WeakMap<Drawn.Group, Drawn.Group>()
  // A group hung on a point it turns or scales with: its whole map, the hang over what it had.
  const hung = new WeakMap<Drawn.Group, Drawn.Group>()
  const drawnAs = (node: Drawn.Group) => hung.get(node) ?? aimed.get(node) ?? node
  const shiftOf = (entry: Entry) => (shifts.has(entry) ? shifts.get(entry) : zero)
  const mapAlong = (path: ReadonlyArray<Entry>): Affine | undefined => {
    let map = identity
    for (const entry of path) {
      const shift = shiftOf(entry)
      if (shift === undefined) return undefined
      const { node, placement } = entry
      const local =
        node._tag === "Group"
          ? affineOf(drawnAs(node))
          : placement?._tag === "Box"
            ? moved(placement.box.x, placement.box.y)
            : identity
      map = compose(compose(moved(shift.x, shift.y), local), map)
    }
    return map
  }
  // While a frame is probed around a point, a probe that falls off a deformation says nothing.
  let probing = false
  const report: typeof fail = (...args) => {
    if (!probing) fail(...args)
  }
  const cannotMap = (where: Where, id: string) =>
    report(
      where,
      "AnchorTransform",
      `the point on ${JSON.stringify(id)} can't be mapped into this group: check the scale and coordinates of both drawings`,
    )
  const pointAt = (target: Located, where: Where, id: string): Drawn.Point | typeof collapsed | undefined => {
    const sheetOf = (entry: Entry) => (entry.node._tag === "Group" ? entry.node.deformation : undefined)
    if (target.from.some(sheetOf) || target.into.some(sheetOf)) {
      let point = target.point
      for (const entry of target.from) {
        const local = mapAlong([entry])
        if (local === undefined) return undefined
        const sheet = sheetOf(entry)
        point = pointThrough(sheet === undefined ? point : Sheet.follow(sheet, point), local)
      }
      if (target.by !== undefined) point = { x: point.x + target.by.x, y: point.y + target.by.y }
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
            report(
              where,
              "AnchorTransform",
              "The point on " + id + " must fall on exactly one part of the deformed drawing",
            )
            return undefined
          }
          point = rest
        }
      }
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) return point
      cannotMap(where, id)
      return undefined
    }
    const from = mapAlong(target.from)
    const into = mapAlong(target.into)
    if (from === undefined || into === undefined) return undefined
    const back = invert(into)
    // A group flattened by its transform has no drawable interior for this endpoint.
    if (back === undefined && into.a * into.d === into.b * into.c) return collapsed
    const shifted = target.by === undefined ? from : compose(moved(target.by.x, target.by.y), from)
    const point = back === undefined ? undefined : pointThrough(target.point, compose(back, shifted))
    if (point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y)) return point
    cannotMap(where, id)
    return undefined
  }

  // A camera reads its targets in stage coordinates. An attachment outside it in turn reads
  // that camera's move. Resolve the dependencies of both in the same graph,
  // keeping the active route so cycles get a layout error and long chains don't use the call stack.
  interface Step {
    readonly entry: Entry
    readonly placement: Box
    readonly targets: ReadonlyMap<AttachmentPoint, Destination>
    readonly dependencies: Iterator<Entry>
  }
  // A drawing pinned by a point of itself or of a drawing inside it: where that point is drawn, in
  // its group's axes with all the drawing does to it, and in the drawing's own axes, before it.
  interface Own {
    readonly drawn: Destination
    readonly local: Destination
  }
  const owns = new Map<Entry, Own>()
  const ownAnchor = (entry: Entry, anchor: Scene.AnchorRef, where: Where): Own | undefined => {
    const candidates = lookup(entry.inside, anchor.id).filter((candidate) => within(candidate, entry))
    const [target] = candidates
    if (target === undefined || target.placement?._tag !== "Box") {
      fail(
        where,
        lookup(entry.inside, anchor.id).length > 0 ? "AnchorOutside" : "MissingAnchor",
        `its anchor reads ${JSON.stringify(anchor.id)}, which is not this drawing or inside it: an anchor is a point of the drawing it pins, so give that drawing or a part of it the id`,
      )
      return undefined
    }
    if (candidates.length > 1) {
      fail(where, "DuplicateAnchor", `id ${JSON.stringify(anchor.id)} matches more than one drawing inside it`)
      return undefined
    }
    const on = pointOn(target, anchor, where)
    if (on === undefined) return undefined
    return {
      drawn: { ...on, from: route(target, entry.parent), into: [] },
      local: { ...on, from: route(target, entry), into: [] },
    }
  }
  /** Where a point is in the receiving group, which way it faces there, and how big its pixels are. */
  const frameAt = (target: Destination, where: Where, id: string) => {
    const step = 1e-3
    const along = { x: Math.cos(target.angle), y: Math.sin(target.angle) }
    const at = (x: number, y: number) => {
      const point = pointAt(
        { ...target, point: { x: target.point.x + x * step, y: target.point.y + y * step } },
        where,
        id,
      )
      return point === collapsed ? undefined : point
    }
    const origin = at(0, 0)
    if (origin === undefined) return undefined
    // A step each way along an axis, back where forward leaves a deformation's edge.
    const toward = (x: number, y: number) => {
      probing = true
      try {
        const ahead = at(x, y)
        if (ahead !== undefined) return { x: ahead.x - origin.x, y: ahead.y - origin.y }
        const behind = at(-x, -y)
        return behind === undefined ? undefined : { x: origin.x - behind.x, y: origin.y - behind.y }
      } finally {
        probing = false
      }
    }
    const u = toward(along.x, along.y)
    const v = toward(-along.y, along.x)
    if (u === undefined || v === undefined) {
      cannotMap(where, id)
      return undefined
    }
    const cross = u.x * v.y - u.y * v.x
    return {
      point: origin,
      angle: Math.atan2(u.y, u.x),
      scale: (Math.sqrt(Math.abs(cross)) / step) * target.unit,
      mirrored: cross < 0,
    }
  }
  const turned = (angle: number): Affine => ({
    a: Math.cos(angle),
    b: Math.sin(angle),
    c: -Math.sin(angle),
    d: Math.cos(angle),
    e: 0,
    f: 0,
  })
  // The shortest way round from one direction to another, in radians.
  const towards = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
  const hangs = new Map<Entry, { readonly rotation: number; readonly scale: number }>()
  const aims = new Map<Entry, Destination>()
  // Pins it by its anchor as drawn, turned and scaled about it by the share it inherits of the
  // point's own turn and scale.
  const hang = (entry: Entry, placement: Box, target: Destination | undefined, own: Own | undefined) => {
    const { at, where, pin, inherit } = placement
    if (target === undefined || at === undefined) return
    const name = nameOf(at)
    const node = entry.node
    // Only what it inherits asks which way the point faces and how big its pixels are.
    const inherits = (inherit?.rotation ?? 0) !== 0 || (inherit?.scale ?? 0) !== 0
    const pinned = inherits ? undefined : pointAt(target, where, name)
    const frame = inherits
      ? frameAt(target, where, name)
      : pinned === undefined || pinned === collapsed
        ? undefined
        : { point: pinned, angle: 0, scale: 1, mirrored: false }
    // Its anchor in its own axes: the point of a drawing in it, as its own deformation draws it and
    // facing the way it's drawn; or its box's.
    const within = own === undefined ? pin : pointAt(own.local, where, name)
    const toward = own === undefined || !inherits ? { angle: 0 } : frameAt(own.local, where, name)
    // Layout wraps every drawing placed after it in a group of its own.
    if (
      frame === undefined ||
      within === undefined ||
      within === collapsed ||
      toward === undefined ||
      node._tag !== "Group"
    ) {
      cannotMap(where, name)
      shifts.set(entry, undefined)
      return
    }
    const sheet = own === undefined ? undefined : node.deformation
    const bend = (at: Drawn.Point) => (sheet === undefined ? at : Sheet.follow(sheet, at))
    const inside = bend(within)
    const ahead = bend({ x: within.x + Math.cos(toward.angle) * 1e-3, y: within.y + Math.sin(toward.angle) * 1e-3 })
    const facing = { angle: Math.atan2(ahead.y - inside.y, ahead.x - inside.x) }
    // It turns and scales about that point, unless its origin says another, and its translate
    // moves it on from where it's pinned: both stay its own, over the pin.
    const source = sources.get(node)?.node
    const drawn = drawnAs(node)
    const pivoted =
      own !== undefined &&
      drawn.transform !== undefined &&
      !("matrix" in drawn.transform) &&
      source?.transform !== undefined &&
      !("matrix" in source.transform) &&
      source.transform.origin === undefined
        ? Drawn.Group({ ...drawn, transform: { ...drawn.transform, origin: inside } })
        : drawn
    if (pivoted !== drawn) hung.set(node, pivoted)
    // Where layout put its anchor, before its own transform and translate, which act from there.
    const anchor = {
      x: inside.x + (pivoted.translate?.x ?? 0) - (source?.translate?.x ?? 0),
      y: inside.y + (pivoted.translate?.y ?? 0) - (source?.translate?.y ?? 0),
    }
    const rotation = (inherit?.rotation ?? 0) * towards(facing.angle, frame.angle)
    const weight = inherit?.scale ?? 0
    const across = 1 + weight * (frame.scale - 1)
    const down = 1 + weight * ((frame.mirrored ? -1 : 1) * frame.scale - 1)
    hangs.set(entry, { rotation: (rotation * 180) / Math.PI, scale: across })
    if (rotation === 0 && across === 1 && down === 1) {
      shifts.set(entry, { x: frame.point.x - anchor.x, y: frame.point.y - anchor.y })
      return
    }
    const scaled = [
      turned(frame.angle),
      { a: across, b: 0, c: 0, d: down, e: 0, f: 0 },
      turned(-frame.angle),
      turned(rotation),
    ]
    const turn = scaled.reduce((outer, inner) => compose(outer, inner), identity)
    // Its own translate moves it on from the point in the group's axes, outside what it inherits.
    const nudge = { x: source?.translate?.x ?? 0, y: source?.translate?.y ?? 0 }
    const unmoved = Drawn.Group({
      ...pivoted,
      translate: { x: (pivoted.translate?.x ?? 0) - nudge.x, y: (pivoted.translate?.y ?? 0) - nudge.y },
    })
    const map = compose(
      compose(moved(frame.point.x + nudge.x, frame.point.y + nudge.y), compose(turn, moved(-anchor.x, -anchor.y))),
      affineOf(unmoved),
    )
    hung.set(
      node,
      Drawn.Group({
        ...pivoted,
        translate: undefined,
        transform: { matrix: [map.a, map.b, map.c, map.d, map.e, map.f] },
      }),
    )
    shifts.set(entry, zero)
  }
  const steps: Array<Step> = []
  const active = new Set<Entry>()
  const visit = (entry: Entry) => {
    const { placement } = entry
    if (!depends(placement) || shifts.has(entry)) return
    if (active.has(entry)) {
      fail(
        placement.where,
        "AnchorCycle",
        placement.at === undefined
          ? "this camera depends on its own movement: frame a drawing positioned independently inside it"
          : `its placement depends on itself through ${JSON.stringify(nameOf(placement.at))}: attach to a different node`,
      )
      shifts.set(entry, undefined)
      return
    }
    const targets = new Map<AttachmentPoint, Destination>()
    const dependencies = new Set<Entry>()
    const { at, framing } = placement
    const corners = (target: Scene.FrameTarget) => (target.fit ?? target).corners ?? []
    const refs =
      framing === undefined
        ? []
        : framing._tag === "Hold"
          ? corners(framing.target)
          : [...corners(framing.from), ...corners(framing.to)]
    for (const anchor of at === undefined ? refs : [at, ...refs]) {
      const target = destination(entry, anchor, placement.where, anchor === at ? "attachment" : "framing")
      if (target === undefined) {
        shifts.set(entry, undefined)
        return
      }
      targets.set(anchor, target)
      for (const item of target.from) dependencies.add(item)
      for (const item of target.into) dependencies.add(item)
    }
    if (placement.anchor !== undefined) {
      const own = ownAnchor(entry, placement.anchor, placement.where)
      if (own === undefined) {
        shifts.set(entry, undefined)
        return
      }
      owns.set(entry, own)
      // What's inside it may hang on something else first; itself, it's being placed.
      for (const item of own.local.from) dependencies.add(item)
    }
    active.add(entry)
    steps.push({ entry, placement, targets, dependencies: dependencies.values() })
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
        placement: { at, where, box, pin, framing },
        targets,
      } = step
      const read = (anchor: AttachmentPoint) => {
        const target = targets.get(anchor)
        return target === undefined ? undefined : pointAt(target, where, nameOf(anchor))
      }
      if (!shifts.has(entry) && framing !== undefined && entry.node._tag === "Group") {
        const camera = Framing.resolve(framing, box, (anchor) => {
          const point = read(anchor)
          if (point !== collapsed) return point
          cannotMap(where, anchor.id)
          return undefined
        })
        if (typeof camera === "string") fail(where, "InvalidFraming", camera)
        if (camera === undefined || typeof camera === "string") shifts.set(entry, undefined)
        else aimed.set(entry.node, Framing.aim(entry.node, camera))
      }
      const own = owns.get(entry)
      const { inherit } = step.placement
      const aim = at === undefined ? undefined : targets.get(at)
      if (aim !== undefined) aims.set(entry, aim)
      if (!shifts.has(entry) && at !== undefined && (own !== undefined || inherit !== undefined)) {
        hang(entry, step.placement, targets.get(at), own)
      }
      if (!shifts.has(entry) && at !== undefined) {
        const point = read(at)
        if (point === collapsed && at._tag === "PictureOffset") cannotMap(where, nameOf(at))
        const shift =
          point === collapsed
            ? zero
            : point === undefined
              ? undefined
              : { x: point.x - box.x - pin.x, y: point.y - box.y - pin.y }
        if (shift === undefined || (Number.isFinite(shift.x) && Number.isFinite(shift.y))) shifts.set(entry, shift)
        else {
          cannotMap(where, nameOf(at))
          shifts.set(entry, undefined)
        }
      }
      if (!shifts.has(entry)) shifts.set(entry, zero)
      active.delete(entry)
      steps.pop()
    }
  }
  const pointOf = (
    entry: Entry,
    anchor: AttachmentPoint,
    where: Where,
    purpose: "room" | "attachment" = "attachment",
  ) => {
    const target = destination(entry, anchor, where, purpose)
    if (target === undefined) return undefined
    const point = pointAt(target, where, nameOf(anchor))
    if (point !== collapsed) return point
    if (purpose === "room" || anchor._tag === "PictureOffset") cannotMap(where, nameOf(anchor))
    return undefined
  }

  const found = new Map<Entry, ReadonlyMap<string, Measurement>>()
  // Read all points from the same solved graph. A room receives coordinates in its own box,
  // including its placement in a row or grid. Its contents have not necessarily been drawn yet.
  for (const entry of rooms) {
    const source = sources.get(entry.node)?.node
    if (source?._tag !== "Group" || source.measures === undefined || entry.placement === undefined) continue
    const points = new Map<string, Measurement>()
    const from = route(entry, entry.boundary)
    for (const [key, request] of Object.entries(source.measures)) {
      const owner = entry.placement.where
      const where = { ...owner, at: `${owner.at} › measure ${JSON.stringify(source.key ?? "")} › points.${key}` }
      const local =
        request._tag === undefined ? position(request, entry, "room") : pointOf(entry, request, where, "room")
      if (local === undefined) continue
      const frame = pointAt({ point: local, from, into: [] }, where, key)
      if (frame !== undefined && frame !== collapsed) points.set(key, { local, picture: frame })
    }
    measurements.set(source, points)
    found.set(entry, points)
  }

  // Each drawing pinned at a point, as it came out: the point and where its anchor landed, read
  // from the solved graph in the picture's pixels, so a gap shows what the drawing did after.
  const jointOf = new Map<Entry, Joint>()
  for (const [entry, aim] of aims) {
    const placement = entry.placement
    if (!isAttachment(placement) || shifts.get(entry) === undefined) continue
    const { where, pin } = placement
    const name = nameOf(placement.at)
    const own = owns.get(entry)
    const point = pointAt(aim, where, name)
    const local = mapAlong([entry])
    const landed =
      own === undefined ? (local === undefined ? undefined : pointThrough(pin, local)) : pointAt(own.drawn, where, name)
    if (point === undefined || point === collapsed || landed === undefined || landed === collapsed) continue
    const up = route(entry.parent, entry.boundary)
    const inPicture = (at: Drawn.Point) => pointAt({ point: at, from: up, into: [] }, where, name)
    const at = inPicture(point)
    const anchor = inPicture(landed)
    if (at === undefined || at === collapsed || anchor === undefined || anchor === collapsed) continue
    const hang = hangs.get(entry)
    jointOf.set(entry, {
      at,
      anchor,
      gap: Math.hypot(anchor.x - at.x, anchor.y - at.y),
      rotation: hang?.rotation ?? 0,
      scale: hang?.scale ?? 1,
    })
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
      ...drawnAs(node),
      ...(shift === zero
        ? {}
        : { translate: { x: (node.translate?.x ?? 0) + shift.x, y: (node.translate?.y ?? 0) + shift.y } }),
      children: node.children.map(rewrite),
      ...(node.inputs === undefined
        ? {}
        : { inputs: node.inputs.map((input) => ({ ...input, children: input.children.map(rewrite) })) }),
      ...(node.mask === undefined ? {} : { mask: node.mask.map(rewrite) }),
    })
    keepSource(node, group, box === undefined ? undefined : { ...box, x: box.x + shift.x, y: box.y + shift.y })
    const points = entry === undefined ? undefined : found.get(entry)
    if (points !== undefined) occurrences.set(group, points)
    const joint = entry === undefined ? undefined : jointOf.get(entry)
    if (joint !== undefined) {
      joints.set(group, joint)
      // A group that's its leaf's effects is that leaf where it's inspected.
      const [leaf] = group.same === true ? group.children : []
      if (leaf !== undefined) joints.set(leaf, joint)
    }
    return group
  }
  const rewrite = (node: Drawn.Node): Drawn.Node => {
    const entry = entries.get(node)
    if (entry?.placement?._tag === "LinkedPath") {
      const { path, where } = entry.placement
      const d = Steps.write(path.commands, (ref) =>
        ref._tag === undefined ? position(ref, entry, "attachment") : pointOf(entry, ref, where),
      )
      return d === undefined ? node : keepSource(node, paint(path, d))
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
