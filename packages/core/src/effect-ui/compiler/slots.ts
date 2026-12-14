import * as Predicate from "effect/Predicate"
import type * as Scene from "../../scene.ts"
import * as DrawnBy from "../../scene/drawn-by.ts"
import * as Tiles from "../../scene/tiles.ts"

// Placeholder raw groups for pre-rendered picture slots, replaced after decoding.
export type PlacedSlots = Map<object, string>

const substituteTiles = <N extends Scene.Node>(
  raw: unknown,
  decoded: N,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): N => {
  const tiles = Tiles.of(decoded)
  if (tiles.length === 0) return decoded
  const originals = Tiles.originals(raw)
  const content = tiles.map((tile, i) =>
    tile.children.map((child, j) => substituteNode(originals[i]?.[j], child, placed, slots)),
  )
  return DrawnBy.carry(decoded, Tiles.replace(decoded, content))
}

const substituteInput = (raw: unknown, placed: PlacedSlots, slots: Readonly<Record<string, Scene.Group>>) => {
  const originals: ReadonlyArray<unknown> =
    Predicate.hasProperty(raw, "inputs") && Array.isArray(raw.inputs) ? raw.inputs : []
  return <I extends DrawnBy.DrawingInput>(input: I, index: number): I => {
    const original = originals[index]
    if (!Predicate.hasProperty(original, "children") || !Array.isArray(original.children)) return input
    const children: ReadonlyArray<unknown> = original.children
    return { ...input, children: input.children.map((child, j) => substituteNode(children[j], child, placed, slots)) }
  }
}

export const substituteGroup = (
  raw: unknown,
  decoded: Scene.Group,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): Scene.Group => {
  const slot = Predicate.isObject(raw) ? placed.get(raw) : undefined
  if (slot !== undefined) {
    const replacement = slots[slot]
    if (replacement !== undefined) return DrawnBy.carry(decoded, replacement)
  }
  const rawChildren = Predicate.hasProperty(raw, "children") && Array.isArray(raw.children) ? raw.children : undefined
  const inputs = decoded.inputs?.map(substituteInput(raw, placed, slots))
  const rawMask = Predicate.hasProperty(raw, "mask") && Array.isArray(raw.mask) ? raw.mask : undefined
  const children =
    rawChildren === undefined
      ? decoded.children
      : decoded.children.map((child, index) => substituteNode(rawChildren[index], child, placed, slots))
  const mask =
    decoded.mask === undefined || rawMask === undefined
      ? decoded.mask
      : decoded.mask.map((child, index) => substituteNode(rawMask[index], child, placed, slots))
  return DrawnBy.carry(decoded, {
    ...substituteTiles(raw, decoded, placed, slots),
    children,
    ...(inputs === undefined ? {} : { inputs }),
    ...(mask === undefined ? {} : { mask }),
  })
}

const substituteNode = (
  raw: unknown,
  decoded: Scene.Node,
  placed: PlacedSlots,
  slots: Readonly<Record<string, Scene.Group>>,
): Scene.Node => {
  if (decoded._tag === "Group") return substituteGroup(raw, decoded, placed, slots)
  if ((decoded._tag === "Pixels" || decoded._tag === "Instances") && decoded.inputs !== undefined) {
    return DrawnBy.withInputs(decoded, decoded.inputs.map(substituteInput(raw, placed, slots)))
  }
  return substituteTiles(raw, decoded, placed, slots)
}
