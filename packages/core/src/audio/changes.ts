import * as Duration from "effect/Duration"
import * as Easing from "../easing.ts"
import * as Moment from "../moment.ts"
import { decibels, fromDecibels } from "./level.ts"
import { type Change, type Strip, type Target, targetKey } from "../film/timeline.ts"

// What the changes made to a strip leave of its gain or its pan at each moment, as a fader's
// automation does: a change sets its value, ramping `over` its length with its easing from the value
// heard where it starts, a ramp or a return still under way included; the latest change still lasting
// wins; and when it ends, the value returns over its `release` to what's in force then: the strip's
// own, or an earlier change still lasting, wherever that one has got to. A change that ends where
// another starts hands over to it without returning first. A gain moves in decibels, as a
// placement's does, so a fade sounds even; a pan as it is. A strip's own gain and pan are its group's
// or its voice's, said where it's made: a role's and the master's are 1 and the middle.

/** A change of a gain or a pan, in seconds of the timing it's in. */
export interface Ramp {
  readonly start: number
  readonly end: number
  readonly to: number
  readonly over: number
  readonly easing?: Easing.Easing | undefined
  readonly release: number
  readonly releaseEasing?: Easing.Easing | undefined
}

/** What a gain or a pan moves on: its own value, how it moves, and the values it may take. */
export interface Scale {
  readonly base: number
  readonly decibels: boolean
  readonly minimum: number
  readonly maximum: number
}

export const gainScale: Scale = { base: 1, decibels: true, minimum: 0, maximum: Number.POSITIVE_INFINITY }
export const panScale: Scale = { base: 0, decibels: false, minimum: -1, maximum: 1 }

/** A move from `from` toward `target`, which may itself move, from `at` over `over` seconds. */
interface Segment {
  readonly at: number
  readonly from: number
  readonly target: (seconds: number) => number
  readonly over: number
  readonly easing: Easing.Easing
}

const valueOn = (segment: Segment, seconds: number) => {
  const target = segment.target(seconds)
  if (segment.over <= 0 || seconds >= segment.at + segment.over) return target
  return segment.from + (target - segment.from) * Easing.evaluate(segment.easing, (seconds - segment.at) / segment.over)
}

/** What changes leave of a value at each second, if they change it, and which of them change nothing, by index. */
export interface Changed {
  readonly curve: ((seconds: number) => number) | undefined
  readonly idle: ReadonlySet<number>
}

const hasCustomCurve = ({ easing, releaseEasing }: Ramp) =>
  (easing !== undefined && easing._tag !== "Preset") || (releaseEasing !== undefined && releaseEasing._tag !== "Preset")

/**
 * What `ramps` leave of a value moving on `scale`, at each second, and which of them change nothing:
 * one that lasts no time, or one that sets the value in force where it starts. Nothing to work out
 * when none changes anything, so the value stays its own.
 */
export const curveOf = (ramps: ReadonlyArray<Ramp>, scale: Scale): Changed => {
  const { value, idle, back } = followed(ramps, scale)
  // One that sets what's in force where it starts may still hold it once what's under it ends: it
  // changes nothing only if the value is the same without it, at every moment the changes move.
  const moments = [
    ...new Set(ramps.flatMap(({ start, end, over, release }) => [start, start + over, end, end + release])),
  ].sort((x, y) => x - y)
  const checked = moments.flatMap((moment, index) => {
    const after = moments[index + 1]
    return after === undefined ? [moment, moment + 1] : [moment, (moment + after) / 2]
  })
  for (const index of idle) {
    const ramp = ramps[index]
    if (ramp === undefined || !(ramp.end > ramp.start)) continue
    // Keep overlapping ramps with a custom curve, whose movement can fall between the probes.
    const overlapsCustom = ramps.some(
      (other, at) =>
        at !== index &&
        other.end > other.start &&
        other.start <= ramp.end + ramp.release &&
        ramp.start <= other.end + other.release &&
        (hasCustomCurve(ramp) || hasCustomCurve(other)),
    )
    if (overlapsCustom) {
      idle.delete(index)
      continue
    }
    const without = followed(
      ramps.filter((_, other) => other !== index),
      scale,
    ).value
    if (checked.some((moment) => moment >= ramp.start && Math.abs(value(moment) - without(moment)) > 1e-9)) {
      idle.delete(index)
    }
  }
  if (idle.size === ramps.length || ramps.length === 0) return { curve: undefined, idle }
  return { curve: (seconds) => back(value(seconds)), idle }
}

/** The value `ramps` leave at each second, on `scale`'s own terms, and those that set what's in force where they start. */
const followed = (ramps: ReadonlyArray<Ramp>, scale: Scale) => {
  const into = (value: number) => (scale.decibels ? decibels(value) : value)
  const back = (value: number) =>
    Math.min(scale.maximum, Math.max(scale.minimum, scale.decibels ? fromDecibels(value) : value))
  const base = into(scale.base)
  const idle = new Set<number>()
  // Ends before starts at one moment, so a change that ends as another starts hands over to it; each
  // kind in the order the changes were made.
  const events: Array<{ readonly at: number; readonly starts: boolean; readonly index: number }> = []
  for (const [index, ramp] of ramps.entries()) {
    if (!(ramp.end > ramp.start)) {
      idle.add(index)
      continue
    }
    events.push({ at: ramp.start, starts: true, index }, { at: ramp.end, starts: false, index })
  }
  events.sort((a, b) => a.at - b.at || Number(a.starts) - Number(b.starts) || a.index - b.index)
  const segments: Array<Segment> = []
  // The value at a second, by the last segment begun at or before it: by halves.
  const value = (seconds: number) => {
    let [low, high] = [0, segments.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((segments[middle]?.at ?? 0) <= seconds) low = middle + 1
      else high = middle
    }
    const segment = segments[low - 1]
    return segment === undefined ? base : valueOn(segment, seconds)
  }
  // Each lasting change's own way, in the order they started, and where each one, left alone, is.
  const lasting: Array<number> = []
  const ways = new Map<number, Segment>()
  // What's heard just before a moment's changes: each of them moves from there, so one that starts as
  // another ends takes over from what was heard, without the return between.
  let moment = Number.NaN
  let before = base
  // A return under way, and when it gets there: one that ends under it, with a shorter release, goes
  // on returning, now to what's in force under that one, until then.
  let returning: { readonly until: number; readonly easing: Easing.Easing } | undefined
  for (const { at, starts, index } of events) {
    const ramp = ramps[index]
    if (ramp === undefined) continue
    if (at !== moment) {
      moment = at
      // As it's heard: an easing that overshoots goes past the range only on the way, never out loud.
      before = into(back(value(at)))
    }
    if (starts) {
      const heard = before
      const top = lasting.at(-1)
      const inForce = top === undefined ? base : into(ramps[top]?.to ?? scale.base)
      const to = into(ramp.to)
      if (to === inForce && heard === to) idle.add(index)
      const way: Segment = { at, from: heard, target: () => to, over: ramp.over, easing: ramp.easing ?? Easing.linear }
      ways.set(index, way)
      lasting.push(index)
      segments.push(way)
      returning = undefined
      continue
    }
    const wasTop = lasting.at(-1) === index
    lasting.splice(lasting.indexOf(index), 1)
    if (!wasTop) continue
    const under = lasting.at(-1)
    const beneath = under === undefined ? undefined : ways.get(under)
    const own = { until: at + ramp.release, easing: ramp.releaseEasing ?? Easing.linear }
    returning = returning !== undefined && returning.until > own.until ? returning : own
    segments.push({
      at,
      from: before,
      target: beneath === undefined ? () => base : (seconds) => valueOn(beneath, seconds),
      over: returning.until - at,
      easing: returning.easing,
    })
  }
  return { value, idle, back }
}

const secondsOf = (moment: Moment.Moment) => moment.flicks / Moment.flicksPerSecond

/** A fade's or a pan's change as a ramp, in seconds. */
export const rampOf = (change: Extract<Change, { readonly _tag: "Fade" | "Pan" }>): Ramp => ({
  start: secondsOf(change.start),
  end: secondsOf(change.end),
  to: change.to,
  over: Duration.toSeconds(change.over),
  easing: change.easing,
  release: Duration.toSeconds(change.release.over),
  releaseEasing: change.release.easing,
})

/** The changes made to `target`, of `kind`, in the order they were made. */
export const changesTo = <K extends Change["_tag"]>(
  changes: ReadonlyArray<Change>,
  target: Target,
  kind: K,
): ReadonlyArray<Extract<Change, { readonly _tag: K }>> => {
  const key = targetKey(target)
  return changes.filter(
    (change): change is Extract<Change, { readonly _tag: K }> =>
      change._tag === kind && targetKey(change.target) === key,
  )
}

/** The scales a strip's gain and pan move on, from its own: `own` is a group's or a voice's, none for a role or the master. */
export const scalesOf = (own: Pick<Strip, "gain" | "pan"> | undefined) => ({
  Fade: own === undefined ? gainScale : { ...gainScale, base: own.gain },
  Pan: own === undefined ? panScale : { ...panScale, base: own.pan },
})

/**
 * The changes that change nothing: around an effect that took no time, to the value in force where
 * they start, or inserting no filter.
 */
export const idleChanges = (
  changes: ReadonlyArray<Change>,
  ownOf: (target: Target) => Strip | undefined,
): ReadonlyArray<Change> => {
  const idle = new Set<Change>()
  const targets = new Map(changes.map((change) => [targetKey(change.target), change.target]))
  for (const target of targets.values()) {
    const scales = scalesOf(ownOf(target))
    for (const kind of ["Fade", "Pan"] as const) {
      const made = changesTo(changes, target, kind)
      const { idle: none } = curveOf(made.map(rampOf), scales[kind])
      for (const index of none) {
        const change = made[index]
        if (change !== undefined) idle.add(change)
      }
    }
  }
  for (const change of changes) {
    if (change._tag === "Insert" && (change.filters.length === 0 || !Moment.isGreaterThan(change.end, change.start))) {
      idle.add(change)
    }
  }
  return changes.filter((change) => idle.has(change))
}
