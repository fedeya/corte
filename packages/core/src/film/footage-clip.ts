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
 * the video's seconds it plays a film second. A Schema, for the props of the view that draws it.
 *
 * @category models
 */
export const Clip = Schema.Struct({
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
export type Clip = typeof Clip.Type

/**
 * The video's time, in seconds, a clip shows on the frame `now` is at. A frame shows what happens
 * in it: the frame its start falls in shows its in point, and each frame after shows the video `rate`
 * frames on, so what's at a whole frame of the video is seen on the frame it's heard in. Before its
 * start, its first frame; past its end, its last, held. Its frames are the video's at the film's
 * rate, as a clip is decoded, so its last is the last of those before its out point.
 */
export const timeAt = (clip: Clip, now: { readonly at: Moment.Moment; readonly fps: Moment.FrameRate }): number => {
  const { start, end, rate } = clip
  const from = Duration.toSeconds(clip.from)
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
