import * as M from "./math.ts"
import * as V from "@corte/runtime/Vector"

// Levels of detail: which of a part's versions a view draws. The renderer and `corte frame` both
// choose through here, so what the frame reports is what the picture drew.

/**
 * A level as the world holds it: drawn while the picture is less than `pictureHeight` of the
 * part's units tall where the part is, or at any size.
 */
export interface Level {
  readonly pictureHeight?: number | undefined
}

/**
 * What's wrong with a list of levels, if anything: there's at least one, each `pictureHeight` is
 * finite and above zero, each greater than the one before, and only the last may go without.
 */
export const issue = (levels: ReadonlyArray<Level>): string | undefined => {
  if (levels.length === 0) return "Give h.detail at least one level"
  let previous = 0
  for (const [index, { pictureHeight }] of levels.entries()) {
    if (pictureHeight === undefined) {
      if (index < levels.length - 1) {
        return `Only the last level can go without pictureHeight: level ${index} has none and level ${index + 1} follows it`
      }
      continue
    }
    if (!Number.isFinite(pictureHeight) || pictureHeight <= 0) {
      return `Level ${index}'s pictureHeight is ${pictureHeight}: give a height above zero`
    }
    if (pictureHeight <= previous) {
      return `Level ${index}'s pictureHeight is ${pictureHeight}, no greater than level ${index - 1}'s ${previous}: list the levels finest first, each for a taller picture`
    }
    previous = pictureHeight
  }
  return undefined
}

/**
 * How tall `view`'s picture is where the part `matrix` places stands, in the part's own units: how
 * much of the part's world the picture takes in, top to bottom, at the part's origin. A perspective
 * camera's grows with depth along its axis and its field of view, an orthographic one's is its `height`.
 * The part's own size counts: one scaled up twice sees the picture half as tall in its units, as
 * it looks twice as big. A part flattened to no size has no finite height.
 */
export const pictureHeight = (matrix: M.Affine, view: M.View): number => {
  const tall = view.perspective
    ? Math.abs(V.dot(V.subtract(M.point(matrix, [0, 0, 0]), view.eye), view.forward)) / view.scale
    : 1 / view.scale
  return tall * Math.hypot(...M.direction(M.inverse(matrix), view.up))
}

/**
 * The level drawn at `height`: the first whose `pictureHeight` is taller, the last when that one
 * has none, or -1 for none, past the last level's `pictureHeight`. At exactly a level's
 * `pictureHeight` the next level is drawn.
 */
export const levelAt = (levels: ReadonlyArray<Level>, height: number): number => {
  if (Number.isNaN(height)) return -1
  for (const [index, { pictureHeight }] of levels.entries()) {
    if (pictureHeight === undefined || height < pictureHeight) return index
  }
  return -1
}

/**
 * How many views a frame can choose levels for at once: the camera and its passes, a bit each in
 * a float of the instance's row, which holds whole numbers exactly up to 2^24.
 */
export const views = 24

/** The bits of the views among `among`, 0 for all, that draw each level: 0 where none does. */
export const masks = (
  levels: ReadonlyArray<Level>,
  matrix: M.Affine,
  seen: ReadonlyArray<M.View>,
  among: number,
): Array<number> => {
  const chosen = levels.map(() => 0)
  for (const [index, view] of seen.entries()) {
    const bit = 2 ** index
    if (among !== 0 && (among & bit) === 0) continue
    const level = levelAt(levels, pictureHeight(matrix, view))
    if (level >= 0) chosen[level] = (chosen[level] ?? 0) | bit
  }
  return chosen
}

/**
 * What a frame's views are choosing while its things are placed: each view, the camera's first,
 * then each pass's in the order the frame draws them; the bits of the views that draw what is
 * placed now, 0 for all of them; whether any part has levels; and how many levels deep the part
 * being prepared is.
 */
export interface Choosing {
  seen: ReadonlyArray<M.View>
  mask: number
  used: boolean
  depth: number
}
export const choosing = (): Choosing => ({ seen: [], mask: 0, used: false, depth: 0 })
