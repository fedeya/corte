import { Effect, Schema } from "effect"
import { Animation, Assets, Easing, Film, Moment, Scene, Video } from "corte-video"
import { assets } from "../hello-video/settings.ts"

// A title beside a picture, over a bar that fills as the film goes: one shot, ten seconds long,
// whose title changes on the way.
//
//   bunx corte frame examples/showcase/Showcase.ts --at 5s --output out/showcase.png
//   bunx corte render examples/showcase/Showcase.ts --input '{"title":"Hello"}' --output out/showcase.mp4

const Wave = Assets.image("Wave", new URL("./assets/wave.png", import.meta.url))

const Title = Scene.PlainText.check(Schema.isMinLength(1))

const Showcase = Video.view({
  name: "Showcase",
  props: Schema.Struct({
    title: Title,
    /** The titles that replace it, each from its moment on, earlier first. */
    edits: Schema.Array(Schema.Struct({ at: Moment.Moment, title: Title })),
  }),
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // The last edit made by now, or the title the film started with.
    const title =
      h.props.edits.filter((edit) => Moment.isGreaterThanOrEqualTo(now.at, edit.at)).at(-1)?.title ?? h.props.title
    const enter = Animation.progress(now, { length: "1.2 seconds" }, { easing: Easing.easeOut })
    // Up and down once every four seconds.
    const drift = Math.sin(now.age * (Math.PI / 2)) * 12
    // The counter shows frames, so the bar counts them too: this one of the shot's, full on the last.
    const frame = Video.frame(now) + 1
    const frames = Math.round((now.age + now.remaining) * now.fps)
    const progress = frame / frames
    const counter = String(frame).padStart(3, "0")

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
                h.label.style({ fontSize: 24, fill: "#A6BAC3" }).children(`FRAME ${counter} / ${frames}`),
              ),
          ),
      )
  },
})

/** What `--input` gives the film: its title, and the edits to it, each from a time into the shot on. */
export const Input = Schema.Struct({
  title: Title.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Built with Effect"))),
  titleEdits: Schema.Array(Schema.Struct({ at: Schema.DurationFromString, title: Title })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([{ at: "5 seconds", title: "Rendered natively" }])),
  ),
})

export const video = { width: 1920, height: 1080, fps: 30 }

/** The showcase's files, for a program that draws its frames itself. */
export const files = { fonts: assets.fonts, images: [Wave] }

/** The showcase's shot, ten seconds long. A film that plays it more than once gives each a `key`. */
export const shot = ({ title, titleEdits }: typeof Input.Type, options?: { readonly key: string }) =>
  Film.shot(
    Showcase,
    Effect.gen(function* () {
      const start = yield* Film.now
      yield* Effect.sleep("10 seconds")
      // Edits at one moment keep the order they were made in: the sort is stable.
      const edits = titleEdits
        .map((edit) => ({ at: Moment.add(start, edit.at), title: edit.title }))
        .sort((a, b) => Moment.Order(a.at, b.at))
      return { title, edits }
    }),
    options,
  )

export default Film.make({ video, props: Input, assets: files, timeline: shot }).pipe(Film.entry)
