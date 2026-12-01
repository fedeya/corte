import { Effect } from "effect"
import showcase from "../examples/showcase/Showcase.ts"
import { FrameIndex, make } from "corte/Composition"

const { video, assets, prepare } = showcase.definition

export default make({
  video: { ...video, durationInFrames: video.durationInFrames * 3 },
  assets,
  prepare: (input) =>
    prepare(input).pipe(
      Effect.map((sceneAt) => (frame: FrameIndex) => sceneAt(FrameIndex.make(frame % video.durationInFrames))),
    ),
})
