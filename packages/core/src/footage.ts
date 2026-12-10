import * as Deferred from "effect/Deferred"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Scope from "effect/Scope"
import * as Clips from "./internal/footage-clip.ts"
import { isNest, type Nest } from "./internal/nest.ts"
import * as Timeline from "./internal/timeline.ts"
import * as Moment from "./moment.ts"
import * as Assets from "./render/assets.ts"

// Footage in a film: a clip of a video, its picture and its sound placed together in film time,
// from one mapping. The timeline plays it, `Footage.play`, and the view that shows it draws its
// picture from the same value, `h.video.clip`.

/**
 * A clip of a video in the film, as `Footage.play` placed it: the video, by its name, where it
 * starts and is placed to end in the film, the video's time at its start, `from`, and how many of
 * the video's seconds it plays a film second, `rate`. A Schema, for the props of the view that draws
 * it with `h.video.clip(clip, h.reads.time)`; a shot returns what `play` returned, which is
 * one.
 *
 * @category models
 */
export const Clip = Clips.Clip
export type Clip = Clips.Clip

/**
 * A clip playing in the film: where it's placed, as a `Clip`, and how to stop it and wait for
 * its end. As a `Sound.Playing`'s, `start` and `end` are where it was placed, values a shot returns
 * its view: `stop` doesn't move them. `ended` waits for where it ends, stopped or not.
 *
 * @category models
 */
export interface Playing extends Clip {
  /**
   * Stops its sound now, and `ended` with it. Stopped again, or once it's over, nothing changes;
   * stopped before it starts, it plays nothing. The picture is what the shot's view draws from the
   * value the shot returned, where it was placed, as a `Sound.Playing`'s `start` and `end` don't
   * move: hold the shot with `yield* clip.ended`, and the shot, and the picture with it, ends at
   * the stop.
   */
  readonly stop: Effect.Effect<void, never, Timeline.Timeline>
  /**
   * Waits for it to end, at `end` or where `stop` or its Scope cut it, and returns where; once it's
   * ended, at once.
   */
  readonly ended: Effect.Effect<Moment.Moment, never, Timeline.Timeline>
  /**
   * The film's moment the video's time `time` is placed at, shown or not: `clip.at("15.2 seconds")`
   * for a callout on what happens 15.2 s into the recording, which a changed trim or rate keeps on it.
   * A nest's moment, one its program marked in its own time and returned, is placed the same way:
   * `placed.at(nest.value.mark)`.
   */
  readonly at: (time: Span | Moment.Moment) => Moment.Moment
}

/**
 * A span of a video or of the film, in words or as a `Duration`: `"2.5 seconds"`. Not a bare number,
 * which Effect reads as milliseconds where a video's time reads as seconds.
 *
 * @category models
 */
export type Span = Exclude<Duration.Input, number | bigint>

/**
 * Which part of a video plays and how: from its time `from` to its time `to`, or for `length` of
 * the film, at `rate`, and its sound's place in the mix: `role` or `through`, `gain`, `pan`, `fadeIn`, `fadeOut`
 * and `filters`, as a sound's.
 *
 * @category models
 */
export type PlayOptions = {
  /**
   * The video's time it starts at, its in point: its start by default. A span in words or a
   * `Duration`, `"2 seconds"`: a bare number, which Effect reads as milliseconds, doesn't compile.
   */
  readonly from?: Span | undefined
  /**
   * How many of the video's seconds it plays a film second: 1 by default, as it was shot, 2 twice as
   * fast, from 0.1 to 10. Its sound goes as fast, and its pitch follows, as a tape's does: an
   * octave higher at 2.
   */
  readonly rate?: number | undefined
} & Timeline.PlacementOptions<"start" | "end"> &
  Timeline.Route &
  PlayRange

/**
 * Which part of a nest plays and how, as a video's: from its time `from` to its time `to`, or for
 * `length` of the film, at `rate`, and its sound's place in the mix: `gain`, `pan`, `fadeIn`,
 * `fadeOut` and `filters`. Its sound is the nest's own mix, made once, a stem for each role: the
 * filters take in every stem together, as a video's take in its whole sound, and each stem goes out
 * as its role.
 *
 * @category models
 */
export type NestPlayOptions = {
  /**
   * The nest's time it starts at, its in point: its start by default. A span in words or a
   * `Duration`, `"2 seconds"`: a bare number, which Effect reads as milliseconds, doesn't compile.
   */
  readonly from?: Span | undefined
  /**
   * How many of the nest's seconds it plays a film second: 1 by default, 2 twice as fast, from 0.1
   * to 10. Its mix goes as fast, and its pitch follows, as a tape's does: an octave higher at 2, its
   * echoes and tremolos faster with it.
   */
  readonly rate?: number | undefined
  /** None: the nest's mix goes out a stem for each of its roles, so its dialogue is still dialogue. */
  readonly role?: undefined
  /** None: the nest's groups are its own, mixed inside it before its stems come out. */
  readonly through?: undefined
} & Timeline.PlacementOptions<"start" | "end"> &
  PlayRange

/**
 * Where a clip ends: at its time `to`, or after `length` of the film, one or the other.
 *
 * @category models
 */
export type PlayRange =
  | {
      /** The video's or the nest's time it ends at, its out point: its end by default. */
      readonly to?: Span | undefined
      readonly length?: undefined
    }
  | {
      /** Or how long it plays in the film, as a shot's `length`: at 2, two seconds of it take four of the video. */
      readonly length: Span
      readonly to?: undefined
    }

/**
 * Plays a clip of a video, its picture and its sound together, from the film's moment now, and
 * goes on at once. It returns where it's placed, a `Clip`, which the shot's view draws with
 * `h.video.clip(clip, h.reads.time)`: the view does no trim or speed math of its own, so a
 * changed trim or an earlier shot moves the picture and the sound together. A shot as long as the
 * clip waits for its end, `Film.until(clip.end)`, or for `ended`, which a `stop` ends.
 *
 * It plays until its end or until the Scope it was started in closes, as `Sound.loop` plays: a shot
 * cut before the clip ends cuts its sound there too. Its sound is the video's first; a video
 * without one plays silent, as `Assets.info(Video).sound` says. The video is one the film declares in
 * `assets.videos`, and its sound is decoded once the film is laid out, only when a clip plays it.
 *
 * ```ts
 * import { Assets, Composition, Film, Footage, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const Demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))
 *
 * const Screen = Video.view({
 *   name: "Screen",
 *   props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { clip, title } = h.props
 *     return h.group
 *       .overlap({ padding: 80, align: { x: "start", y: "end" } })
 *       .children(
 *         h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *         h.label.style({ fontSize: 64 }).children(title),
 *       )
 *   },
 * })
 *
 * export default Film.composition({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   assets: { videos: [Demo] },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       // Three seconds of the video, from 2 s in, as they were shot.
 *       yield* Film.shot(
 *         Screen,
 *         Effect.gen(function* () {
 *           const clip = yield* Footage.play(Demo, { from: "2 seconds", to: "5 seconds" })
 *           yield* Film.until(clip.end)
 *           return { clip, title: "Sign in" }
 *         }),
 *       )
 *       // Two seconds of the film, four of the video, twice as fast and silent.
 *       yield* Film.shot(
 *         Screen,
 *         Effect.gen(function* () {
 *           const clip = yield* Footage.play(Demo, { from: "12 seconds", length: "2 seconds", rate: 2, gain: 0 })
 *           yield* Film.until(clip.end)
 *           return { clip, title: "Export" }
 *         }),
 *         { key: "export" },
 *       )
 *     }),
 * }).pipe(Composition.entry)
 * ```
 *
 * A range, a rate, a gain or a filter a film can't keep, or a video the film doesn't declare, fails
 * it with `Film.InvalidValueError`, and nothing plays.
 *
 * @category playing
 */
export function play(
  video: Assets.VideoFile,
  options?: PlayOptions,
): Effect.Effect<Playing, Timeline.InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope>
/**
 * Plays a nest, a cut the film edits itself with `Film.nest`, as it plays a video: its picture, drawn
 * with `h.video.clip`, and its own mix, made once, a stem for each role, mapped as its picture is.
 * It needs no `assets.videos` entry.
 */
export function play(
  nest: Nest<unknown>,
  options?: NestPlayOptions,
): Effect.Effect<Playing, Timeline.InvalidValueError, Timeline.Timeline | Scope.Scope>
/** Plays a video or a nest, whichever `source` is, with the options both take. */
export function play(
  source: Assets.VideoFile | Nest<unknown>,
  options?: NestPlayOptions,
): Effect.Effect<Playing, Timeline.InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope>
export function play(
  source: Assets.VideoFile | Nest<unknown>,
  options: PlayOptions | NestPlayOptions = {},
): Effect.Effect<Playing, Timeline.InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope> {
  return isNest(source) ? playNest(source, options) : playVideo(source, options)
}

const playNest = Effect.fnUntraced(function* (nest: Nest<unknown>, options: PlayOptions | NestPlayOptions) {
  const recorder = yield* Timeline.Timeline
  const name = `The nest "${nest.name}"`
  const laidOut = recorder.film.nests.get(nest.name)
  if (laidOut === undefined) {
    return yield* Timeline.refuse(
      "nest",
      `${name} isn't one this film laid out: place a nest the film's own Film.nest returned`,
    )
  }
  // As long as the film laid it out, whatever the value given says.
  const length = Moment.toSeconds(laidOut.timing.end)
  const rate = yield* rateOf(name, options.rate)
  const from = yield* inPointOf(name, options.from, length)
  const to =
    options.length === undefined
      ? yield* outPointOf(name, options.to, from, length)
      : yield* lengthOf(name, options.length, from, rate, length)
  const mixed = yield* Timeline.placementOf(`${name} plays its sound`, name, options, edgesOf(from, to, rate))
  const start = yield* Timeline.now
  const end = Moment.add(start, Duration.seconds((to - from) / rate))
  const placement: Timeline.OpenNest = {
    nest: nest.name,
    start,
    end,
    from: Duration.seconds(from),
    ...(rate === 1 ? {} : { rate }),
    ...mixed,
  }
  recorder.placements.push(placement)
  recorder.film.placed.add(nest.name)
  const made = yield* playing(nest.name, start, end, from, rate, (at) => {
    placement.end = at
    // Stopped sooner, its fade out rings past the stop, as a video's sound does.
    const rung = Timeline.ringsTo(placement, at, end)
    if (rung !== undefined) placement.ringsTo = rung
  })
  Timeline.registerListenable(made, { _tag: "Nest", recorder, placement })
  return made
})

/** A clip's start and end, where its envelopes may name them: from its start, in the film. */
const edgesOf = (from: number, to: number, rate: number): ReadonlyMap<string, Duration.Duration> =>
  new Map([
    ["start", Duration.zero],
    ["end", Duration.seconds((to - from) / rate)],
  ])

const playVideo = Effect.fnUntraced(function* (video: Assets.VideoFile, options: PlayOptions) {
  const recorder = yield* Timeline.Timeline
  const decoded = yield* declared(video)
  const name = `"${video.name}"`
  const length = decoded.seconds
  const rate = yield* rateOf(name, options.rate)
  const from = yield* inPointOf(name, options.from, length)
  const to =
    options.length === undefined
      ? yield* outPointOf(name, options.to, from, length)
      : yield* lengthOf(name, options.length, from, rate, length)
  const placement = yield* Timeline.placementOf(`${name} plays its sound`, name, options, edgesOf(from, to, rate))
  // Its sound goes out as effects unless it says.
  const route = yield* Timeline.routeOf(`${name} plays its sound`, options, "effects")
  const start = yield* Timeline.now
  const end = Moment.add(start, Duration.seconds((to - from) / rate))
  // Its sound, when it has one: placed as a sound is, in the video's samples, at its rate.
  const record: Timeline.OpenSound | undefined =
    decoded.sound === undefined
      ? undefined
      : {
          sound: video.name,
          ...route,
          start,
          end,
          from: Duration.seconds(from),
          ...placement,
          loop: false,
          ...(rate === 1 ? {} : { rate }),
          footage: true,
        }
  if (record !== undefined) {
    Timeline.registerFootage(recorder, decoded)
    recorder.sounds.push(record)
  }
  const made = yield* playing(video.name, start, end, from, rate, (at) => {
    if (record === undefined) return
    record.end = at
    const rung = Timeline.ringsTo(record, at, end)
    if (rung !== undefined) record.ringsTo = rung
  })
  Timeline.registerListenable(
    made,
    record === undefined ? { _tag: "Silent", recorder, name: video.name } : { _tag: "Sound", recorder, record },
  )
  return made
})

// What plays from `start` to `end`, a video's clip or a nest's: how to stop it, which `cut` records,
// and wait for its end. Its Scope closing stops it.
const playing = Effect.fnUntraced(function* (
  video: string,
  start: Moment.Moment,
  end: Moment.Moment,
  from: number,
  rate: number,
  cut: (at: Moment.Moment) => void,
) {
  // Where it ended: where it was placed, until a stop or its Scope cut it sooner.
  let endedAt = end
  const stopped = yield* Deferred.make<void>()
  const stop = Effect.gen(function* () {
    const here = yield* Timeline.now
    if (Moment.isLessThan(here, endedAt)) {
      endedAt = Moment.max(start, here)
      cut(endedAt)
    }
    yield* Deferred.succeed(stopped, undefined)
  })
  yield* Effect.addFinalizer(() => stop)
  const made: Playing = {
    video,
    start,
    end,
    from: Duration.seconds(from),
    rate,
    stop,
    at: (time) =>
      Moment.add(
        start,
        Duration.seconds(((Moment.isMoment(time) ? Moment.toSeconds(time) : (secondsOf(time) ?? from)) - from) / rate),
      ),
    ended: Effect.map(Effect.raceFirst(Timeline.until(end), Deferred.await(stopped)), () => endedAt),
  }
  return made
})

/** The video as the film's assets loaded it: one they don't declare, or declare as another file, fails. */
const declared = Effect.fnUntraced(function* (video: Assets.VideoFile) {
  const loaded = yield* Assets.Assets
  const found = [...loaded.videos.values()].find(({ id }) => id === video.name)
  if (found === undefined) {
    return yield* Timeline.refuse(
      "footage",
      `The video "${video.name}" isn't in the film's assets: declare it in assets.videos`,
    )
  }
  if (found.from !== String(video.file)) {
    return yield* Timeline.refuse(
      "footage",
      `"${video.name}" names another video file in assets.videos: make each file once, as a value, and declare that one`,
    )
  }
  return found
})

// A span given as a `Duration.Input`, in seconds, when it's a finite one.
const secondsOf = (input: Duration.Input): number | undefined => {
  const span = Duration.fromInput(input)
  return Option.isSome(span) && Duration.isFinite(span.value) ? Duration.toSeconds(span.value) : undefined
}

// How close to its video's end an out point may be and still be at it: a microsecond.
const atEnd = 1e-6

const seconds = (value: number) => Duration.format(Duration.seconds(value))

const rateOf = (name: string, rate: number | undefined): Effect.Effect<number, Timeline.InvalidValueError> => {
  if (rate === undefined) return Effect.succeed(1)
  if (Number.isFinite(rate) && rate >= Clips.rates.minimum && rate <= Clips.rates.maximum) {
    return Effect.succeed(rate)
  }
  return Timeline.refuse(
    "footage",
    `${name} plays at a rate of ${rate}: a rate is from ${Clips.rates.minimum} to ${Clips.rates.maximum}, 1 as it was shot and 2 twice as fast`,
  )
}

const inPointOf = (
  name: string,
  from: Duration.Input | undefined,
  length: number,
): Effect.Effect<number, Timeline.InvalidValueError> => {
  if (from === undefined) return Effect.succeed(0)
  const at = secondsOf(from)
  if (at !== undefined && at >= 0 && at < length) return Effect.succeed(at)
  return Timeline.refuse(
    "footage",
    `${name} plays from ${String(from)}: a clip starts from 0 up to before its video's end, ${seconds(length)}`,
  )
}

const outPointOf = (
  name: string,
  to: Duration.Input | undefined,
  from: number,
  length: number,
): Effect.Effect<number, Timeline.InvalidValueError> => {
  if (to === undefined) return Effect.succeed(length)
  const at = secondsOf(to)
  if (at !== undefined && at > from && at <= length + atEnd) return Effect.succeed(Math.min(at, length))
  return Timeline.refuse(
    "footage",
    `${name} plays to ${String(to)}: a clip ends after where it starts, ${seconds(from)}, and by its video's end, ${seconds(length)}`,
  )
}

const lengthOf = (
  name: string,
  span: Duration.Input,
  from: number,
  rate: number,
  length: number,
): Effect.Effect<number, Timeline.InvalidValueError> => {
  const film = secondsOf(span)
  if (film === undefined || film <= 0) {
    return Timeline.refuse(
      "footage",
      `${name} plays for ${String(span)}: a clip's length is some time, finite and more than none`,
    )
  }
  const to = from + film * rate
  if (to <= length + atEnd) return Effect.succeed(Math.min(to, length))
  return Timeline.refuse(
    "footage",
    `${name} plays for ${String(span)} at a rate of ${rate} from ${seconds(from)}: that's ${seconds(film * rate)} of it, past its end, ${seconds(length)}. Play it for ${seconds((length - from) / rate)} at most, or from earlier`,
  )
}
