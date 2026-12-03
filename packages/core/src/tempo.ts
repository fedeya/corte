import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"
import { invalid, now, type Recorder, Timeline, type TempoChange } from "./internal/timeline.ts"
import * as Moment from "./moment.ts"

// The grid the picture, the cuts and the score share. A film with a beat provides its tempo, a
// service like any other: `Composition.provide(Tempo.layer({ bpm: 96 }))`. A film has one tempo,
// which `Tempo.set` changes where the story turns. Waiting for a beat in a film without one doesn't
// compile: `Tempo` is missing from what the film provides.

/**
 * A tempo: `bpm` beats a minute and `beatsPerBar` to a bar.
 *
 * @category models
 */
export interface Beat {
  readonly bpm: number
  readonly beatsPerBar: number
}

/**
 * That the film has a tempo, and what it starts at. Its changes are recorded in the film's `Timing`.
 *
 * @category services
 */
export class Tempo extends Context.Service<Tempo, Beat>()("corte/Tempo") {}

/**
 * A tempo of `bpm` beats a minute, and `beatsPerBar` to a bar, 4 unless given. There's no tempo
 * without a bpm. A film has one: provide it once, around the whole timeline.
 *
 * @category layers
 */
export const layer = (options: { readonly bpm: number; readonly beatsPerBar?: number }): Layer.Layer<Tempo> =>
  Layer.succeed(Tempo, { bpm: options.bpm, beatsPerBar: options.beatsPerBar ?? 4 })

// A tempo a film can keep: some beats a minute, and a whole number of beats to a bar.
const isTempo = (beat: Beat) =>
  Number.isFinite(beat.bpm) && beat.bpm > 0 && Number.isSafeInteger(beat.beatsPerBar) && beat.beatsPerBar > 0

const describe = (beat: Beat) => `${beat.bpm} bpm and ${beat.beatsPerBar} beats a bar`

// The tempo at the film's moment now: its last change, or what the film started at, recorded the
// first time the timeline asks. A film has one tempo: another provided further in is an error.
const current = Effect.gen(function* () {
  const start = yield* Tempo
  const recorder = yield* Timeline
  const first = recorder.tempo[0]
  if (first === undefined) {
    if (isTempo(start)) recorder.tempo.push({ at: Moment.zero, ...start })
    else invalid(recorder, "tempo", `A tempo of ${describe(start)} isn't one a film can keep`)
  } else if (first.bpm !== start.bpm || first.beatsPerBar !== start.beatsPerBar) {
    invalid(
      recorder,
      "tempo",
      `A film keeps one tempo: it started at ${describe(first)}, and a part of it is provided ${describe(start)}. Provide it once, and change it with Tempo.set`,
    )
  }
  const here = yield* now
  return { here, change: lastChange(recorder, here) }
})

const lastChange = (recorder: Recorder, here: Moment.Moment): TempoChange => {
  let found = recorder.tempo[0]
  for (const change of recorder.tempo) if (Moment.isLessThanOrEqualTo(change.at, here)) found = change
  return found ?? { at: Moment.zero, bpm: 120, beatsPerBar: 4 }
}

/**
 * From now on, `bpm` beats a minute and `beatsPerBar` to a bar; the grid's next downbeat is now.
 *
 * @category changing
 */
export const set = Effect.fnUntraced(function* (options: { readonly bpm: number; readonly beatsPerBar?: number }) {
  const { here, change } = yield* current
  const recorder = yield* Timeline
  const next = { bpm: options.bpm, beatsPerBar: options.beatsPerBar ?? change.beatsPerBar }
  if (isTempo(next)) {
    recorder.tempo.push({ at: here, ...next })
    // Each woken wait looks for its line again and waits anew, adding itself back: wake the ones
    // waiting now, not the ones that join while they're woken.
    const waiting = Array.from(recorder.tempoWaiters)
    recorder.tempoWaiters.clear()
    for (const wake of waiting) wake()
  } else invalid(recorder, "tempo", `A tempo of ${describe(next)} isn't one a film can keep`)
})

const lineLength = (change: TempoChange, of: "beat" | "bar") =>
  (60 / change.bpm) * (of === "bar" ? change.beatsPerBar : 1)

const span = (count: number, of: "beat" | "bar") =>
  Effect.map(current, ({ change }) => Duration.seconds(count * lineLength(change, of)))

/**
 * How long `count` beats last at the tempo now.
 *
 * @category lengths
 */
export const beats = (count: number): Effect.Effect<Duration.Duration, never, Tempo | Timeline> => span(count, "beat")

/**
 * How long `count` bars last at the tempo now.
 *
 * @category lengths
 */
export const bars = (count: number): Effect.Effect<Duration.Duration, never, Tempo | Timeline> => span(count, "bar")

// The first beat or bar line after `since`, on the grid as it stands now. Lines fall between whole
// flicks at most tempos, so a line is at its nearest flick, and a moment on that flick is on it. A
// change of tempo after `since` puts a downbeat where it happens, the first line after `since`.
const lineAfter = (of: "beat" | "bar", since: Moment.Moment) =>
  Effect.map(current, ({ change }) => {
    if (Moment.isGreaterThan(change.at, since)) return change.at
    const length = lineLength(change, of) * Moment.flicksPerSecond
    const lines = Math.floor((since.flicks - change.at.flicks + 0.5) / length) + 1
    return Moment.fromFlicksUnsafe(change.at.flicks + Math.round(lines * length))
  })

// Wakes when `Tempo.set` changes the tempo, from any part of the timeline.
const tempoChanged = Effect.gen(function* () {
  const recorder = yield* Timeline
  return yield* Effect.callback<void>((resume) => {
    const wake = () => resume(Effect.void)
    recorder.tempoWaiters.add(wake)
    return Effect.sync(() => {
      recorder.tempoWaiters.delete(wake)
    })
  })
})

// Waits for the first line after now. A change of tempo while it waits moves the grid, so it looks
// for the line again, from where it started waiting.
const untilNextLine = (of: "beat" | "bar"): Effect.Effect<void, never, Tempo | Timeline> =>
  Effect.gen(function* () {
    const since = yield* now
    for (;;) {
      const line = yield* lineAfter(of, since)
      const here = yield* now
      if (!Moment.isLessThan(here, line)) return
      const reached = yield* Effect.race(
        Effect.as(Effect.sleep(Moment.distance(here, line)), true),
        Effect.as(tempoChanged, false),
      )
      if (reached) return
    }
  })

/**
 * Waits for the next beat or bar line. From a line, that's the one after it, as "until the next bar"
 * means: a shot that starts on a downbeat and waits for the next bar lasts a bar. A `Tempo.set` while
 * it waits, from another part of the timeline, puts a downbeat where it happens, and it wakes there.
 *
 * @category waiting
 */
export const next = (of: "beat" | "bar"): Effect.Effect<void, never, Tempo | Timeline> => untilNextLine(of)

/**
 * Recurs on every beat or bar line, following tempo changes:
 * `Effect.repeat(Sound.play(kick), { schedule: Tempo.every("beat"), times: 7 })`.
 *
 * As every `Schedule`, it decides how long to wait when the repeated effect ends, and
 * `Effect.repeat` sleeps that long: a change of tempo made in the meantime by another part of the
 * timeline moves the recurrences after that one. A beat that follows such a change at once waits
 * with `Tempo.next`: `Effect.forever(Effect.andThen(Tempo.next("beat"), Sound.play(kick)))`.
 *
 * @category schedules
 */
export const every = (of: "beat" | "bar"): Schedule.Schedule<number, unknown, never, Tempo | Timeline> =>
  Schedule.spaced(Duration.zero).pipe(
    Schedule.modifyDelay(() =>
      Effect.gen(function* () {
        const here = yield* now
        return Moment.distance(here, yield* lineAfter(of, here))
      }),
    ),
  )
