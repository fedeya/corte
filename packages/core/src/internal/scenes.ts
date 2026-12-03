import * as Effect from "effect/Effect"
import { FrameError, FrameIndex, OutsideSceneError, type SceneSpan, UnknownSceneError } from "../composition.ts"

// Picking a named scene of a prepared composition, and a frame in it, for the command, `Movie` and
// `Strip`. Not public: a film never needs it.

/** The scene named `name`, or a `FrameError` that lists the ones there are. */
export const findScene = (scenes: ReadonlyArray<SceneSpan>, name: string) => {
  const scene = scenes.find((candidate) => candidate.name === name)
  return scene === undefined
    ? Effect.fail(
        new FrameError({
          reason: new UnknownSceneError({ scene: name, available: scenes.map((scene) => scene.name) }),
        }),
      )
    : Effect.succeed(scene)
}

/** A frame of `scene`, counted from its start, as a frame of the whole composition. */
export const globalFrame = (scene: SceneSpan | undefined, frame: FrameIndex) =>
  scene === undefined
    ? Effect.succeed(frame)
    : frame >= scene.durationInFrames
      ? Effect.fail(
          new FrameError({
            reason: new OutsideSceneError({ scene: scene.name, frame, durationInFrames: scene.durationInFrames }),
          }),
        )
      : Effect.succeed(FrameIndex.make(scene.startFrame + frame))
