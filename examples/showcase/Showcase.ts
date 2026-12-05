import { UiSchema } from "effect/ui"
import { Effect, Schema } from "effect"
import { FrameIndex, type Spec } from "corte/Composition"
import { Assets, Composition, Replay, Scene, Video, VideoUI } from "corte"
import { assets } from "../hello-video/settings.ts"

export const video = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 300,
} satisfies typeof Spec.Encoded)
const Wave = Assets.image("Wave", new URL("./assets/wave.png", import.meta.url))

const Title = Scene.PlainText.check(Schema.isMinLength(1))
/** What edits change: the title. The frame is the renderer's, so it comes in as a prop. */
const ShowcaseModel = Schema.Struct({ title: Title })
const ShowcaseProps = Schema.Struct({ frame: FrameIndex, initialModel: ShowcaseModel })
const ShowcaseMessage = UiSchema.TaggedEnum({ UpdatedTitle: { title: Title } })

const Showcase = Video.component({
  name: "Showcase",
  props: ShowcaseProps,
  model: ShowcaseModel,
  message: ShowcaseMessage,
}).make({
  init: ({ props }) => props.initialModel,
  update: { UpdatedTitle: ($, { title }) => $.evolve({ title }) },
  view: (h, { title }) => {
    const { frame } = h.props
    const time = frame / video.fps
    const enter = 1 - (1 - Math.min(1, time / 1.2)) ** 3
    const drift = Math.sin((time * Math.PI) / 2) * 12
    const progress = (frame + 1) / video.durationInFrames
    const counter = String(frame + 1).padStart(3, "0")

    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: video.width, height: video.height, radius: 0 }).style({ fill: "#0B121D" }),
      h.label
        .geometry({ x: 144, y: 219 })
        .style({ fontSize: 28, fill: "#89EAC6", opacity: 1 })
        .children("01  /  CORTE"),
      h.image.source(Wave).geometry({ x: 1094, y: 193 + drift, width: 682, height: 682 }),
      h.group.translateBy({ x: 144, y: (1 - enter) * 38 }).children(
        h.label
          .geometry({ x: 0, y: 515 })
          .style({ fontSize: 88, fill: "#ECF7F4", opacity: 0.3 + enter * 0.7 })
          .children(title),
        h.label
          .geometry({ x: 0, y: 587 })
          .style({ fontSize: 34, fill: "#A6BAC3", opacity: enter })
          .children("Programmatic video in TypeScript."),
      ),
      h.rect.geometry({ x: 144, y: 911, width: 1632, height: 4, radius: 2 }).style({ fill: "#263743" }),
      h.rect.geometry({ x: 144, y: 911, width: 1632 * progress, height: 4, radius: 2 }).style({ fill: "#89EAC6" }),
      h.label
        .geometry({ x: 144, y: 976 })
        .style({ fontSize: 24, fill: "#A6BAC3", opacity: 1 })
        .children("NATIVE RENDER PIPELINE"),
      h.label
        .geometry({ x: 1570, y: 976 })
        .style({ fontSize: 24, fill: "#A6BAC3", opacity: 1 })
        .children(`FRAME ${counter} / ${video.durationInFrames}`),
    )
  },
})

/** What `--input` gives the film: its title, and the edits to it, each from a frame on. */
const Input = Schema.Struct({
  title: Title.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Built with Effect"))),
  titleEdits: Schema.Array(
    Schema.Struct({ frame: FrameIndex.check(Schema.isLessThan(video.durationInFrames)), title: Title }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([{ frame: 150, title: "Rendered natively" }]))),
})

/** The showcase's files, for a benchmark that reads them itself. */
export const files = { fonts: assets.fonts, images: [Wave] }

export const prepare = Effect.fn("Showcase.prepare")(function* ({ title, titleEdits }: typeof Input.Type) {
  const initialProps = Object.freeze({ frame: FrameIndex.make(0), initialModel: Object.freeze({ title }) })
  const modelAt = Replay.prepare({
    component: Showcase,
    initialProps,
    events: titleEdits.map(({ frame, title }) => ({ frame, message: ShowcaseMessage.UpdatedTitle({ title }) })),
  })
  return (frame: FrameIndex) =>
    modelAt(frame).pipe(
      Effect.flatMap((model) => VideoUI.prerender(Showcase, { frame, initialModel: model }, video)),
      Effect.map(({ scene }) => scene),
    )
})

export default Composition.entry(Composition.make({ video, props: Input, assets: files, prepare }))
