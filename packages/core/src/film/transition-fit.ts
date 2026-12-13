import * as Duration from "effect/Duration"
import type * as Cut from "../cut.ts"
import * as Moment from "../moment.ts"
import { endFrame } from "../time/frames.ts"
import { NothingToTransitionFromError, TransitionTooLongError } from "./errors.ts"
import type { Shot, Transition } from "./timing.ts"

type Span = Pick<Shot, "key" | "start" | "end" | "transition">

// A shot covers half its own entrance and half the next shot's entrance.
// Frame counts need a frame rate, so only durations participate here.
const half = (transition: Transition | undefined) =>
  transition === undefined || !Duration.isDuration(transition.over)
    ? Duration.zero
    : Duration.divideUnsafe(transition.over, 2)

export const inTime = (shot: Span, next: Span | undefined, first: boolean) => {
  if (first && shot.transition !== undefined) return new NothingToTransitionFromError({ key: shot.key })
  const entering = half(shot.transition)
  const leaving = half(next?.transition)
  const length = Moment.distance(shot.start, shot.end)
  if (!Duration.isGreaterThan(Duration.sum(entering, leaving), length)) return undefined
  return new TransitionTooLongError({
    key: shot.key,
    length,
    entering,
    leaving,
    ...(next === undefined || Duration.isZero(leaving) ? {} : { next: next.key }),
  })
}

// A transition has to fit the picture even when the shot starts between samples.
// Check a frame-counted edit at layout, others when a film puts them on frames.
export const onFrames = (shots: ReadonlyArray<Cut.Shot>, fps: Moment.FrameRate) => {
  const share = (over: Transition["over"] | undefined, incoming: boolean) =>
    over === undefined
      ? Duration.zero
      : Duration.isDuration(over)
        ? Duration.divideUnsafe(over, 2)
        : Duration.seconds((incoming ? Math.ceil(over.frames / 2) : Math.floor(over.frames / 2)) / fps)
  for (const [index, shot] of shots.entries()) {
    const next = shots[index + 1]
    const entering = shot.transition
    const leaving = next?.transition
    const enteredUntil = entering === undefined ? shot.startFrame : endFrame(entering)
    const leavingFrom = leaving === undefined ? endFrame(shot) : leaving.startFrame
    if (
      enteredUntil > leavingFrom ||
      (leaving !== undefined &&
        !Duration.isDuration(leaving.over) &&
        Math.floor(leaving.over.frames / 2) > shot.durationInFrames)
    ) {
      return new TransitionTooLongError({
        key: shot.key,
        length: Duration.seconds(shot.durationInFrames / fps),
        entering: share(entering?.over, true),
        leaving: share(leaving?.over, false),
        ...(next?.transition === undefined ? {} : { next: next.key }),
      })
    }
  }
  return undefined
}
