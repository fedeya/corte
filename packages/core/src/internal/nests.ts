import * as Duration from "effect/Duration"
import * as Moment from "../moment.ts"
import type { PlacedNest, Timing } from "./timeline.ts"

// Where a cut's nests play: each placement of a nest, wherever it is in the film's tree of cuts, and
// how a moment of the nest's own time maps to the cut that's walked from. A cut holds only what it
// places itself, so this is the one place a moment crosses from a nest to the cut around it.

/** The nests a walk reads, by name: each one's own timing. */
export type NestTimings = ReadonlyMap<string, { readonly timing: Timing }>

/** Whether the same cut can be reached again on its own placement path. */
export const hasCycle = (timing: Timing, nests: NestTimings): boolean => {
  const active = new Set<Timing>()
  const finished = new Set<Timing>()
  const walk = (cut: Timing): boolean => {
    if (active.has(cut)) return true
    if (finished.has(cut)) return false
    active.add(cut)
    for (const placed of cut.nests) {
      const inner = nests.get(placed.nest)
      if (inner !== undefined && walk(inner.timing)) return true
    }
    active.delete(cut)
    finished.add(cut)
    return false
  }
  return walk(timing)
}

/**
 * The moment of the cut a nest is placed in at which the nest's own `moment` plays: through the
 * placement's in point and rate, whether or not the placement plays that far.
 */
export const toPlacing = (placed: PlacedNest, moment: Moment.Moment): Moment.Moment =>
  Moment.fromFlicksUnsafe(
    Math.round(
      placed.start.flicks +
        (moment.flicks - Duration.toSeconds(placed.from) * Moment.flicksPerSecond) / (placed.rate ?? 1),
    ),
  )

/** The moment of a nest's own time a placement plays at `moment` of the cut that places it. */
export const toNest = (placed: PlacedNest, moment: Moment.Moment): Moment.Moment =>
  Moment.fromFlicksUnsafe(
    Math.round(
      Duration.toSeconds(placed.from) * Moment.flicksPerSecond +
        (moment.flicks - placed.start.flicks) * (placed.rate ?? 1),
    ),
  )

/**
 * What of a span of the cut that places a nest, `from` to `to` flicks, unbounded either way when
 * infinite, the placement plays of the nest, in flicks of the nest's own time: from where it starts,
 * and the cut's, to where it's heard, past a stop as far as it rings, and the cut's end. None when it
 * plays none of it.
 */
export const heardWindow = (
  placed: PlacedNest,
  from: number,
  to: number,
  cutEnd: Moment.Moment,
): { readonly from: number; readonly to: number } | undefined => {
  const rate = placed.rate ?? 1
  const inPoint = Duration.toSeconds(placed.from) * Moment.flicksPerSecond
  const start = Math.max(from, placed.start.flicks, 0)
  const end = Math.min(to, (placed.ringsTo ?? placed.end).flicks, cutEnd.flicks)
  if (end <= start) return undefined
  return { from: inPoint + (start - placed.start.flicks) * rate, to: inPoint + (end - placed.start.flicks) * rate }
}

/**
 * Each nest placed under `timing`, at any depth, by name, through the first placement a walk meets,
 * depth first: the moment of the walked-from cut a moment of the nest's own time plays at first.
 */
export const firstPlayed = (
  timing: Timing,
  nests: NestTimings,
): ReadonlyMap<string, (moment: Moment.Moment) => Moment.Moment> => {
  const found = new Map<string, (moment: Moment.Moment) => Moment.Moment>()
  const walk = (cut: Timing, toRoot: (moment: Moment.Moment) => Moment.Moment) => {
    for (const placed of cut.nests) {
      if (found.has(placed.nest)) continue
      const inner = nests.get(placed.nest)
      if (inner?.timing === timing) continue
      const played = (moment: Moment.Moment) => toRoot(toPlacing(placed, moment))
      found.set(placed.nest, played)
      if (inner !== undefined) walk(inner.timing, played)
    }
  }
  walk(timing, (moment) => moment)
  return found
}

/**
 * What of a span of a nest's own time, `start` to `end`, a placement plays, in the time of the cut
 * that places it: through its in point and rate, from the cut's start, to where it's heard, past a
 * stop as far as it rings, and no further than the cut's end, `cutEnd`. `cut` when it plays only part
 * of it; none when it plays none.
 */
export const playedThrough = (
  placed: PlacedNest,
  start: Moment.Moment,
  end: Moment.Moment,
  cutEnd: Moment.Moment,
): { readonly start: Moment.Moment; readonly end: Moment.Moment; readonly cut: boolean } | undefined => {
  const rate = placed.rate ?? 1
  const inPoint = Duration.toSeconds(placed.from) * Moment.flicksPerSecond
  const until = Math.min((placed.ringsTo ?? placed.end).flicks, cutEnd.flicks)
  const from = Math.max(start.flicks, inPoint, inPoint - placed.start.flicks * rate)
  const to = Math.min(end.flicks, inPoint + (until - placed.start.flicks) * rate)
  if (to <= from) return undefined
  return {
    start: toPlacing(placed, Moment.fromFlicksUnsafe(Math.round(from))),
    end: toPlacing(placed, Moment.fromFlicksUnsafe(Math.round(to))),
    cut: from > start.flicks || to < end.flicks,
  }
}

/** A placement of a nest, and the cut that places it. */
export interface Through {
  readonly placed: PlacedNest
  readonly cut: Timing
}

/** What `heardIn` finds, where it's heard, and the placements it's heard through, outermost first. */
export type Found<A> = A & { readonly nest?: string; readonly cut?: boolean; readonly through?: ReadonlyArray<Through> }

/**
 * What `own` finds in a cut and in every nest placed under it, at any depth, each in the time of the
 * cut walked from, where its placements play it, `nest` naming the placements it's heard through, as
 * `intro #0 / phone #1`, and `through` giving them, outermost first: a nest placed twice gives what
 * it holds twice. None through a placement that `plays` says isn't heard.
 */
export const heardIn = <A extends { readonly start: Moment.Moment; readonly end: Moment.Moment }>(
  timing: Timing,
  nests: NestTimings,
  own: (timing: Timing) => ReadonlyArray<A>,
  plays: (placed: PlacedNest) => boolean = () => true,
): ReadonlyArray<Found<A>> => {
  const walk = (cut: Timing, around: ReadonlyArray<Timing>): ReadonlyArray<Found<A>> => [
    ...own(cut),
    ...cut.nests.flatMap((placed, index) => {
      const inner = nests.get(placed.nest)
      if (inner === undefined || around.includes(inner.timing) || !plays(placed)) return []
      return walk(inner.timing, [...around, inner.timing]).flatMap((found) => {
        const at = playedThrough(placed, found.start, found.end, cut.end)
        if (at === undefined) return []
        const label = `${placed.nest} #${index}${found.nest === undefined ? "" : ` / ${found.nest}`}`
        return [
          {
            ...found,
            start: at.start,
            end: at.end,
            nest: label,
            cut: at.cut || found.cut === true,
            through: [{ placed, cut }, ...(found.through ?? [])],
          },
        ]
      })
    }),
  ]
  return walk(timing, [timing])
}

/** The nests placed under `timing`, at any depth, by name, in the order a walk first meets them. */
export const reachableFrom = (timing: Timing, nests: NestTimings): ReadonlyArray<string> => [
  ...firstPlayed(timing, nests).keys(),
]
