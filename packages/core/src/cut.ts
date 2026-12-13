import * as Span from "@corte/runtime/Span"
import * as Component from "effect/ui/Component"
import * as Function from "effect/Function"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
import type { View } from "./film/draw.ts"
import * as Duration from "effect/Duration"
import { FrameIndex } from "./time/frame-index.ts"
import { bounds, frameEnd, framesBefore, onLine, shotAt } from "./time/frames.ts"
import { shotsAt } from "./film/cut.ts"
import { heardOf } from "./audio/heard.ts"
import * as Analysis from "@corte/audio/Analysis"
import { HeardById } from "./audio/listening.ts"
import { type Clip, nestFrame, timeAt } from "./film/footage-clip.ts"
import { placeOf } from "./time/beats.ts"
import { pickShot, PropsShot, SharesShot, TempoChange, type Layout, type Timing, Transition } from "./film/timing.ts"
import type { Listening as Listened } from "./mix.ts"
import * as Clock from "./time/clock.ts"
import * as Moment from "./moment.ts"

// The laid-out film as Effect UI shared state, for the parts of the picture that read across time:
// a cold open that shows a later shot, a recap, a caption styled by the shot it's over. The frame's
// root shares it; a view reads it with `reads: { cut: Cut.Cut }`.

const frames = { startFrame: FrameIndex, durationInFrames: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }
const onScreen = { ...frames, transition: Schema.optionalKey(Transition.pipe(Schema.fieldsAssign(frames))) }

/**
 * A `Film.Shot` on the frames of a cut. Its `start` and `end` are exact. Its `startFrame` is the
 * frame the cut falls in, and `durationInFrames` counts up to the next cut or the film's end.
 * Its transition keeps the time it was given and the frames that blend, centred on the cut.
 * A transition too short to blend any frames has zero duration in frames. A shot can have zero
 * frames in a cut read at a low rate, but preparing a film at that rate fails.
 *
 * ```ts
 * import { Cut, Film, Video } from "corte-video"
 *
 * const Night = Video.view({ name: "Night", view: (h) => h.group.style({ fill: "#0B0B1E" }) })
 *
 * export const nights = <E>(prepared: Film.Prepared<E>) =>
 *   prepared.shots.filter(Cut.is(Night)).map(({ startFrame, durationInFrames }) => [startFrame, durationInFrames])
 * ```
 *
 * @category models
 */
export const Shot = Schema.Union([
  PropsShot.pipe(Schema.fieldsAssign(onScreen)),
  SharesShot.pipe(Schema.fieldsAssign(onScreen)),
])
export type Shot = typeof Shot.Type

const single = Schema.Struct({
  end: Moment.Moment,
  fps: Moment.FrameRate,
  requiredFps: Schema.optionalKey(Moment.FrameRate),
  shots: Schema.Array(Shot),
  tempo: Schema.Array(TempoChange),
  heard: Schema.optionalKey(HeardById),
})

// Shared state can also come from a test or a saved cut. Refuse frame numbers copied from
// another rate or an earlier edit. A shot on its own has no rate to check them against.
const validFrames = Schema.makeFilter((cut: typeof single.Type) => {
  const sampled = Result.try(() => shotsAt(cut, cut.fps))
  if (Result.isFailure(sampled)) return "Cannot place the shots on this cut's frames. Check their times and transitions"
  for (const [index, shot] of cut.shots.entries()) {
    const expected = sampled.success[index]
    if (
      expected === undefined ||
      shot.key !== expected.key ||
      shot.startFrame !== expected.startFrame ||
      shot.durationInFrames !== expected.durationInFrames ||
      shot.transition?.startFrame !== expected.transition?.startFrame ||
      shot.transition?.durationInFrames !== expected.transition?.durationInFrames
    ) {
      return {
        path: ["shots", index],
        issue: `The frames of "${shot.key}" do not match this cut. Rebuild it with Cut.fromTiming(timing, fps) or Cut.fromLayout(layout, fps)`,
      }
    }
  }
  return true
})

/**
 * A nest's cut, as `Film.nest` laid it out, in its own time. `Cut.nested` reads its shots at
 * the rate of the clock that plays it, unless the edit counted frames. In that case
 * it keeps the rate that placed the shots.
 *
 * @category models
 */
export const NestCut = single.check(validFrames)
export type NestCut = typeof NestCut.Type

/**
 * The cut a view reads: the film's end, its frame rate, its shots laid out, its tempo's changes, for
 * `Cut.beat`, the nests it lays out, by name, for `Cut.nested`, and what it heard of what its
 * timeline listened to, by `Mix.Listening`, for `Cut.level`, `Cut.spectrum`, `Cut.waveform` and
 * `Cut.onset`: none when left out, as a cut built by hand for a test usually has. A frame shows what happens in it, so `Cut.at` and `Cut.beat` read a
 * moment by the frame it falls in. A nest's views read the nest's cut, in its own time, the film's
 * nests in it.
 *
 * @category models
 */
export const Shape = single
  .pipe(Schema.fieldsAssign({ nests: Schema.optionalKey(Schema.Record(Schema.String, NestCut)) }))
  .check(validFrames)
export type Shape = typeof Shape.Type

/**
 * The film's cut, for a view to read: `reads: { cut: Cut.Cut }`, then `h.reads.cut`.
 *
 * @category shared state
 */
export const Cut = Component.sharedKey({ name: "CutProvider", schema: Shape })

/**
 * The cut a layout's `Timing` gives, drawn at `fps` frames a second, with no nests: `Cut.fromLayout`
 * gives a film's with its nests. To build one for a view's test, give just `end`, `shots` and
 * `tempo`. A timing with `requiredFps` counted frames. Lay it out again at a
 * new rate before changing the cut's rate. Other timings can be sampled at any rate.
 *
 * @category constructors
 */
export const fromTiming = <T extends Pick<Timing, "end" | "shots" | "tempo" | "requiredFps">>(
  timing: T,
  fps: Moment.FrameRate,
): Shape => ({
  end: timing.end,
  fps,
  ...(timing.requiredFps === undefined ? {} : { requiredFps: timing.requiredFps }),
  shots: shotsAt(timing, fps),
  tempo: timing.tempo,
})

/**
 * The cut a film's layout gives, drawn at `fps` frames a second, with the nests it lays out, by name,
 * for `Cut.nested`, always there, though none, and what it and each nest heard of what their
 * timelines listened to: the cut its views read, for a Story or a Scene of one. A layout made with
 * `Film.layout` has no footage's sound, which `Film.make` decodes once it's laid out.
 * As with `Cut.fromTiming`, run a frame-counted timeline again before changing its rate.
 *
 * @category constructors
 */
export const fromLayout = (
  layout: Pick<Layout, "timing" | "nests" | "sounds" | "takes">,
  fps: Moment.FrameRate,
): Shape & { readonly nests: { readonly [name: string]: NestCut } } => {
  const { sounds, takes, nests } = layout
  const heard = heardOf({ timing: layout.timing, sounds, takes, nests }, fps)
  return {
    ...fromTiming(layout.timing, fps),
    nests: Object.fromEntries(
      [...layout.nests].map(([name, { timing }]) => {
        const own = heardOf({ timing, sounds, takes, nests }, fps)
        const nest: NestCut = { ...fromTiming(timing, fps), heard: own }
        return [name, nest]
      }),
    ),
    ...(Object.keys(heard).length === 0 ? {} : { heard }),
  }
}

const placementFields = [
  "key",
  "view",
  "start",
  "end",
  "startFrame",
  "durationInFrames",
  "length",
  "transition",
] as const

/**
 * What a shot carries apart from the data its view draws. `start` and `end` are exact
 * moments, as the timeline placed them, not the frames they fall in: compare a moment with them,
 * `Moment.isLessThan(moment, placement.start)`, for whether it's before the shot, and read the
 * frames it occupies with `startFrame` and `durationInFrames`.
 *
 * @category models
 */
export type Placement = Pick<Shot, (typeof placementFields)[number]>

/**
 * A shot of a view, found: its place in the cut, and the props it's drawn with.
 *
 * @category models
 */
export interface Found<Props> extends Placement {
  readonly props: Props
}

/**
 * The shot of `view` keyed `key`, by default the view's name, as `Film.shot` keys a shot and
 * `corte frame --shot` finds one, or, with no key asked and none keyed by the view's name, the
 * view's first: its place in the cut and its props, decoded with the view's own Schema, as
 * `Array.findFirst` finds, `None` when the film has no such shot. A view drawn by a shot that shares
 * a value has no props: it's found with `{}`, and `Film.still` draws it under the value it shares. A
 * layout gives every view a name of its own and encodes each shot's props with that view's Schema, so
 * its name finds it and its props decode; in a cut built by hand from another film's timing they may
 * not, and that's `None` too.
 *
 * @category finding
 */
export const find: {
  <const Name extends string, Props, Model, Msg, Events, S>(
    view: View<Name, Props, Model, Msg, Events, S>,
    options?: { readonly key?: string | undefined },
  ): (cut: Shape) => Option.Option<Found<Props>>
  <const Name extends string, Props, Model, Msg, Events, S>(
    cut: Shape,
    view: View<Name, Props, Model, Msg, Events, S>,
    options?: { readonly key?: string | undefined },
  ): Option.Option<Found<Props>>
} = Function.dual(
  (args) => Predicate.hasProperty(args[0], "shots"),
  <const Name extends string, Props, Model, Msg, Events, S>(
    cut: Shape,
    view: View<Name, Props, Model, Msg, Events, S>,
    options: { readonly key?: string | undefined } = {},
  ): Option.Option<Found<Props>> =>
    Option.flatMap(Option.fromUndefinedOr(pickShot(cut.shots, view.definition.name, options.key)), (shot) =>
      Option.map(
        Schema.decodeUnknownOption(Schema.toCodecJson(view.props))(shot._tag === "Props" ? shot.props : {}),
        (props) => ({ ...Struct.pick(shot, placementFields), props }),
      ),
    ),
)

/**
 * The shot that owns the frame a moment falls in. During a transition both shots are visible,
 * and ownership passes to the incoming shot on the frame of the cut. `None` past the film's
 * last frame. At 10 fps, a shot that starts at 1.05 s owns the frame at 1.00 s,
 * as the frame [1.00, 1.10) shows it. Whether a moment is past a shot's exact start is
 * `Moment.isLessThan` on its `start`.
 *
 * @category finding
 */
export const at: {
  (moment: Moment.Moment): (cut: Shape) => Option.Option<Shot>
  (cut: Shape, moment: Moment.Moment): Option.Option<Shot>
} = Function.dual(2, (cut: Shape, moment: Moment.Moment): Option.Option<Shot> => {
  const frame = Moment.toFrame(moment, cut.fps)
  if (moment.flicks < 0 || frame >= framesBefore(cut.end, cut.fps)) return Option.none()
  return Option.fromUndefinedOr(shotAt(cut.shots, frame))
})

/**
 * Whether a placement is a shot of `view`, told by the view itself rather than its name written out,
 * as a `Schema.TaggedUnion`'s `guards` tell a case: a view renamed or misspelled doesn't compile.
 * With `Option.exists`, whether the shot on screen is one.
 *
 * ```ts
 * import { Option } from "effect"
 * import { Captions, Cut, Video } from "corte-video"
 *
 * const Night = Video.view({
 *   name: "Night",
 *   view: (h) => h.group.style({ fill: "#0B0B1E" }),
 * })
 *
 * // A caption that turns gold over the night shot.
 * export const Caption = Video.view({
 *   name: "Caption",
 *   props: Captions.Cue,
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const caption = h.props
 *     const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
 *     return h.group
 *       .overlap({ padding: 64, align: { x: "center", y: "end" } })
 *       .children(h.label.style({ fontSize: 44, fill: night ? "#FFD048" : "#FFFFFF" }).children(caption.text))
 *   },
 * })
 * ```
 *
 * @category finding
 */
export const is =
  <V extends Component.Any>(view: V) =>
  <P extends Placement>(placement: P): placement is P & { readonly view: V["definition"]["name"] } =>
    placement.view === view.definition.name

/**
 * Whether a placement is a shot of any of `views`, as a `Schema.TaggedUnion`'s `isAnyOf` tells a
 * value of any of its cases: for a stretch of the film drawn by several views.
 *
 * @category finding
 */
export const isAnyOf =
  <V extends Component.Any>(views: ReadonlyArray<V>) =>
  <P extends Placement>(placement: P): placement is P & { readonly view: V["definition"]["name"] } =>
    views.some((view) => placement.view === view.definition.name)

// What names a shot: its key and its view, as a placement `Cut.find` gives has them.
type Named = Pick<Placement, "key" | "view">

/**
 * The moment a film gives a view at `moment`, as `Video.Time` has it: the film's own,
 * its frame counted from the film's start and its length the film's; or, with `shot`, that shot's
 * as this cut has it, its frame counted from the frame the shot starts in and its length the
 * shot's, the last shot running to the film's end. A shot is drawn past its span over a transition,
 * so its frame can be negative or past its length there, as the film draws it. `None` before the
 * film or past its last frame, as `Cut.at` gives, and for a shot the cut doesn't have. With
 * `Video.at`, a view draws another shot at one of its moments, as a callback to the opening does; a
 * shot drawn alone, from outside the film, is `Film.still`'s.
 *
 * ```ts
 * import { Option } from "effect"
 * import { Cut, Video } from "corte-video"
 *
 * const Hook = Video.view({ name: "Hook", reads: { time: Video.Time }, view: (h) => h.group() })
 *
 * // The landing draws the opening's first frame again, as the film drew it.
 * export const Landing = Video.view({
 *   name: "Landing",
 *   reads: { cut: Cut.Cut },
 *   view: (h) => {
 *     const hook = Option.gen(function* () {
 *       const shot = yield* Cut.find(h.reads.cut, Hook)
 *       const now = yield* Cut.time(h.reads.cut, shot.start, { shot })
 *       return Video.at(h, { key: "hook", now }, () => Hook(h, { props: shot.props }))
 *     })
 *     return h.group(Option.getOrNull(hook))
 *   },
 * })
 * ```
 *
 * @category finding
 */
export const time: {
  (moment: Moment.Moment, options?: { readonly shot?: Named | undefined }): (cut: Shape) => Option.Option<Clock.Now>
  (cut: Shape, moment: Moment.Moment, options?: { readonly shot?: Named | undefined }): Option.Option<Clock.Now>
} = Function.dual(
  (args) => Predicate.hasProperty(args[0], "shots"),
  (
    cut: Shape,
    moment: Moment.Moment,
    options: { readonly shot?: Named | undefined } = {},
  ): Option.Option<Clock.Now> => {
    const frame = Moment.toFrame(moment, cut.fps)
    const end = framesBefore(cut.end, cut.fps)
    if (moment.flicks < 0 || frame >= end) return Option.none()
    const { shot } = options
    if (shot === undefined) return Option.some(Clock.ofFrames(frame, { first: 0, last: end }, cut.fps))
    // The shot as this cut has it, by its key: one made by hand, or from a film without it, isn't.
    const own = cut.shots.find((other) => other.key === shot.key && other.view === shot.view)
    if (own === undefined) return Option.none()
    return Option.some(Clock.ofFrames(frame, bounds(own), cut.fps))
  },
)

/**
 * A nest where a placement plays it: the nest's cut, in its own time, and the moment of it the
 * placement shows, the start of the nest's frame that's drawn.
 *
 * @category models
 */
export interface Nested {
  readonly cut: Shape
  readonly at: Moment.Moment
}

/**
 * The nest a clip plays, as `Footage.play` placed it, at a moment of this cut: the nest's cut,
 * for `Cut.at`, `Cut.time` and `Cut.beat` to read, and the moment of it on screen, the start of the
 * nest's frame its picture draws then, held before the clip's start and past its end as the
 * picture is. It takes the moment as `h.video.clip` does, a `Video.Time`, so it names the frame the
 * picture draws. `None` before the cut or past its last frame, as `Cut.at` gives, and for a clip
 * of a video, not a nest.
 *
 * ```ts
 * import { Option, Schema } from "effect"
 * import { Cut, Footage, Video } from "corte-video"
 *
 * const Goal = Video.view({ name: "Goal", view: (h) => h.group() })
 *
 * // A replay that's labelled while the nest it plays shows the goal.
 * export const Replay = Video.view({
 *   name: "Replay",
 *   props: Schema.Struct({ replay: Footage.Clip }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { replay } = h.props
 *     const goal = Option.exists(
 *       Option.flatMap(Cut.nested(h.reads.cut, replay, h.reads.time), ({ cut, at }) => Cut.at(cut, at)),
 *       Cut.is(Goal),
 *     )
 *     return h.group
 *       .overlap({ padding: 64, align: { x: "center", y: "end" } })
 *       .children(
 *         h.video.clip(replay, h.reads.time).geometry({ width: "fill", height: "fill" }),
 *         goal && h.label.style({ fontSize: 44 }).children("GOAL"),
 *       )
 *   },
 * })
 * ```
 *
 * @category finding
 */
export const nested: {
  (clip: Clip, now: Pick<Clock.Now, "at" | "fps">): (cut: Shape) => Option.Option<Nested>
  (cut: Shape, clip: Clip, now: Pick<Clock.Now, "at" | "fps">): Option.Option<Nested>
} = Function.dual(3, (cut: Shape, clip: Clip, now: Pick<Clock.Now, "at" | "fps">): Option.Option<Nested> => {
  // Its own nests only: a video named like a property every object has, `toString`, isn't one.
  if (cut.nests === undefined) return Option.none()
  const found = Record.get(cut.nests, clip.video)
  const { at } = now
  if (Option.isNone(found) || at.flicks < 0 || Moment.toFrame(at, now.fps) >= framesBefore(cut.end, now.fps)) {
    return Option.none()
  }
  const nest = found.value
  // A local clock can sample the nest without changing its frame-counted edit.
  const fps = nest.requiredFps ?? now.fps
  const frame = nestFrame(timeAt(clip, now), fps, nest.end)
  // What it heard is its own: the film's sound isn't the nest's.
  const shots = fps === nest.fps ? nest.shots : shotsAt(nest, fps)
  return Option.some({
    cut: { ...nest, nests: cut.nests, heard: nest.heard ?? {}, fps, shots },
    at: Moment.fromFrameUnsafe(frame, fps),
  })
})

/**
 * Where a moment falls on the film's beat: its beat and bar since the film began, the beat in its
 * bar, and how far through that beat it is, at the tempo then. `Cut.beat` finds it.
 *
 * @category models
 */
export const BeatPosition = Schema.Struct({
  /** Beats since the film began, from 0. */
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Bars since the film began, from 0. */
  bar: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The beat in its bar, from 0, the downbeat. */
  beat: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** How far through its beat, from 0 on its line toward 1 at `to`, the next or a change of tempo. */
  phase: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  /**
   * Its beat line and the next one, a change of tempo's downbeat when one comes first. What's keyed
   * to the line counts from it, as a flash a tenth of a second long does,
   * `Video.within(now, { start: beat.from, length: "0.1 seconds" })`.
   */
  from: Moment.Moment,
  to: Moment.Moment,
  /** The tempo then: beats a minute, and beats to a bar. */
  bpm: Schema.Finite.check(Schema.isGreaterThan(0)),
  beatsPerBar: Schema.Int.check(Schema.isGreaterThan(0)),
})
export type BeatPosition = typeof BeatPosition.Type

/**
 * Where `moment` falls on the film's beat, `None` in a film without a tempo or before it starts. A
 * frame shows what happens in it, so a beat whose line falls in the moment's frame is the beat
 * there, its phase 0 until the line: a pulse peaks on the frame the beat is heard in. A `Tempo.set`
 * starts a bar where it happens, as it does in the timeline, and a line falls on its nearest flick,
 * so a moment the timeline reached with `Tempo.next` is on its line, with phase 0.
 *
 * ```ts
 * import { Option } from "effect"
 * import { Cut, Video } from "corte-video"
 *
 * // A ring that swells on every beat and twice as much on the downbeat, and a dot that flashes for
 * // a tenth of a second from the second and fourth beats of the bar.
 * export const Pulse = Video.view({
 *   name: "Pulse",
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const now = h.reads.time
 *     const beat = Cut.beat(h.reads.cut, now.at)
 *     const swell = Option.match(beat, {
 *       onNone: () => 0,
 *       onSome: ({ beat, phase }) => (beat === 0 ? 2 : 1) * (1 - phase) ** 3,
 *     })
 *     const flash = Option.exists(
 *       beat,
 *       (on) => on.beat % 2 === 1 && Video.within(now, { start: on.from, length: "0.1 seconds" }),
 *     )
 *     const r = 200 + 40 * swell
 *     return h.group
 *       .overlap({ align: "center" })
 *       .children(
 *         h.ellipse.geometry({ width: 2 * r, height: 2 * r }).style({ stroke: { width: 8, paint: "#FFFFFF" } }),
 *         flash && h.ellipse.geometry({ width: 40, height: 40 }).style({ fill: "#FFFFFF" }),
 *       )
 *   },
 * })
 * ```
 *
 * @category finding
 */
export const beat: {
  (moment: Moment.Moment): (cut: Shape) => Option.Option<BeatPosition>
  (cut: Shape, moment: Moment.Moment): Option.Option<BeatPosition>
} = Function.dual(2, (cut: Shape, moment: Moment.Moment): Option.Option<BeatPosition> => {
  // Lines are counted to the end of the moment's frame, and a line within a microsecond after the
  // moment is on it; the phase is from the moment itself.
  const place = placeOf(cut.tempo, Math.max(moment.flicks + onLine, frameEnd(moment, cut.fps)))
  if (place === undefined) return Option.none()
  const { index, bar, beat, line, next, change } = place
  return Option.some({
    index,
    bar,
    beat,
    // From its line to the next, so a beat a change cuts short goes through its phase before it.
    phase: Math.min(1, Math.max(0, (moment.flicks - line) / (next - line))),
    from: Moment.fromFlicksUnsafe(line),
    to: Moment.fromFlicksUnsafe(next),
    bpm: change.bpm,
    beatsPerBar: change.beatsPerBar,
  })
})

// ---------------------------------------------------------------------------
// What the film heard.
// ---------------------------------------------------------------------------

// What a cut heard of a listening, and the frame a moment falls in, in the film: none for a listening
// it doesn't have, or a moment outside it.
const heardAt = (cut: Shape, listening: Listened, moment: Moment.Moment) => {
  const heard = cut.heard === undefined ? Option.none() : Record.get(cut.heard, listening)
  const frame = Moment.toFrame(moment, cut.fps)
  const frames = Math.min(
    framesBefore(cut.end, cut.fps),
    Option.match(heard, { onNone: () => 0, onSome: (own) => own.levels.length }),
  )
  if (Option.isNone(heard) || moment.flicks < 0 || frame >= frames) return Option.none()
  return Option.some({ heard: heard.value, frame })
}

// A count a reader takes, whole and in its range, as `Array.makeBy` takes its length.
const countOf = (count: number, most: number) => Math.min(most, Math.max(1, Math.round(count) || 1))

/**
 * How a level is read: in dBFS, or, with `relative`, from 0 at the listening's quiet to 1 at its
 * loud, the 10th and 90th percentile of its frames where it's heard, as `corte listen` lists them.
 *
 * @category listening
 */
export interface LevelOptions {
  readonly relative?: boolean | undefined
}

/**
 * How loud what's listened to is in the frame the moment falls in, in dBFS: the RMS of its samples
 * there, both ears together, so a full-scale sine reads 0 wherever it's panned and silence −120, the
 * least it reads, in steps of 0.6 dB. The whole mix reads at most about −1.5, where its ceiling
 * holds it; a role, a voice or a placement, read before the mix ducks and holds it, may read above
 * 0, up to +33.
 * `None` for a listening this cut doesn't have, as a hand-built cut or the film's in a nest's view
 * doesn't, and for a moment outside the film, as `Cut.time` is.
 *
 * With `{ relative: true }` it reads from 0 at the listening's quiet to 1 at its loud, held there: a
 * picture that follows how the sound moves, whatever its gain in the mix, so turning the music down
 * for a line doesn't shrink what swells with it. In dBFS it follows what's heard, so a quieter mix
 * moves it less: map that with `Animation.interpolate`, from a level you'd call quiet to one you'd
 * call loud, which `corte listen` gives for every listening.
 *
 * ```ts
 * import { Option, Schema } from "effect"
 * import { Cut, Mix, Video } from "corte-video"
 *
 * // A mouth that opens with a voice: shut where it's quiet, wide where it's loud.
 * export const Mouth = Video.view({
 *   name: "Mouth",
 *   props: Schema.Struct({ voice: Mix.Listening }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { voice } = h.props
 *     const open = Option.getOrElse(Cut.level(h.reads.cut, voice, h.reads.time.at, { relative: true }), () => 0)
 *     return h.ellipse.geometry({ width: 120, height: 8 + 90 * open, align: "center" }).style({ fill: "#200000" })
 *   },
 * })
 * ```
 *
 * @category listening
 */
export const level: {
  (listening: Listened, moment: Moment.Moment, options?: LevelOptions): (cut: Shape) => Option.Option<number>
  (cut: Shape, listening: Listened, moment: Moment.Moment, options?: LevelOptions): Option.Option<number>
} = Function.dual(
  (args) => Predicate.hasProperty(args[0], "shots"),
  (cut: Shape, listening: Listened, moment: Moment.Moment, options: LevelOptions = {}): Option.Option<number> =>
    Option.map(heardAt(cut, listening, moment), ({ heard, frame }) => {
      const db = Analysis.fromByte(heard.levels[frame] ?? 0)
      return options.relative === true ? Analysis.relative(db, heard.level) : db
    }),
)

/**
 * What `Cut.spectrum` reads: how many bands, from 1 to 64, rounded and held there as `Array.makeBy`
 * holds its length, and, with `relative`, each from 0 to 1 as `Cut.level` reads one.
 *
 * @category listening
 */
export interface SpectrumOptions extends LevelOptions {
  readonly bands: number
}

/**
 * What's listened to across its frequencies in the frame the moment falls in: `bands` bands,
 * spaced evenly in pitch from 20 Hz to 20 kHz, or over the listening's `hz`, low first, each in dBFS
 * on `Cut.level`'s scale. Read in windows of 2048 samples, 43 ms, a quarter apart, every one that
 * reaches into the frame, averaged: a steady sound's bands add up to its level, and a hit reads the
 * same anywhere in the frame, its bands a few dB under its level, as the windows reach round it.
 * Below about 200 Hz a band is finer than a window tells apart, and neighbours share what's there.
 * `None` as `Cut.level` is.
 *
 * With `{ relative: true }` each band reads from 0 to 1 as `Cut.level` does, as loud as the whole
 * would be if every band were as loud as it: a sound as loud in every band reads its level in each,
 * the bass stays taller than the hats as it's heard, and a gain in the mix moves none of them.
 *
 * ```ts
 * import { Option, Schema } from "effect"
 * import { Animation, Cut, Mix, Video } from "corte-video"
 *
 * // 32 bars of the music, empty at −60 dBFS, full at −6: the music's gain moves them.
 * export const Bars = Video.view({
 *   name: "Bars",
 *   props: Schema.Struct({ music: Mix.Listening }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { music } = h.props
 *     const bands = Option.getOrElse(Cut.spectrum(h.reads.cut, music, h.reads.time.at, { bands: 32 }), () => [])
 *     return h.group.row({ gap: 8, align: "end" }).children(
 *       ...bands.map((db) =>
 *         h.rect.geometry({ width: 24, height: Animation.interpolate(db, [[-60, 8], [-6, 540]]) }).style({ fill: "#F2E8D5" }),
 *       ),
 *     )
 *   },
 * })
 * ```
 *
 * @category listening
 */
export const spectrum: {
  (
    listening: Listened,
    moment: Moment.Moment,
    options: SpectrumOptions,
  ): (cut: Shape) => Option.Option<ReadonlyArray<number>>
  (
    cut: Shape,
    listening: Listened,
    moment: Moment.Moment,
    options: SpectrumOptions,
  ): Option.Option<ReadonlyArray<number>>
} = Function.dual(
  4,
  (
    cut: Shape,
    listening: Listened,
    moment: Moment.Moment,
    options: SpectrumOptions,
  ): Option.Option<ReadonlyArray<number>> => {
    const bands = countOf(options.bands, Analysis.bands)
    return Option.map(heardAt(cut, listening, moment), ({ heard, frame }) => {
      const merged = Analysis.merged(heard, frame, bands)
      if (options.relative !== true) return merged
      // Each band as loud as the whole would be if every band were as loud as it, on the level's range.
      // Silence stays silence: it's lifted by nothing.
      const whole = 10 * Math.log10(bands)
      return merged.map((db) => (db <= Analysis.floor ? 0 : Analysis.relative(db + whole, heard.level)))
    })
  },
)

/**
 * A slice of a waveform: its lowest and highest sample, from −1 to 1.
 *
 * @category listening
 */
export const Slice = Schema.Struct({
  min: Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
  max: Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
})
export type Slice = typeof Slice.Type

/**
 * What's listened to as a waveform: the `over` that ends with the frame the moment falls in, in
 * `points` slices, oldest first, each its lowest and highest sample, the middle of both ears, so a
 * sound played in the middle is as it is. Kept a millisecond at a time: a slice shorter than one
 * gives the millisecond it's in. What's before the film's start is silence. `None` as `Cut.level`
 * is. `points` is rounded and held at 1 or more, as `Array.makeBy` holds its length; an `over` that
 * isn't a finite Duration above 0 is a defect that says what it takes.
 *
 * ```ts
 * import { Option, Schema } from "effect"
 * import { Cut, Mix, Video } from "corte-video"
 *
 * // The last two seconds of a recording's sound, scrolling by.
 * export const Scope = Video.view({
 *   name: "Scope",
 *   props: Schema.Struct({ sound: Mix.Listening }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { sound } = h.props
 *     const slices = Cut.waveform(h.reads.cut, sound, h.reads.time.at, { over: "2 seconds", points: 200 })
 *     return h.group.row({ gap: 2, align: "center" }).children(
 *       ...Option.getOrElse(slices, () => []).map(({ min, max }) =>
 *         h.rect.geometry({ width: 4, height: 4 + 300 * (max - min) }).style({ fill: "#99EEFF" }),
 *       ),
 *     )
 *   },
 * })
 * ```
 *
 * @category listening
 */
export const waveform: {
  (
    listening: Listened,
    moment: Moment.Moment,
    options: { readonly over: Moment.Span; readonly points: number },
  ): (cut: Shape) => Option.Option<ReadonlyArray<Slice>>
  (
    cut: Shape,
    listening: Listened,
    moment: Moment.Moment,
    options: { readonly over: Moment.Span; readonly points: number },
  ): Option.Option<ReadonlyArray<Slice>>
} = Function.dual(
  4,
  (
    cut: Shape,
    listening: Listened,
    moment: Moment.Moment,
    options: { readonly over: Moment.Span; readonly points: number },
  ): Option.Option<ReadonlyArray<Slice>> => {
    const points = countOf(options.points, Number.MAX_SAFE_INTEGER)
    const over = Option.getOrUndefined(Span.parse(options.over))
    if (over === undefined || !Duration.isFinite(over) || !Duration.isPositive(over)) {
      throw new RangeError(`Cut.waveform reads over a finite Duration above 0: ${String(options.over)} isn't one`)
    }
    return Option.map(heardAt(cut, listening, moment), ({ heard }) => {
      const end = (frameEnd(moment, cut.fps) + 1) / Moment.flicksPerSecond
      const length = Duration.toSeconds(over)
      const slices = heard.waveform.length / 2
      return Array.from({ length: points }, (_, point) => {
        const from = end - length + (length * point) / points
        const to = end - length + (length * (point + 1)) / points
        const first = Math.floor(from * Analysis.slicesPerSecond)
        const last = Math.max(first + 1, Math.ceil(to * Analysis.slicesPerSecond))
        // What's kept of it, read slice by slice; what's outside, silence, once.
        const outside = first < 0 || last > slices
        let min = outside ? 0 : 1
        let max = outside ? 0 : -1
        for (let slice = Math.max(0, first); slice < Math.min(slices, last); slice++) {
          min = Math.min(min, Analysis.sampleFromByte(heard.waveform[2 * slice] ?? 128))
          max = Math.max(max, Analysis.sampleFromByte(heard.waveform[2 * slice + 1] ?? 128))
        }
        return { min, max }
      })
    })
  },
)

/**
 * An onset of what's listened to and the next one, as `Cut.BeatPosition`'s `from` and `to` are a
 * beat and the next. After the last there's no next, and no `to`: what's heard after a last hit is
 * the hit dying away, as long as it rings, not a span to the film's end. Count from `from` for what
 * follows a hit, `Video.since(now, onset.from)` in seconds; for how far to the next, check `to` first.
 *
 * @category listening
 */
export const Onset = Schema.Struct({ from: Moment.Moment, to: Schema.optionalKey(Moment.Moment) })
export type Onset = typeof Onset.Type

/**
 * The onset the moment falls after, and the next: one whose moment falls in the moment's frame is
 * the one, as a beat's line is, so a flash keyed to it is on the frame the hit is heard in. `None`
 * before the first, and as `Cut.level` is.
 *
 * An onset is a sharp rise across what's listened to's frequencies, found to 10 ms: SuperFlux (Böck
 * and Widmer, 2013), over the listening's `hz` when it has one, so a kick is an onset of the lows
 * and a hat isn't. It's found from the sound around it alone: one more than 20 dB under the loudest
 * of the second around it is lost in it, and what's added further away moves none. `corte listen`
 * lists them.
 *
 * ```ts
 * import { Option, Schema } from "effect"
 * import { Cut, Mix, Video } from "corte-video"
 *
 * // White for an eighth of a second from every kick.
 * export const Flash = Video.view({
 *   name: "Flash",
 *   props: Schema.Struct({ kick: Mix.Listening }),
 *   reads: { time: Video.Time, cut: Cut.Cut },
 *   view: (h) => {
 *     const { kick } = h.props
 *     const now = h.reads.time
 *     const lit = Option.exists(Cut.onset(h.reads.cut, kick, now.at), (onset) =>
 *       Video.within(now, { start: onset.from, length: "0.125 seconds" }),
 *     )
 *     return h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: lit ? "#FFFFFF" : "#000000" })
 *   },
 * })
 * ```
 *
 * @category listening
 */
export const onset: {
  (listening: Listened, moment: Moment.Moment): (cut: Shape) => Option.Option<Onset>
  (cut: Shape, listening: Listened, moment: Moment.Moment): Option.Option<Onset>
} = Function.dual(3, (cut: Shape, listening: Listened, moment: Moment.Moment): Option.Option<Onset> =>
  Option.flatMap(heardAt(cut, listening, moment), ({ heard }) => {
    const by = frameEnd(moment, cut.fps)
    const { onsets } = heard
    let last = -1
    for (let index = 0; index < onsets.length && (onsets[index]?.flicks ?? Infinity) <= by; index++) last = index
    const from = onsets[last]
    if (from === undefined) return Option.none()
    const to = onsets[last + 1]
    return Option.some(to === undefined ? { from } : { from, to })
  }),
)
