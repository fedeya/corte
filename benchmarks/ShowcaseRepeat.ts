import { Effect, type Schema } from "effect"
import showcase, { files, prepare } from "../examples/showcase/Showcase.ts"
import { entry, FrameIndex, make } from "corte/Composition"

const { video } = showcase

export default entry(
  make({
    video: { ...video, durationInFrames: video.durationInFrames * 3 },
    props: showcase.props,
    assets: files,
    prepare: (props: Schema.Schema.Type<typeof showcase.props>) =>
      prepare(props).pipe(
        Effect.map((sceneAt) => (frame: FrameIndex) => sceneAt(FrameIndex.make(frame % video.durationInFrames))),
      ),
  }),
)
