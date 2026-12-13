import type * as Cut from "../cut.ts"
import * as Effect from "effect/Effect"
import type * as Types from "effect/Types"
import {
  FrameError,
  FrameIndex,
  OutsideShotError,
  type Prepared,
  UnknownNestError,
  UnknownShotError,
} from "./film-value.ts"
import { NestsId } from "./film-impl.ts"
import * as Moment from "../moment.ts"

export { contains, endFrame, framesBefore, shotAt } from "./frames.ts"

// Picking a shot of a prepared film by its key, and a frame in it, for the command, `Movie` and
// `Strip`. Not public: a film never needs it.

/**
 * The shot keyed `key`, or a `FrameError` that lists the shots there are, each with its view, and
 * the film's nests that have a shot keyed so. A key names one shot and nothing else does: a view's
 * name finds a shot only as its key, which it is by default.
 */
export const findShot = <E>(prepared: Prepared<E>, key: string) => {
  const shot = prepared.shots.find((candidate) => candidate.key === key)
  if (shot !== undefined) return Effect.succeed(shot)
  const nests = nestsOf(prepared).flatMap(([nest, { shots }]) =>
    shots.some((other) => other.key === key) ? [nest] : [],
  )
  return Effect.fail(
    new FrameError({
      reason: new UnknownShotError({
        asked: { _tag: "Key", key },
        shots: prepared.shots.map(({ key, view }) => ({ key, view })),
        ...(nests.length === 0 ? {} : { nests }),
      }),
    }),
  )
}

/** A film's nests, each by its name and as a film of its own. */
export const nestsOf = <E>(prepared: Prepared<E>): ReadonlyArray<readonly [string, Prepared<E>]> =>
  [...prepared.layout.nests.keys()].flatMap((name) => {
    const nest = prepared[NestsId].get(name)
    return nest === undefined ? [] : [[name, nest] as const]
  })

/** A film's nest named `name`, as a film of its own, or a `FrameError` that lists its nests. */
export const findNest = <E>(
  prepared: Prepared<E>,
  name: string,
): Effect.Effect<Prepared<E>, Types.NarrowReason<FrameError, "UnknownNestError">> => {
  const nests = prepared.layout.nests
  const nest = nests.has(name) ? prepared[NestsId].get(name) : undefined
  if (nest !== undefined) return Effect.succeed(nest)
  const reason = new UnknownNestError({ nest: name, available: [...nests.keys()] })
  return Effect.fail(Object.assign(new FrameError({ reason }), { reason }))
}

/**
 * A frame of `shot`, counted from its start, as a frame of the whole film. One past the
 * shot's end fails; when the number, counted from the film's start, is in the shot, the
 * error says which of its frames that is.
 */
export const globalFrame = (shot: Cut.Shot | undefined, frame: FrameIndex) => {
  if (shot === undefined) return Effect.succeed(frame)
  if (frame < shot.durationInFrames) return Effect.succeed(FrameIndex.make(shot.startFrame + frame))
  return Effect.fail(new FrameError({ reason: outsideShot(shot, frame) }))
}

/**
 * A frame `frame` outside `shot`, counted from its start, and the shot's frame it likely meant:
 * the one it names counted from the film's start, when that is in the shot.
 */
export const outsideShot = (
  shot: { readonly key: string; readonly startFrame: number; readonly durationInFrames: number },
  frame: number,
) => {
  const meant = frame - shot.startFrame
  return new OutsideShotError({
    key: shot.key,
    frame,
    durationInFrames: shot.durationInFrames,
    ...(Number.isSafeInteger(frame) && meant >= 0 && meant < shot.durationInFrames
      ? { meant: FrameIndex.make(meant) }
      : {}),
  })
}

/**
 * The frames an overlay is on, from `first` to the one past its last: from the frame its start falls
 * in to the one its end does, as a shot's are, so one its shot's Scope ends leaves on the frame its
 * cut shows on; one on at the film's end to the film's last frame, as the last shot is. None for one
 * on for no time, or that starts at the film's end or past it, and none when they're equal.
 */
export const overlayFrames = (
  overlay: { readonly start: Moment.Moment; readonly end: Moment.Moment },
  film: { readonly end: Moment.Moment; readonly fps: Moment.FrameRate; readonly durationInFrames: number },
) => {
  const first = Moment.toFrame(overlay.start, film.fps)
  if (!Moment.isLessThan(overlay.start, overlay.end) || !Moment.isLessThan(overlay.start, film.end)) {
    return { first, last: first }
  }
  const last = Moment.isLessThan(overlay.end, film.end) ? Moment.toFrame(overlay.end, film.fps) : film.durationInFrames
  return { first, last: Math.max(first, last) }
}
