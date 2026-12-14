// The view instances each node of a decoded frame starts, by the node itself: a film composes its
// frames from the nodes its views drew, and where it copies one (a nest placed, a group rebuilt) it
// carries what the node started along, so what drew a node holds through shots, transitions,
// overlays and nests. A WeakMap keeps it off the scene IR, which knows nothing of views.
import * as Arr from "effect/Array"
import * as Cause from "effect/Cause"
import * as Predicate from "effect/Predicate"
import * as Tiles from "./tiles.ts"
import type { InspectWorld } from "../space/inspection.ts"
import type * as Scene from "../scene.ts"

/**
 * One instance of a view a node starts: the view's name, and, for an instance Effect UI wraps in a
 * range (one whose view returns another view, or several nodes), the range's path, which its other
 * nodes share. An instance without one is the node alone, told apart by where the node is.
 */
export interface Instance {
  readonly view: string
  readonly range?: string
}

// A built CLI inspecting a film imported from a checkout reads the same nodes
// through a second copy of this module. Share only their weakly held provenance.
const starts = Symbol.for("corte/Scene/viewStarts")
const shared: typeof globalThis & { [starts]?: WeakMap<object, ReadonlyArray<Instance>> } = globalThis
const started = (shared[starts] ??= new WeakMap<object, ReadonlyArray<Instance>>())
// Only h.space knows its pixels hold a world. Inspection reads the first sample
// on demand, without guessing from the parameters of a user-defined pixel source.
export const worlds = new WeakMap<object, InspectWorld>()
const owners = new WeakMap<object, string>()

// The names `Video.view` gave the views it made: a range of one of them is an instance of a view,
// where a range of another component is corte's own, such as what provides a film's time.
const views = new Set<string>()

/** Takes `name` as a view's, for a range of it to count as an instance. */
export const register = (name: string): void => {
  views.add(name)
}

/** A view instance's name, from its path: `/Frame/TimeProvider[]/Title[]` is "Title". */
export const viewName = (path: string) => {
  const last = path.split("/").at(-1) ?? ""
  const bracket = last.indexOf("[")
  return bracket === -1 ? last : last.slice(0, bracket)
}

/** The instances of views among the ranges at `paths`, outermost first. */
export const ranges = (paths: ReadonlyArray<string>): ReadonlyArray<Instance> =>
  paths.flatMap((range) => (views.has(viewName(range)) ? [{ view: viewName(range), range }] : []))

/**
 * Remembers, for each node of `decoded`, the instances `startedBy` says the node at its place in
 * `raw` starts: `raw` is the tree it was decoded from, of the same shape.
 */
export const remember = (
  raw: unknown,
  decoded: Scene.Node,
  startedBy: (raw: unknown) => ReadonlyArray<Instance> | undefined,
): void => {
  if (decoded._tag === "Pixels" && Predicate.isObject(raw)) {
    const world = worlds.get(raw)
    if (world !== undefined) worlds.set(decoded, world)
  }
  const instances = startedBy(raw)
  if (instances !== undefined && instances.length > 0) started.set(decoded, instances)
  const each = (rawList: unknown, list: ReadonlyArray<Scene.Node> | undefined) => {
    if (!Array.isArray(rawList) || list === undefined) return
    list.forEach((node, index) => remember(rawList[index], node, startedBy))
  }
  const tiles = Tiles.of(decoded)
  if (tiles.length > 0) {
    const rawTiles = Tiles.originals(raw)
    tiles.forEach((tile, index) => each(rawTiles[index], tile.children))
  }
  if (decoded._tag === "Group") {
    if (Predicate.hasProperty(raw, "children")) each(raw.children, decoded.children)
    if (Predicate.hasProperty(raw, "mask")) each(raw.mask, decoded.mask)
  }
  if (
    (decoded._tag === "Pixels" || decoded._tag === "Instances") &&
    Predicate.hasProperty(raw, "inputs") &&
    Array.isArray(raw.inputs)
  ) {
    const inputs: ReadonlyArray<unknown> = raw.inputs
    decoded.inputs?.forEach((input, index) => {
      const rawInput = inputs[index]
      if (Predicate.hasProperty(rawInput, "children")) each(rawInput.children, input.children)
    })
  }
}

/** Carries what `from` starts over to `to`, a copy of it or what takes its place. */
export const carry = <A extends Scene.Node>(from: Scene.Node, to: A): A => {
  const instances = started.get(from)
  if (instances !== undefined) started.set(to, [...(started.get(to) ?? []), ...instances])
  if (from._tag === "Pixels" && to._tag === "Pixels") {
    const world = worlds.get(from)
    if (world !== undefined) worlds.set(to, world)
  }
  const owner = owners.get(from)
  if (owner !== undefined && !owners.has(to)) owners.set(to, owner)
  return to
}

/** Records a non-view owner name (such as a transition) for layout error attribution without listing it in `of`. */
export const setOwner = (node: Scene.Node, name: string): void => {
  owners.set(node, name)
}

/** The fallback owner name recorded on `node`, if any. */
export const ownerOf = (node: Scene.Node): string | undefined => owners.get(node)

/** The view instances `node` starts, outermost first. */
export const of = (node: Scene.Node): ReadonlyArray<Instance> => started.get(node) ?? []

/** Rebuild texture children without losing either the owning view or the nonempty batch invariant. */
export type DrawingInput = Scene.PixelsInput | Scene.Instances["inputs"][number]
export const withInputs = (node: Scene.Pixels | Scene.Instances, inputs: ReadonlyArray<DrawingInput>) => {
  if (node._tag === "Pixels") {
    if (!inputs.every((input): input is Scene.PixelsInput => "width" in input)) {
      throw new Cause.IllegalArgumentError("A pixel source lost its input dimensions")
    }
    return carry(node, { ...node, inputs })
  }
  if (!Arr.isReadonlyArrayNonEmpty(inputs)) throw new Cause.IllegalArgumentError("An instance batch lost its textures")
  return carry(node, { ...node, inputs })
}
