import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import {
  now,
  type OpenLine,
  type OpenNest,
  type OpenSound,
  type Recorder,
  refuse,
  Timeline,
  until,
} from "../film/timeline.ts"
import type { InvalidValueError } from "../film/timing.ts"
import * as Moment from "../moment.ts"
import type { ResolvedFade } from "./level.ts"
import { Hz } from "@corte/audio/Analysis"

/**
 * Where a placement stopped `at` rings to with its fade out: its fade's length past the stop, no
 * further than `planned`, where it would have ended (none for a loop). Nothing rings when it has no
 * fade out, or when it was stopped at or before its start, or at or past where it would have ended.
 */
export const ringsTo = (
  { start, fadeOut }: { readonly start: Moment.Moment; readonly fadeOut?: ResolvedFade | undefined },
  at: Moment.Moment,
  planned: Moment.Moment | undefined,
): Moment.Moment | undefined => {
  if (fadeOut === undefined || !Moment.isGreaterThan(at, start)) return undefined
  if (planned !== undefined && !Moment.isLessThan(at, planned)) return undefined
  const rung = Moment.add(at, fadeOut.over)
  return planned === undefined ? rung : Moment.min(planned, rung)
}

/** Register playback only in the cut that owns it, including placements scheduled for later. */
export const inGroup = (recorder: Recorder, record: OpenSound | OpenLine, stopped?: Deferred.Deferred<void>) => {
  if (record.group === undefined) return
  const group = recorder.grouped.get(record.group) ?? []
  group.push({ record, ...(stopped === undefined ? {} : { stopped }) })
  recorder.grouped.set(record.group, group)
}

/** Close a group's current inputs together, then wake waiters. New starts belong to the next sum. */
export const stopGroup = (recorder: Recorder, name: string, at: Moment.Moment) => {
  const group = recorder.grouped.get(name)
  if (group === undefined) return
  const pending = group.filter(({ record }) => Moment.isGreaterThan(record.start, at))
  recorder.grouped.set(name, pending)
  for (const { record, stopped } of group) {
    if (Moment.isGreaterThan(record.start, at)) continue
    const edge = record.ringsTo ?? record.end
    record.groupStop = { at, ...(record.fadeOut === undefined || edge === undefined ? {} : { fadesBy: edge }) }
    if (record.ringsTo !== undefined && Moment.isGreaterThan(record.ringsTo, at)) record.ringsTo = at
    if (record.end === undefined || Moment.isGreaterThan(record.end, at)) {
      record.end = at
      if (stopped !== undefined) Deferred.doneUnsafe(stopped, Effect.void)
    }
  }
}

/** A sound, line or clip waits on the same end whether stopped by its handle or by its group. */
export const start = Effect.fnUntraced(function* (
  record: OpenSound | OpenLine | OpenNest | undefined,
  start: Moment.Moment,
  end: Moment.Moment,
) {
  const recorder = yield* Timeline
  const stopped = yield* Deferred.make<void>()
  if (record !== undefined && !("nest" in record)) inGroup(recorder, record, stopped)
  let silentEnd = end
  const endsAt = () => record?.end ?? silentEnd
  const stop = Effect.gen(function* () {
    const at = yield* now
    if (Moment.isLessThan(at, endsAt())) {
      const cut = Moment.max(start, at)
      if (record === undefined) silentEnd = cut
      else {
        record.end = cut
        const rung = ringsTo(record, at, end)
        if (rung !== undefined) record.ringsTo = rung
      }
    }
    yield* Deferred.succeed(stopped, undefined)
  })
  const untilOrStopped = (moment: Moment.Moment) => Effect.raceFirst(until(moment), Deferred.await(stopped))
  return { stop, ended: Effect.map(untilOrStopped(end), endsAt), untilOrStopped, endsAt }
})

// What `Mix.listen` hears of what a play returned: a sound's placement or a nest's clip, in the
// recording it was played in. Kept by the value returned, so the value is all a listener needs.
type Listenable =
  | { readonly _tag: "Sound"; readonly recorder: Recorder; readonly record: OpenSound }
  | { readonly _tag: "Nest"; readonly recorder: Recorder; readonly placement: OpenNest }
  | { readonly _tag: "Silent"; readonly recorder: Recorder; readonly name: string }
const listenables = new WeakMap<Played, Listenable>()

/** A value a play returned, `Sound.play`'s or `Footage.play`'s: something placed, that can be stopped. */
export interface Played {
  readonly stop: Effect.Effect<void, never, Timeline>
}

/** Whether `value` may be what a play returned: an object with a `stop`, which `listenableOf` then checks. */
export const isPlayed = (value: unknown): value is Played =>
  Predicate.hasProperty(value, "stop") && Effect.isEffect(value.stop)

/** Notes what `Mix.listen` hears of `played`, a value a play returned. */
export const registerListenable = (played: Played, listenable: Listenable) => {
  listenables.set(played, listenable)
}

/** What `Mix.listen` hears of a value a play returned; none for any other value. */
export const listenableOf = (played: Played): Listenable | undefined => listenables.get(played)

const decodeHz = Schema.decodeUnknownEffect(Hz)

/** A range of frequencies a film hears, checked, or refused with what's wrong with it. */
export const hzOf = (what: InvalidValueError["what"], hz: unknown): Effect.Effect<Hz, InvalidValueError> =>
  Effect.catch(decodeHz(hz), (issue) =>
    refuse(
      what,
      `${JSON.stringify(hz)} isn't a range a film hears: from and to in hertz, 20 to 20,000, from below to (${issue.message})`,
    ),
  )
