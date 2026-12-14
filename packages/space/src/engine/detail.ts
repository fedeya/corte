import * as M from "./math.ts"
import type * as V from "@corte/runtime/Vector"

// Levels of detail: which of a part's versions a view draws. The renderer and `corte frame` both
// choose through here, so what the frame reports is what the picture drew.

/** A level as the world holds it: shown while the view is nearer than `within`, or at any distance. */
export interface Level {
  readonly within?: number | undefined
}

/**
 * What's wrong with a list of levels, if anything: there's at least one, each `within` is a
 * finite distance above zero, each farther than the one before, and only the last may go without.
 */
export const issue = (levels: ReadonlyArray<Level>): string | undefined => {
  if (levels.length === 0) return "Give h.detail at least one level"
  let previous = 0
  for (const [index, { within }] of levels.entries()) {
    if (within === undefined) {
      if (index < levels.length - 1) {
        return `Only the last level can go without within: level ${index} has none and level ${index + 1} follows it`
      }
      continue
    }
    if (!Number.isFinite(within) || within <= 0) {
      return `Level ${index}'s within is ${within}: give a distance above zero`
    }
    if (within <= previous) {
      return `Level ${index}'s within is ${within}, no farther than level ${index - 1}'s ${previous}: list the levels nearest first, each within a greater distance`
    }
    previous = within
  }
  return undefined
}

/**
 * How far `eye`, a point of the world, is from the origin of the part `matrix` places, in the
 * part's own axes and units: a part scaled up twice switches at twice the distance, so its levels
 * switch where it looks as big as they say. A part flattened to no size is infinitely far.
 */
export const distance = (matrix: M.Affine, eye: V.Vec): number => Math.hypot(...M.point(M.inverse(matrix), eye))

/**
 * The level a view at `distance` draws: the first it's nearer than, the last when that one has no
 * `within`, or -1 for none, beyond the last level's `within`. At exactly a level's `within` the
 * view draws the next level.
 */
export const levelAt = (levels: ReadonlyArray<Level>, distance: number): number => {
  if (Number.isNaN(distance)) return -1
  for (const [index, { within }] of levels.entries()) {
    if (within === undefined || distance < within) return index
  }
  return -1
}

/**
 * How many views a frame can choose levels for at once: the camera and its passes, a bit each in
 * a float of the instance's row, which holds whole numbers exactly up to 2^24.
 */
export const views = 24

/** The bits of the views that draw each level, from each view's eye: 0 where no view does. */
export const masks = (levels: ReadonlyArray<Level>, matrix: M.Affine, eyes: ReadonlyArray<V.Vec>, among: number) => {
  const chosen = levels.map(() => 0)
  const inverse = M.inverse(matrix)
  for (const [index, eye] of eyes.entries()) {
    const bit = 2 ** index
    if (among !== 0 && (among & bit) === 0) continue
    const level = levelAt(levels, Math.hypot(...M.point(inverse, eye)))
    if (level >= 0) chosen[level] = (chosen[level] ?? 0) | bit
  }
  return chosen
}

/**
 * What a frame's views are choosing while its things are placed: each view's eye, the camera's
 * first, then each pass's in the order the frame draws them; the bits of the views that draw what
 * is placed now, 0 for all of them; whether any part has levels; and how many levels deep the
 * part being prepared is.
 */
export interface Choosing {
  eyes: ReadonlyArray<V.Vec>
  mask: number
  used: boolean
  depth: number
}
export const choosing = (): Choosing => ({ eyes: [], mask: 0, used: false, depth: 0 })
