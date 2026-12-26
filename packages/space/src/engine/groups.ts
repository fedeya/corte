import * as Schema from "effect/Schema"
import * as M from "./math.ts"
import { fromLinear } from "@corte/runtime/Color"
import type { Vec } from "@corte/runtime/Vector"
import type { Copies, Instance, Placement } from "../world.ts"

/** A copy's color multiplier in linear light and its share of the surface or lamp. */
export interface Modulation {
  /** Row of the nearest batch, before visibility, variant selection or camera sorting. */
  readonly row: number
  readonly roll: number
  readonly travel?: Vec
  readonly tint: Vec
  readonly opacity: number
}
export const unchanged: Modulation = { row: 0, roll: 0, tint: [1, 1, 1], opacity: 1 }

export const tinted = (color: Vec, tint: Vec): Vec => [color[0] * tint[0], color[1] * tint[1], color[2] * tint[2]]

/** No two rows of a batch have one key. Those without a key are known by their index. */
export const distinctKeys = Schema.makeFilter((rows: ReadonlyArray<{ readonly key?: string | undefined }>) => {
  const seen = new Map<string, number>()
  for (let i = 0; i < rows.length; i++) {
    const key = rows[i]?.key
    if (key === undefined) continue
    const first = seen.get(key)
    if (first !== undefined) {
      return `Rows ${first} and ${i} of one h.instances have the same key ${JSON.stringify(key)}. Give each row a key no other row of that batch has, whichever variant it shows, or leave key out to know the copy by its row's index`
    }
    seen.set(key, i)
  }
  return true
})

// Space.Instance normalizes CSS to #RRGGBB or #RRGGBBAA.
export const coverage = (copy: typeof Instance.Type) =>
  (copy.opacity ?? 1) * (copy.tint?.length === 9 ? Number.parseInt(copy.tint.slice(7), 16) / 255 : 1)

type GroupPlacement = Placement & {
  readonly placements?: ReadonlyArray<typeof Instance.Type> | undefined
  readonly copies?: Copies | undefined
}

export const visibleCopies = (group: GroupPlacement) =>
  group.copies?.count ?? group.placements?.reduce((total, row) => total + (coverage(row) > 0 ? 1 : 0), 0) ?? 1

/** Multiplicity of each template that needs preparing, before drawing any of its copies. */
export const visibleVariants = (rows: ReadonlyArray<Instance<string>>) => {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (coverage(row) > 0) counts.set(row.variant, (counts.get(row.variant) ?? 0) + 1)
  }
  return counts
}

const modulate = (parent: Modulation, copy: typeof Instance.Type, row: number, base: M.Affine): Modulation => {
  // Travel is in the batch frame, independent of the size of the picture.
  const travel = copy.spriteTravel ? M.direction(base, copy.spriteTravel) : parent.travel
  return {
    row,
    ...(travel && { travel }),
    roll: parent.roll + (copy.spriteRoll ?? 0),
    tint: copy.tint === undefined ? parent.tint : tinted(parent.tint, M.linear(copy.tint)),
    opacity: parent.opacity * coverage(copy),
  }
}

/** Resolve a lamp back to the RGB representation in the frame's world. */
export const lampColor = (color: string, tint: Vec) =>
  tint === unchanged.tint
    ? color
    : "#" +
      tinted(M.linear(color), tint)
        .map((channel) =>
          Math.round(255 * fromLinear(channel))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")

/** The same order for a whole subtree, including its local lights: parent, group, copy, child. */
export const visitGroup = (
  group: GroupPlacement,
  parent: M.Affine,
  paint: Modulation,
  visit: (matrix: M.Affine, paint: Modulation, variant?: string) => void,
) => {
  const base = M.placeIn(parent, group)
  // Only the GPU knows where copies placed from columns are: whoever visits them handles them first.
  if (group.copies !== undefined) throw new RangeError("Copies placed on the GPU have no placements to visit")
  if (group.placements === undefined) return visit(base, paint)
  let row = 0
  for (const copy of group.placements) {
    const next = modulate(paint, copy, row++, base)
    if (next.opacity > 0) visit(M.placeIn(base, copy), next, copy.variant)
  }
}

export const eachLamp = (
  groups: ReadonlyArray<GroupPlacement>,
  draw: (matrix: M.Affine, paint: Modulation) => void,
) => {
  const visit = (index: number, matrix: M.Affine, paint: Modulation): void => {
    const group = groups[index]
    if (group === undefined) return draw(matrix, paint)
    visitGroup(group, matrix, paint, (next, modulation) => visit(index + 1, next, modulation))
  }
  visit(0, M.identity, unchanged)
}
