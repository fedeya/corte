import * as Effect from "effect/Effect"
import {
  FrameError,
  FrameIndex,
  OutsideSceneError,
  type Prepared,
  type SceneSpan,
  UnknownNestError,
  UnknownSceneError,
} from "../composition.ts"
import { NestsId } from "./composition.ts"
import * as Moment from "../moment.ts"

// Picking a named scene of a prepared composition, and a frame in it, for the command, `Movie` and
// `Strip`. Not public: a film never needs it.

/**
 * The scene named `name`, or a `FrameError` that lists the ones there are, and the nests of a film
 * that have a scene of that name.
 */
export const findScene = <E>(prepared: Prepared<E>, name: string) => {
  const scene = prepared.scenes.find((candidate) => candidate.name === name)
  if (scene !== undefined) return Effect.succeed(scene)
  const nests = nestsOf(prepared).flatMap(([nest, { scenes }]) =>
    scenes.some((other) => other.name === name) ? [nest] : [],
  )
  return Effect.fail(
    new FrameError({
      reason: new UnknownSceneError({
        scene: name,
        available: prepared.scenes.map((scene) => scene.name),
        ...(nests.length === 0 ? {} : { nests }),
      }),
    }),
  )
}

/** A film's nests, each by its name and as a composition of its own: none for a composition that isn't a film. */
export const nestsOf = <E>(prepared: Prepared<E>): ReadonlyArray<readonly [string, Prepared<E>]> => [
  ...(prepared[NestsId]?.entries() ?? []),
]

/** A film's nest named `name`, as a composition of its own, or a `FrameError` that lists its nests. */
export const findNest = <E>(prepared: Prepared<E>, name: string): Effect.Effect<Prepared<E>, FrameError> => {
  const nests = prepared[NestsId]
  const nest = nests?.get(name)
  return nest === undefined
    ? Effect.fail(
        new FrameError({ reason: new UnknownNestError({ nest: name, available: [...(nests?.keys() ?? [])] }) }),
      )
    : Effect.succeed(nest)
}

/**
 * A frame of `scene`, counted from its start, as a frame of the whole composition. One past the
 * scene's end fails, saying where the number falls counted from the film's start, among `scenes`.
 */
export const globalFrame = (scene: SceneSpan | undefined, frame: FrameIndex, scenes: ReadonlyArray<SceneSpan>) => {
  if (scene === undefined) return Effect.succeed(frame)
  if (frame < scene.durationInFrames) return Effect.succeed(FrameIndex.make(scene.startFrame + frame))
  const there = scenes.find((other) => frame >= other.startFrame && frame < other.startFrame + other.durationInFrames)
  return Effect.fail(
    new FrameError({
      reason: new OutsideSceneError({
        scene: scene.name,
        frame,
        durationInFrames: scene.durationInFrames,
        ...(there === undefined ? {} : { film: { scene: there.name, frame: frame - there.startFrame } }),
      }),
    }),
  )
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
