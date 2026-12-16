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

/**
 * A clip of a video in the film, as `Footage.play` placed it: the video, by its name, where the
 * clip starts and is placed to end in the film, the video's time at its start, and how many of
 * the video's seconds it plays a film second.
 */
export const Placed = Schema.Struct({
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
  /** The video's seconds it plays a film second: 1 as it was shot, 2 twice as fast. */
  rate: Schema.Finite.check(Schema.isBetween(rates)),
})
export type Placed = typeof Placed.Type

/**
 * A clip of a video going round, as `Footage.loop` started it: the video, by its name, where it
 * starts in the film, the part of the video it repeats, from `from` to `to`, and how many of the
 * video's seconds it plays a film second. It has no end: it goes on until its shot does.
 */
export const Looped = Schema.Struct({
  video: Schema.String,
  playback: Schema.optionalKey(PlaybackId.Picture),
  start: Moment.Moment,
  /** The video's time it starts each time round: its in point. */
  from: Schema.Duration,
  /** The video's time it goes back to `from` at: its out point. */
  to: Schema.Duration,
  rate: Schema.Finite.check(Schema.isBetween(rates)),
  loop: Schema.Literal(true),
})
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

/**
 * The video's time, in seconds, a clip shows on the frame `now` is at. A frame shows what happens
 * in it: the frame its start falls in shows its in point, and each frame after shows the video `rate`
 * frames on, so what's at a whole frame of the video is seen on the frame it's heard in. Before its
 * start, its first frame; past its end, its last, held. Its frames are the video's at the film's
 * rate, as a clip is decoded, so its last is the last of those before its out point.
 */
export const timeAt = (clip: Clip, now: { readonly at: Moment.Moment; readonly fps: Moment.FrameRate }): number => {
  const from = Duration.toSeconds(clip.from)
  if ("loop" in clip) {
    // Round and round: from its in point, back to it at its out point, as long as its shot lasts.
    const first = Moment.fromFrameUnsafe(Moment.toFrame(clip.start, now.fps), now.fps).flicks
    const elapsed = Math.max(0, now.at.flicks - first) / Moment.flicksPerSecond
    const span = Duration.toSeconds(clip.to) - from
    return span > 0 ? from + ((elapsed * clip.rate) % span) : from
  }
  const { start, end, rate } = clip
  const to = from + ((end.flicks - start.flicks) / Moment.flicksPerSecond) * rate
  const first = Moment.fromFrameUnsafe(Moment.toFrame(start, now.fps), now.fps).flicks
  const elapsed = Math.max(0, now.at.flicks - first) / Moment.flicksPerSecond
  // A clip's frame is the one its time falls in, give or take a microsecond, as `frameAt` reads it.
  const last = Math.max(from, (Math.ceil(to * now.fps - 1e-6) - 1) / now.fps)
  return Math.min(from + elapsed * rate, last)
}

/**
 * The frame of a nest that ends at `end` its picture draws at its second `time`: the one that time
 * falls in, give or take a microsecond, held before its first and past its last.
 */
export const nestFrame = (time: number, fps: Moment.FrameRate, end: Moment.Moment): number => {
  const frames = Math.max(1, framesBefore(end, fps))
  return Math.min(frames - 1, Math.max(0, Math.floor(time * fps + 1e-6)))
}
