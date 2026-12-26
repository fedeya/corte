import * as Placement from "./play-time.ts"
import * as PlaybackId from "./playback-id.ts"
import * as Duration from "effect/Duration"
import * as Schema from "effect/Schema"
import * as Moment from "../moment.ts"
import { framesBefore } from "../time/frames.ts"

// A clip of a video placed in film time, and the video's time it shows at a frame: one mapping
// that its picture and its sound both follow. Here, apart from `Footage`, so `h.video` reads it
// without the timeline.

/**
 * The slowest and fastest a clip plays: a tenth of its speed to ten times it.
 */
export const rates = { minimum: 0.1, maximum: 10 } as const

const validRange = ({ from, to }: { readonly from: Duration.Duration; readonly to: Duration.Duration }) =>
  (Duration.isFinite(from) && !Duration.isNegative(from) && Duration.isFinite(to) && Duration.isLessThan(from, to)) ||
  "A clip needs finite source times with 0 <= from < to. The out point is exclusive."

// A struct normally discards unknown properties. Reject the other branch's
// discriminator before stripping extras such as a live placement's stop effect.
const exclusive = <const Fields extends Schema.Struct.Fields>(fields: Fields, absent: "loop" | "end") =>
  Schema.Struct<Fields>({ ...fields, [absent]: Schema.optionalKey(Schema.Never) })

/**
 * A clip of a video in the film, as `Footage.play` placed it: the video, by its name, where the
 * clip starts and is placed to end in the film, its source interval, and how many of
 * the video's seconds it plays a film second.
 */
export const Placed = exclusive(
  {
    /** The name of the video, as `Assets.video` made it, or of the nest, as `Film.nest` named it. */
    video: Schema.String,
    /** The sound or nest placement in this cut, supplied by Footage.play. Keep it with the clip. */
    playback: Schema.optionalKey(PlaybackId.Picture),
    /** Where it starts in the film. */
    start: Moment.Moment,
    /** Where it's placed to end: `stop` doesn't move it. */
    end: Moment.Moment,
    /** The video's time at its start: its in point. */
    from: Schema.Duration,
    /** The exclusive source out point, even when length or the source duration supplied it. */
    to: Schema.Duration,
    /** The video's seconds it plays a film second: 1 as it was shot, 2 twice as fast. */
    rate: Schema.Finite.check(Schema.isBetween(rates)),
  },
  "loop",
).check(Schema.makeFilter(validRange), Schema.makeFilter(Placement.validEnd))
export type Placed = typeof Placed.Type

/**
 * A clip of a video going round, as `Footage.loop` started it: the video, by its name, where it
 * starts in the film, the part of the video it repeats, from `from` to `to`, and how many of the
 * video's seconds it plays a film second. It has no end: it goes on until its shot does.
 */
export const Looped = exclusive(
  {
    video: Schema.String,
    playback: Schema.optionalKey(PlaybackId.Picture),
    start: Moment.Moment,
    /** The video's time it starts each time round: its in point. */
    from: Schema.Duration,
    /** The video's time it goes back to `from` at: its out point. */
    to: Schema.Duration,
    rate: Schema.Finite.check(Schema.isBetween(rates)),
    loop: Schema.Literal(true),
  },
  "end",
).check(Schema.makeFilter(validRange))
export type Looped = typeof Looped.Type

/**
 * A clip of a video in the film, as `Footage.play` placed it or `Footage.loop` started it: a Schema,
 * for the props of the view that draws it with `h.video.clip(clip, h.reads.time)`. A shot returns
 * what `play` or `loop` returned, which is one.
 *
 * @category models
 */
export const Clip = Schema.Union([Placed, Looped])
export type Clip = typeof Clip.Type

type Clock = { readonly at: Moment.Moment; readonly fps: Moment.FrameRate }
export type Mapping = Pick<Placed, "start" | "from" | "rate"> | Looped

/** The first film frame touched by a clip shows its in point. The sound
 * check follows this mapping beyond a stop to detect a picture playing on. */
export const sourceTime = (clip: Mapping, now: Clock): number => {
  const from = Duration.toSeconds(clip.from)
  const first = Moment.fromFrameUnsafe(Moment.toFrame(clip.start, now.fps), now.fps).flicks
  const elapsed = Math.max(0, now.at.flicks - first) / Moment.flicksPerSecond
  const advanced = elapsed * clip.rate
  if (!("loop" in clip)) return from + advanced
  // Work in Duration's nanoseconds so a whole turn lands on the in point.
  const span = Math.round((Duration.toSeconds(clip.to) - from) * 1e9)
  return span > 0 ? from + (Math.round(advanced * 1e9) % span) / 1e9 : from
}

/** Hold the last representable instant before the exclusive source cut.
 * Film time rounds independently, so even two equal ends can hold different pictures. */
export const timeAt = (clip: Clip, now: Clock, vector = false): number => {
  const time = sourceTime(clip, now)
  if ("loop" in clip) return time
  const to = Duration.toSeconds(clip.to)
  const last = vector ? (Math.ceil(to * now.fps - 1e-6) - 1) / now.fps : (Math.round(to * 1e9) - 1) / 1e9
  const held = Math.max(Duration.toSeconds(clip.from), last)
  return now.at.flicks >= clip.end.flicks ? held : Math.min(time, held)
}

/** Compare at the same precision as the source interval, including for NTSC rates. */
export const nestFrame = (time: number, fps: Moment.FrameRate, end: Moment.Moment): number => {
  const frames = Math.max(1, framesBefore(end, fps))
  const frame = Math.floor(time * fps)
  const following = Math.round(((frame + 1) / fps) * 1e9) <= Math.round(time * 1e9)
  return Math.min(frames - 1, Math.max(0, following ? frame + 1 : frame))
}
