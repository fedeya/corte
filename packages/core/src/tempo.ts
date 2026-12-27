import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { describeTempo as describe, invalid, isTempo, now, type Recorder, refuse, Timeline } from "./film/timeline.ts"
import type { InvalidValueError, TempoChange } from "./film/timing.ts"
import { EndOfInstant } from "./film/scheduler.ts"
import { onLine } from "./time/frames.ts"
import { placeOf } from "./time/beats.ts"
import * as Moment from "./moment.ts"

// The grid the picture, the cuts and the score share. A film with a beat provides its tempo, a
// service like any other: `Film.provide(Tempo.layer({ bpm: 96 }))`. A film has one tempo,
// which `Tempo.set` changes where the story turns. Waiting for a beat in a film without one doesn't
// compile: `Tempo` is missing from what the film provides.
//
// Two kinds of time come from it. `Tempo.beats` and `Tempo.bars` are lengths, worked out at the
// tempo now: a sleep of them lasts as long whatever the tempo does meanwhile. `Tempo.next` and
// `Tempo.lines` follow the grid: they wait for a line, and a change of tempo while they wait moves
// it.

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
export class Tempo extends Context.Service<Tempo, Beat>()("corte-video/Tempo") {}

/**
 * A tempo of `bpm` beats a minute, and `beatsPerBar` to a bar, 4 unless given. There's no tempo
 * without a bpm. A film has one: provide it once, around the whole timeline. One a film can't keep,
 * no beats a minute or a bar that isn't a whole number of them, fails to build with
 * `Film.InvalidValueError`.
 *
 * @category layers
 */
export const layer = (options: {
  readonly bpm: number
  readonly beatsPerBar?: number | undefined
}): Layer.Layer<Tempo, InvalidValueError> => {
  const tempo = { bpm: options.bpm, beatsPerBar: options.beatsPerBar ?? 4 }
  return isTempo(tempo)
    ? Layer.succeed(Tempo, tempo)
    : Layer.effect(Tempo, refuse("tempo", `A tempo of ${describe(tempo)} isn't one a film can keep`))
}

// The tempo at the film's moment now: its last change, or what the film started at, recorded the
// first time the timeline asks. One that isn't a tempo, made without `layer`, or another provided
// further in fails the layout, where it's provided rather than where it's read: a film has one tempo.
const current = Effect.gen(function* () {
  const start = yield* Tempo
  const recorder = yield* Timeline
  const first = recorder.tempo[0]
  if (first === undefined) {
    if (isTempo(start)) recorder.tempo.push({ at: Moment.zero, ...start })
    else yield* invalid("tempo", `A tempo of ${describe(start)} isn't one a film can keep`)
  } else if (first.bpm !== start.bpm || first.beatsPerBar !== start.beatsPerBar) {
    yield* invalid(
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
 * From now on, `bpm` beats a minute and `beatsPerBar` to a bar, each as it was unless given, so a
 * change of meter alone is `Tempo.set({ beatsPerBar: 3 })`. A change
 * is a downbeat: the beat and bar it falls in end there, short, and the grid starts again from it,
 * so `Cut.beat` counts the next bar from the change and `Tempo.next` and `Tempo.lines` find their
 * lines on the new grid, waits already under way included.
 *
 * `Tempo.set({})` doesn't compile: a change gives the bpm, the meter or both. Changes at one moment
 * are one change, as sets of a `Ref` are one value: each keeps what the one before gave and it
 * doesn't, and the last to run holds. Film time runs them in one order every layout, so parts of the
 * timeline side by side that set it at one moment get the same tempo every time; set it from one
 * of them to say which holds.
 *
 * @category changing
 */
export const set = Effect.fnUntraced(function* (
  options:
    | { readonly bpm: number; readonly beatsPerBar?: number | undefined }
    | { readonly bpm?: number | undefined; readonly beatsPerBar: number },
) {
  const { here, change } = yield* current
  const recorder = yield* Timeline
  const next = { bpm: options.bpm ?? change.bpm, beatsPerBar: options.beatsPerBar ?? change.beatsPerBar }
  if (!isTempo(next)) return yield* refuse("tempo", `A tempo of ${describe(next)} isn't one a film can keep`)
  // The tempo a film starts at isn't a change: a change at its first moment comes after it.
  const last = recorder.tempo.length > 1 ? recorder.tempo.at(-1) : undefined
  const made = { at: here, ...next }
  if (last?.at.flicks === here.flicks) recorder.tempo.splice(-1, 1, made)
  else recorder.tempo.push(made)
  const inShot = recorder.shots.filter(({ outcome }) => outcome === "running").at(-1)
  const noted = recorder.tempoInShots.at(-1)
  if (inShot !== undefined && !(noted?.key === inShot.key && noted.at.flicks === here.flicks)) {
    recorder.tempoInShots.push({ key: inShot.key, at: here })
  }
  // Each woken wait looks for its line again and waits anew, adding itself back: wake the ones
  // waiting now, not the ones that join while they're woken.
  const waiting = Array.from(recorder.tempoWaiters)
  recorder.tempoWaiters.clear()
  for (const wake of waiting) wake()
})

const lineLength = (change: TempoChange, of: "beat" | "bar") =>
  (60 / change.bpm) * (of === "bar" ? change.beatsPerBar : 1)

// A count of beats or bars is a number from 0 up; another fails.
const span = (count: number, of: "beat" | "bar") =>
  Number.isFinite(count) && count >= 0
    ? Effect.map(current, ({ change }) => Duration.seconds(count * lineLength(change, of)))
    : refuse("tempo", `${count} ${of}s isn't a length: a count of ${of}s is a number from 0 up`)

/**
 * How long `count` beats last at the tempo now. A count that isn't a number from 0 up fails with
 * `Film.InvalidValueError`.
 *
 * A length, not the grid: `Effect.sleep(yield* Tempo.beats(8))` waits eight beats at the tempo
 * when it's asked, so a loop that sleeps a beat at a time drifts off the grid once the tempo
 * changes. To play on every beat, follow `Tempo.lines("beat")`; to wait for one, `Tempo.next`.
 *
 * @category lengths
 */
export const beats = (count: number): Effect.Effect<Duration.Duration, InvalidValueError, Tempo | Timeline> =>
  span(count, "beat")

/**
 * How long `count` bars last at the tempo now. A count that isn't a number from 0 up fails with
 * `Film.InvalidValueError`.
 *
 * @also measures
 * @category lengths
 */
export const bars = (count: number): Effect.Effect<Duration.Duration, InvalidValueError, Tempo | Timeline> =>
  span(count, "bar")

// The first grid line whose rounded flick reaches the lower bound. A precise
// placement cannot use the tolerance allowed when a sleeping fiber wakes.
const gridLine = (change: TempoChange, of: "beat" | "bar", from: number) => {
  const length = lineLength(change, of) * Moment.flicksPerSecond
  const past = Math.max(0, from - change.at.flicks)
  const index = Math.floor(past / length)
  const nearest = Math.round(index * length)
  return change.at.flicks + (nearest >= past ? nearest : Math.round((index + 1) * length))
}

// Waiting on whole beats allows a microsecond for rounding when waking on a line.
// A change while waiting puts a downbeat at the change itself.
const afterReached = (since: Moment.Moment) => since.flicks + Math.floor(onLine) + 1

const lineAfter = (of: "beat" | "bar", since: Moment.Moment, orNow = false) =>
  Effect.map(current, ({ change }) => {
    if (Moment.isGreaterThan(change.at, since)) return change.at
    const from = orNow ? since.flicks - Math.floor(onLine) : afterReached(since)
    return Moment.fromFlicksUnsafe(gridLine(change, of, from))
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
const untilNextLine = (of: "beat" | "bar", orNow: boolean): Effect.Effect<void, never, Tempo | Timeline> =>
  Effect.gen(function* () {
    const since = yield* now
    for (;;) {
      const line = yield* lineAfter(of, since, orNow)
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
 * means: a shot that starts on a downbeat and waits for the next bar lasts a bar. With `orNow`, a
 * line it's on is the one: it returns at once, and otherwise waits as without, for "the first
 * downbeat at or after the line ends". A `Tempo.set` while it waits, from another part of the
 * timeline, puts a downbeat where it happens, and it wakes there.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Speech, Tempo, Video } from "corte-video"
 *
 * const Card = Video.view({
 *   name: "Card",
 *   view: (h) => h.label.geometry({ align: "center" }).children("Tres"),
 * })
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 *
 * // The card lasts until the first downbeat half a bar or more after its line ends.
 * export const card = Film.shot(
 *   Card,
 *   Effect.gen(function* () {
 *     yield* Narrator.say("Three words. One beat.")
 *     yield* Effect.sleep(yield* Tempo.bars(0.5))
 *     yield* Tempo.next("bar", { orNow: true })
 *   }),
 * )
 * ```
 *
 * @also snap to beat
 * @category waiting
 */
export const next = (
  of: "beat" | "bar",
  options?: {
    /** On a line already, return at once instead of waiting for the one after it. */
    readonly orNow?: boolean | undefined
  },
): Effect.Effect<void, never, Tempo | Timeline> => untilNextLine(of, options?.orNow ?? false)

/**
 * A beat or bar line on the grid: when it is, its beat and bar
 * since the film began, the beat in its bar, and the tempo there. `Cut.beat` at `at` reads the same
 * beat, unless a change of tempo comes later in the frame `at` falls in, as a view reads the frame.
 *
 * @category models
 */
export const Line = Schema.Struct({
  /** The line. */
  at: Moment.Moment,
  /** Beats since the film began, from 0. */
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Bars since the film began, from 0. */
  bar: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The beat in its bar, from 0, the downbeat. */
  beat: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The tempo from the line: beats a minute, and beats to a bar. */
  bpm: Schema.Finite.check(Schema.isGreaterThan(0)),
  beatsPerBar: Schema.Int.check(Schema.isGreaterThan(0)),
})
export type Line = typeof Line.Type

// Waits for a line, then reads it once what else happens at its instant has, a change of tempo
// from another part of the timeline included: a change there is a downbeat, and the line it.
const lineAt = Effect.fnUntraced(function* (of: "beat" | "bar", orNow: boolean) {
  yield* untilNextLine(of, orNow)
  yield* yield* EndOfInstant
  const here = yield* now
  const recorder = yield* Timeline
  return yield* describeLine(recorder, here, onLine)
})

const describeLine = (recorder: Recorder, at: Moment.Moment, tolerance: number) => {
  const place = placeOf(recorder.tempo, at.flicks + tolerance)
  if (place === undefined) return Effect.die(new Error("A line was read before the film's tempo"))
  return Effect.succeed(
    Line.make({
      at,
      index: place.index,
      bar: place.bar,
      beat: place.beat,
      bpm: place.change.bpm,
      beatsPerBar: place.change.beatsPerBar,
    }),
  )
}

const readLine = Effect.fnUntraced(function* (of: "beat" | "bar", since: Moment.Moment, strict: boolean) {
  yield* current
  const recorder = yield* Timeline
  const from = Math.max(0, since.flicks)
  const change = lastChange(recorder, Moment.fromFlicksUnsafe(from))
  const line = gridLine(change, of, strict && since.flicks >= 0 ? afterReached(since) : from)
  const next = recorder.tempo.find((entry) => entry.at.flicks > from)
  const at = Moment.fromFlicksUnsafe(Math.min(line, next?.at.flicks ?? Infinity))
  return yield* describeLine(recorder, at, 0)
})

/**
 * Reads the first beat or bar at or after a moment, without waiting. An exact match counts.
 * The grid includes every change made so far. A later `Tempo.set` can move future lines,
 * leaving the returned moment where it was. Use `Tempo.next` to wait through those changes.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Moment, Speech, Tempo, Video } from "corte-video"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 * const Card = Video.view({ name: "Card", view: (h) => h.group() })
 *
 * export const card = Film.shot(
 *   Card,
 *   Effect.gen(function* () {
 *     const take = yield* Narrator.take("Cut.")
 *     const downbeat = yield* Tempo.atOrAfter("bar", Moment.add(yield* Film.now, take.spokenLength))
 *     yield* take.say({ end: downbeat.at })
 *   }),
 * )
 * ```
 *
 * @category reading
 */
export const atOrAfter = (of: "beat" | "bar", since: Moment.Moment): Effect.Effect<Line, never, Tempo | Timeline> =>
  readLine(of, since, false)

/**
 * Reads the first beat or bar strictly after a moment, without waiting.
 * Like `Tempo.next`, it treats a grid line within one microsecond as already reached.
 * At a downbeat, `Tempo.after("bar", yield* Film.now)` gives the following bar.
 * Use `Tempo.atOrAfter` when the given moment itself would do.
 *
 * @category reading
 */
export const after = (of: "beat" | "bar", since: Moment.Moment): Effect.Effect<Line, never, Tempo | Timeline> =>
  readLine(of, since, true)

/**
 * Every beat or bar line from now on, each when the timeline reaches it, on the grid as it stands
 * then: a `Tempo.set` from any part of the timeline moves the lines after it, the one a consumer
 * waits for included. As `Tempo.next`, the first is the line after now, or the one it's on with
 * `orNow`. It never ends: take what the score needs.
 *
 * A stream is pulled: it looks for its next line when the effect run on the last one ends, so a line
 * passed meanwhile isn't played late but skipped. `Sound.play` takes no time; fork what does. An
 * operator that pulls ahead, as `Stream.buffer`, hands lines over after they've passed: play them
 * as they come. A count of lines is a count of beats, not bars, once the tempo changes: take bars
 * from `Tempo.lines("bar")`.
 *
 * ```ts
 * import { Effect, Stream } from "effect"
 * import { Film, Sound, Tempo, Video } from "corte-video"
 *
 * const kick = Sound.synth("kick", { length: "100 millis", render: () => 0 })
 * const hat = Sound.synth("hat", { length: "50 millis", render: () => 0 })
 * const Floor = Video.view({ name: "Floor", view: (h) => h.group() })
 *
 * // Two bars: a kick on each downbeat, a hat on the other beats, at whatever tempo the film is in.
 * export const groove = Film.shot(
 *   Floor,
 *   Tempo.lines("beat", { orNow: true }).pipe(
 *     Stream.take(8),
 *     Stream.runForEach((line) => Sound.play(line.beat === 0 ? kick : hat)),
 *   ),
 * )
 * ```
 *
 * @also cut on beat, beat markers
 * @category waiting
 */
export const lines = (
  of: "beat" | "bar",
  options?: {
    /** On a line already, give it first instead of waiting for the one after it. */
    readonly orNow?: boolean | undefined
  },
): Stream.Stream<Line, never, Tempo | Timeline> =>
  Stream.concat(Stream.fromEffect(lineAt(of, options?.orNow ?? false)), Stream.fromEffectRepeat(lineAt(of, false)))
