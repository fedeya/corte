import { Effect, Schema } from "effect"
import { FrameIndex, type Spec } from "corte-video/Composition"
import { Assets, Composition, Scene, Video, VideoUI } from "corte-video"
import { assets, titleAt } from "../hello-video/settings.ts"

export const video = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 300,
} satisfies typeof Spec.Encoded)
const Wave = Assets.image("Wave", new URL("./assets/wave.png", import.meta.url))

const Title = Scene.PlainText.check(Schema.isMinLength(1))
/** The frame is the renderer's, and the title the one at that frame, so both come in as props. */
const ShowcaseProps = Schema.Struct({ frame: FrameIndex, title: Title })

const Showcase = Video.view({
  name: "Showcase",
  props: ShowcaseProps,
  view: (h) => {
    const { frame, title } = h.props
    const time = frame / video.fps
    const enter = 1 - (1 - Math.min(1, time / 1.2)) ** 3
    const drift = Math.sin((time * Math.PI) / 2) * 12
    const progress = (frame + 1) / video.durationInFrames
    const counter = String(frame + 1).padStart(3, "0")

    // One padded frame in two bands: the words and the picture side by side, and the progress
    // under them. The words keep the kicker at their top and the title in their middle.
    return h.group
      .column({ gap: 36, padding: { x: 144, top: 160, bottom: 100 } })
      .style({ fill: "#0B121D" })
      .children(
        h.group
          .row({ align: "center" })
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.group.geometry({ width: "fill", height: "fill" }).children(
              h.label.style({ fontSize: 28, fill: "#89EAC6" }).children("01  /  CORTE"),
              h.group
                .column({ gap: 20 })
                .geometry({ align: { x: "start", y: "center" } })
                .style({ translate: { x: 0, y: (1 - enter) * 38 } })
                .children(
                  h.label.style({ fontSize: 88, fill: "#ECF7F4", opacity: 0.3 + enter * 0.7 }).children(title),
                  h.label
                    .style({ fontSize: 34, fill: "#A6BAC3", opacity: enter })
                    .children("Programmatic video in TypeScript."),
                ),
            ),
            h.image
              .source(Wave)
              .geometry({ width: 682, height: 682 })
              .style({ translate: { x: 0, y: drift } }),
          ),
        h.group
          .column({ gap: 40 })
          .geometry({ width: "fill" })
          .children(
            // The track, and how far along the film is, as a share of it.
            h.group
              .geometry({ width: "fill", height: 4 })
              .style({ fill: "#263743", radius: 2 })
              .children(
                h.rect.geometry({ width: `${progress * 100}%`, height: "fill" }).style({ fill: "#89EAC6", radius: 2 }),
              ),
            h.group
              .row({ justify: "between" })
              .geometry({ width: "fill" })
              .children(
                h.label.style({ fontSize: 24, fill: "#A6BAC3" }).children("NATIVE RENDER PIPELINE"),
                h.label
                  .style({ fontSize: 24, fill: "#A6BAC3" })
                  .children(`FRAME ${counter} / ${video.durationInFrames}`),
              ),
          ),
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
  const at = titleAt(title, titleEdits)
  return (frame: FrameIndex) =>
    VideoUI.prerender(Showcase, { frame, title: at(frame) }, video).pipe(Effect.map(({ scene }) => scene))
})

export default Composition.entry(Composition.make({ video, props: Input, assets: files, prepare }))
