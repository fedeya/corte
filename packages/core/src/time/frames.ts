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

type Span = { readonly startFrame: number; readonly durationInFrames: number }

/** The first frame past a shot or transition. */
export const endFrame = (span: Span) => span.startFrame + span.durationInFrames

/** A shot or transition's frames, up to but excluding the last bound, as a view's clock takes them. */
export const bounds = (span: Span) => ({ first: span.startFrame, last: endFrame(span) })

/** Whether a shot or transition is on at a frame. */
export const contains = (span: Span, frame: number) => span.startFrame <= frame && frame < endFrame(span)

/** The shot that owns the frame, including when a transition blends it with its neighbour. */
export const shotAt = <S extends Span>(shots: ReadonlyArray<S>, frame: number) =>
  shots.find((shot) => contains(shot, frame))

/** Seek a track of ordered, non-overlapping overlays, even when frames are drawn out of order. */
export const spanAt = <A extends { readonly first: number; readonly last: number }>(
  track: ReadonlyArray<A>,
  frame: number,
): A | undefined => {
  let low = 0
  let high = track.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const span = track[mid]
    if (span === undefined || frame < span.first) high = mid
    else if (frame >= span.last) low = mid + 1
    else return span
  }
  return undefined
}
