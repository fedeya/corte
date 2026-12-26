import * as Presentation from "./assets/presentation.ts"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as PlaybackId from "./film/playback-id.ts"
import * as Clips from "./film/footage-clip.ts"
import * as Files from "./assets/files.ts"
import { isNest, type Nest } from "./film/nest.ts"
import { rangeOf, type Range, type ExactOptions } from "./film/play-range.ts"
import { durationOf } from "@corte/runtime/Span"
import type { InvalidValueError } from "./film/timing.ts"
import * as Playback from "./audio/playback.ts"
import * as Routing from "./audio/routing.ts"
import * as Timeline from "./film/timeline.ts"
import * as Moment from "./moment.ts"
import * as Assets from "./assets/assets.ts"

// Footage in a film: a clip of a video, its picture and its sound placed together in film time,
// from one mapping. The timeline plays it, `Footage.play`, and the view that shows it draws its
// picture from the same value, `h.video.clip`.

/**
 * A clip of a video in the film, as `Footage.play` placed it or `Footage.loop` started it: the
 * video, by its name, where it starts in the film, the source interval from `from` up to but excluding `to`, and how
 * many of the video's seconds it plays a film second, `rate`; and where it's placed to end, `end`,
 * or `loop: true` when it repeats. Test `"loop" in clip` to distinguish them. A Schema, for the props of the
 * view that draws it with `h.video.clip(clip, h.reads.time)`. If a saved `end` contradicts the trim
 * and rate, place the clip again with `Footage.play`. A shot returns what `play` or `loop`
 * returned, which is one.
 *
 * @category models
 */
export const Clip = Clips.Clip
export type Clip = Clips.Clip

/**
 * A clip playing in the film: where it's placed, as a `Clip`, and how to stop it and wait for
 * its end. As a `Sound.Playing`'s, `start` and `end` are where it was placed, values a shot returns
 * its view. `to` is the exclusive source out point, resolved even for a length or an implicit end.
 * `stop` doesn't move these times. `ended` waits for where it ends, stopped or not.
 *
 * @category models
 */
export interface Playing extends Clips.Placed {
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
  readonly at: (time: Moment.Span | Moment.Moment) => Moment.Moment
}

/**
 * Which part of a video plays and how: from its time `from` to its time `to`, or for `length` of
 * the film, at `rate`, and its sound's place in the mix: `role` or `through`, `gain`, `pan`, `fadeIn`, `fadeOut`
 * and `filters`, as a sound's.
 *
 * @category models
 */
export type PlayOptions = PlayRange & Routing.PlacementOptions<"start" | "end"> & Routing.Route

/**
 * Which part of a nest plays and how, as a video's: from its time `from` to its time `to`, or for
 * `length` of the film, at `rate`, and its sound's place in the mix: `gain`, `pan`, `fadeIn`,
 * `fadeOut` and `filters`. Its sound is the nest's own mix, made once, a stem for each role: the
 * filters take in every stem together, as a video's take in its whole sound, and each stem goes out
 * as its role.
 *
 * @category models
 */
export type NestPlayOptions = PlayRange &
  Routing.PlacementOptions<"start" | "end"> & {
    /** None: the nest's mix goes out a stem for each of its roles, so its dialogue is still dialogue. */
    readonly role?: undefined
    /** None: the nest's groups are its own, mixed inside it before its stems come out. */
    readonly through?: undefined
  }

/**
 * The part of a sound, video or nest to play. `from` and `to` select time in the source.
 * Give `length` instead of `to` to keep the same length in the film when you change `rate`.
 * With neither, the clip plays to the end of the source. Omit unused bounds. Give times in
 * words or as Durations. A video's or nest's `length` can also count film frames.
 * As for a shot, the frame it starts in is its first. A sound alone uses time.
 *
 * ```ts
 * import { Assets, Footage, Sound } from "corte-video"
 * import { Effect } from "effect"
 *
 * const demo = Assets.video("Demo", new URL("./demo.mp4", import.meta.url))
 * const dub = Assets.sound("Dub", new URL("./dub.wav", import.meta.url))
 * const cut = { from: "2 seconds", to: "6 seconds", rate: 2 } satisfies Footage.PlayRange
 *
 * export const take = Effect.gen(function* () {
 *   const picture = yield* Footage.play(demo, { ...cut, gain: 0 })
 *   const voice = yield* Sound.play(dub, cut)
 *   yield* picture.ended
 *   yield* voice.stop
 *   return picture
 * })
 * ```
 *
 * @category models
 */
export type PlayRange = {
  /** Where to start in the source, from its beginning by default. */
  readonly from?: Moment.Span
  /** Source seconds per film second, from 0.1 to 10. At 2 the clip plays twice as fast and an octave higher. Defaults to 1. */
  readonly rate?: number | undefined
} & (
  | {
      /** Exclusive source out point, by default the source end. */
      readonly to?: Moment.Span
      readonly length?: never
    }
  | {
      /** How long to play in the film. At rate 2, two seconds in the film take four from the source. */
      readonly length: Moment.PictureSpan
      readonly to?: never
    }
)

/**
 * Plays a clip of a video, its picture and its sound together, from the film's moment now, and
 * goes on at once. It returns where it's placed, a `Clip`, which the shot's view draws with
 * `h.video.clip(clip, h.reads.time)`: the view does no trim or speed math of its own, so a
 * changed trim or an earlier shot moves the picture and the sound together. A shot as long as the
 * clip waits for its end, `Film.until(clip.end)`, or for `ended`, which a `stop` ends.
 *
 * For a recording, each film frame samples the original picture already on screen at its
 * source time. At quarter speed, a 30 fps film can show every picture recorded at 120 fps.
 * A picture between samples can go unseen. The returned `to` excludes a picture starting there.
 *
 * It plays until its end or until the Scope it was started in closes, as `Sound.loop` plays: a shot
 * cut before the clip ends cuts its sound there too. Its sound is the video's first; a video
 * without one plays silent, as `Assets.info(Video).sound` says. The film probes the video on first use
 * and decodes its sound once the film is laid out, only when a clip plays it.
 *
 * ```ts
 * import { Assets, Film, Footage, Video } from "corte-video"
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
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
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
 * }).pipe(Film.entry)
 * ```
 *
 * A range, a rate, a gain or a filter a film can't keep, or a file name already in use by another video, fails
 * it with `Film.InvalidValueError`, and nothing plays.
 *
 * @category playing
 */
export function play<const O extends ExactOptions<PlayOptions, O>>(
  video: Assets.VideoFile,
  options?: O,
): Effect.Effect<Playing, InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope>
/**
 * Plays a nest, a cut the film edits itself with `Film.nest`, as it plays a video: its picture, drawn
 * with `h.video.clip`, and its own mix, made once, a stem for each role, mapped as its picture is.
 */
export function play<const O extends ExactOptions<NestPlayOptions, O>>(
  nest: Nest<unknown>,
  options?: O,
): Effect.Effect<Playing, InvalidValueError, Timeline.Timeline | Scope.Scope>
/** Plays a video or a nest, whichever `source` is, with the options both take. */
export function play<const O extends ExactOptions<NestPlayOptions, O>>(
  source: Assets.VideoFile | Nest<unknown>,
  options?: O,
): Effect.Effect<Playing, InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope>
export function play(
  source: Assets.VideoFile | Nest<unknown>,
  options: PlayOptions | NestPlayOptions = {},
): Effect.Effect<Playing, InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope> {
  return isNest(source) ? playNest(source, options) : playVideo(source, options)
}

/**
 * A clip of a video going round: where it started, as a `Clip` that has no end, and how to stop its
 * sound before its shot ends. As `Sound.loop`'s, it goes on until the Scope it was started in closes.
 *
 * @category models
 */
export interface Looping extends Clips.Looped {
  /** Stops its sound now; the picture is drawn from the clip, so end the shot there too. */
  readonly stop: Effect.Effect<void, never, Timeline.Timeline>
}

/**
 * Which part of a video goes round and how: from its time `from` to its time `to`, by default the
 * whole of it, at `rate`, and its sound's place in the mix, as `Sound.loop`'s: `role` or `through`,
 * `gain`, `pan`, `fadeIn`, `fadeOut`, which starts where it stops, and `filters`.
 *
 * @category models
 */
export type LoopOptions = {
  /** Where each time round starts in the video, its beginning by default. */
  readonly from?: Moment.Span
  /** Where each time round ends in the video, by default its end. */
  readonly to?: Moment.Span
  /** Source seconds per film second, from 0.1 to 10, as `play`'s. */
  readonly rate?: number | undefined
} & Routing.PlacementOptions<"start"> &
  Routing.Route

/**
 * Repeats the source interval from `from` up to but excluding `to`, its picture and its sound
 * together, and goes on at once: a spinner, an idle pose, a background plate. As `Sound.loop`, it
 * plays until the Scope it was started in closes, so a shot that waits for a line loops its clip as
 * long as the line lasts, however long a new take is. It returns a `Clip`, which the shot's view
 * draws with `h.video.clip(clip, h.reads.time)`. To play a part once and then go round another, play
 * the first with `play` and loop the second when it ends.
 *
 * ```ts
 * import { Assets, Film, Footage, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const Mic = Assets.video("Mic", new URL("./mic.lottie", import.meta.url))
 *
 * const Listening = Video.view({
 *   name: "Listening",
 *   props: Schema.Struct({ clip: Footage.Clip }),
 *   reads: { time: Video.Time },
 *   view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ align: "center", width: 240, height: 240 }),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       // Its intro, once.
 *       yield* Film.shot(
 *         Listening,
 *         Effect.gen(function* () {
 *           const clip = yield* Footage.play(Mic, { to: "0.8 seconds" })
 *           yield* Film.until(clip.end)
 *           return { clip }
 *         }),
 *       )
 *       // Then its idle part, round and round for the rest of the shot.
 *       yield* Film.shot(
 *         Listening,
 *         Effect.gen(function* () {
 *           const clip = yield* Footage.loop(Mic, { from: "0.8 seconds", to: "2.4 seconds" })
 *           yield* Effect.sleep("3 seconds")
 *           return { clip }
 *         }),
 *         { key: "idle" },
 *       )
 *     }),
 * }).pipe(Film.entry)
 * ```
 *
 * A range or a rate a film can't keep fails it with `Film.InvalidValueError`, as `play`'s does.
 *
 * @also b-roll loop
 * @category playing
 */
export const loop = <const O extends ExactOptions<LoopOptions, O>>(
  video: Assets.VideoFile,
  options?: O,
): Effect.Effect<Looping, InvalidValueError, Timeline.Timeline | Assets.Assets | Scope.Scope> =>
  loopVideo(video, options ?? {})

const loopVideo = Effect.fnUntraced(function* (video: Assets.VideoFile, options: LoopOptions) {
  const recorder = yield* Timeline.Timeline
  const decoded = yield* declared(video)
  const name = `"${video.name}"`
  if ("length" in options) {
    return yield* Timeline.refuse(
      "footage",
      `${name} loops with a length: a loop goes on until its shot ends; give its part with from and to`,
    )
  }
  const range = yield* rangeOf("footage", name, decoded.seconds, options)
  const { from, to, rate } = range
  // Its points may name its start; it has no end until its Scope closes.
  const placement = yield* Routing.placementOf(
    `${name} loops its sound`,
    name,
    options,
    new Map([["start", Duration.zero]]),
  )
  const route = yield* Routing.routeOf(`${name} loops its sound`, options, "effects")
  const start = yield* Timeline.now
  const record: Timeline.OpenSound | undefined =
    decoded.sound === undefined
      ? undefined
      : {
          sound: video.name,
          ...route,
          start,
          end: undefined,
          from: Duration.seconds(from),
          to: Duration.seconds(to),
          ...placement,
          loop: true,
          ...(rate === 1 ? {} : { rate }),
          footage: true,
        }
  const playback = record === undefined ? undefined : PlaybackId.Sound.make({ index: recorder.sounds.length })
  if (record !== undefined) {
    Timeline.registerFootage(recorder, decoded)
    recorder.sounds.push(record)
    Playback.inGroup(recorder, record)
  }
  const stop = Effect.map(Timeline.now, (stopped) => {
    if (record === undefined || record.end !== undefined) return
    record.end = stopped
    const rung = Playback.ringsTo(record, stopped, undefined)
    if (rung !== undefined) record.ringsTo = rung
  })
  yield* Effect.addFinalizer(() => stop.pipe(Effect.provideService(Timeline.Timeline, recorder)))
  const looping: Looping = {
    ...(playback === undefined ? {} : { playback }),
    video: video.name,
    start,
    from: Duration.seconds(from),
    to: Duration.seconds(to),
    rate,
    loop: true,
    stop,
  }
  Playback.registerListenable(
    looping,
    record === undefined ? { _tag: "Silent", recorder, name: video.name } : { _tag: "Sound", recorder, record },
  )
  Presentation.of(decoded)?.plan(rate)
  return looping
})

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
  const range = yield* rangeOf("footage", name, Moment.toSeconds(laidOut.timing.end), options)
  const { from, rate } = range
  const mixed = yield* Routing.placementOf(`${name} plays its sound`, name, options, range.points)
  const start = yield* Timeline.now
  const end = Moment.add(start, range.length)
  const placement: Timeline.OpenNest = {
    nest: nest.name,
    start,
    end,
    from: Duration.seconds(from),
    ...(rate === 1 ? {} : { rate }),
    ...mixed,
  }
  const index = recorder.placements.push(placement) - 1
  recorder.film.placed.add(nest.name)
  const made = yield* playing(nest.name, start, end, range, placement, PlaybackId.Nest.make({ index }))
  Playback.registerListenable(made, { _tag: "Nest", recorder, placement })
  return made
})

const playVideo = Effect.fnUntraced(function* (video: Assets.VideoFile, options: PlayOptions) {
  const recorder = yield* Timeline.Timeline
  const decoded = yield* declared(video)
  const name = `"${video.name}"`
  const range = yield* rangeOf("footage", name, decoded.seconds, options)
  const { from, rate } = range
  const placement = yield* Routing.placementOf(`${name} plays its sound`, name, options, range.points)
  // Its sound goes out as effects unless it says.
  const route = yield* Routing.routeOf(`${name} plays its sound`, options, "effects")
  const start = yield* Timeline.now
  const end = Moment.add(start, range.length)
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
  const playback = record === undefined ? undefined : PlaybackId.Sound.make({ index: recorder.sounds.length })
  if (record !== undefined) {
    Timeline.registerFootage(recorder, decoded)
    recorder.sounds.push(record)
  }
  const made = yield* playing(video.name, start, end, range, record, playback)
  Presentation.of(decoded)?.plan(rate)
  Playback.registerListenable(
    made,
    record === undefined ? { _tag: "Silent", recorder, name: video.name } : { _tag: "Sound", recorder, record },
  )
  return made
})

// What plays from `start` to `end`, a video's clip or a nest's: how to stop it, which `record` keeps,
// and wait for its end. Its Scope closing stops it.
const playing = Effect.fnUntraced(function* (
  video: string,
  start: Moment.Moment,
  end: Moment.Moment,
  range: Range,
  record: Timeline.OpenSound | Timeline.OpenNest | undefined,
  playback: PlaybackId.Picture | undefined,
) {
  const { stop, ended } = yield* Playback.start(record, start, end)
  yield* Effect.addFinalizer(() => stop)
  const made: Playing = {
    ...(playback === undefined ? {} : { playback }),
    video,
    start,
    end,
    from: Duration.seconds(range.from),
    to: Duration.seconds(range.to),
    rate: range.rate,
    stop,
    at: (time) =>
      Moment.add(
        start,
        range.at(Moment.isMoment(time) ? Moment.toSeconds(time) : Duration.toSeconds(durationOf(time, "Footage.at"))),
      ),
    ended,
  }
  return made
})

/** The video as the film's assets loaded it: one they don't declare, or declare as another file, fails. */
const declared = Effect.fnUntraced(function* (video: Assets.VideoFile) {
  const loaded = yield* Assets.Assets
  return yield* Files.declared("video", loaded.videos, video).pipe(
    Effect.catchTag("UndeclaredAssetError", (error) => Timeline.refuse("footage", error.message)),
  )
})
