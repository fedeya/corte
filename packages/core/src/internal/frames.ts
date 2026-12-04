import * as Moment from "../moment.ts"

// Where moments fall among a film's frames. A frame shows what happens in it: a shot, a window or a
// beat is on the frame its moment falls in, `Moment.toFrame`, and what ends at a moment is still on
// every frame that starts before it.

/** The frames that start before a moment: the first frame at or after it. */
export const framesBefore = (moment: Moment.Moment, fps: Moment.FrameRate) =>
  moment.flicks <= 0 ? 0 : Moment.toFrame(Moment.fromFlicksUnsafe(moment.flicks - 1), fps) + 1

/** The last flick of the frame a moment falls in: what happens by then is on that frame. */
export const frameEnd = (moment: Moment.Moment, fps: Moment.FrameRate) =>
  Moment.fromFrameUnsafe(Moment.toFrame(moment, fps) + 1, fps).flicks - 1

/**
 * How close to a beat or bar line a moment is on it: a microsecond, under a sample at any rate.
 * Sleeping whole beats from a line lands within it, as the film's clock counts nanoseconds and a
 * line falls between them.
 */
export const onLine = Moment.flicksPerSecond / 1_000_000
