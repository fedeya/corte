import { Schema } from "effect"
import { Audio, Captions, Composition, Sequence, Video, VideoUI } from "corte"
import { soundtrack } from "./cuts-score.ts"
import { fps, segments } from "./cuts-timeline.ts"
import {
  assets,
  FinalePicture,
  IntroPicture,
  scenes,
  segmentCues,
  SegmentPicture,
  speakerColor,
  StormPicture,
} from "./EveryCut.ts"

// Every Cut, upright for Reels and Shorts: the same film, frame for frame, in the middle of the
// phone over a blurred copy of itself, the feature named above it and every line big below it.

const width = 1080
const height = 1920
const night = "#0E0C18"
const ink = "#141222"
const white = "#FFFAED"
const lime = "#DCFF47"
const red = "#FF4B3A"
const muted = "#8E86A3"
const mono = "JetBrains Mono"

// The film at the phone's width, and centered on its height.
const fit = width / 1920
const top = (height - 1080 * fit) / 2
// Behind it, the same film tall enough to fill the phone.
const cover = height / 1080

const Name = Schema.Union([Schema.Literals(["intro", "storm", "finale"]), Schema.Int])

const Upright = Video.view({
  name: "Upright",
  props: Schema.Struct({ scene: Name, cues: Audio.Cues }),
  reads: { time: Video.Time },
  view: (h, { scene, cues }) => {
    const { frame } = h.reads.time
    const picture =
      scene === "intro"
        ? IntroPicture(h, frame)
        : scene === "storm"
          ? StormPicture(h, frame)
          : scene === "finale"
            ? FinalePicture(h, frame)
            : SegmentPicture(h, frame, scene, cues)
    const heading =
      scene === "intro"
        ? "the feature reel"
        : scene === "storm"
          ? "cuts: Infinity"
          : scene === "finale"
            ? "$ bun add corte"
            : (segments[scene]?.title ?? "")
    const reached = typeof scene === "number" ? scene + 1 : scene === "intro" ? 0 : segments.length
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night }),
      h.group
        .translateBy({ x: (width - 1920 * cover) / 2, y: 0 })
        .transform({ scale: cover, origin: { x: 0, y: 0 } })
        .blur(24)
        .brightness(0.4)
        .children(picture),
      // The film's own frame, and nothing a picture draws past its edges.
      h.group
        .translateBy({ x: 0, y: top })
        .transform({ scale: fit, origin: { x: 0, y: 0 } })
        .shadow({ x: 0, y: 30, blur: 40, color: "#000000", opacity: 0.6 })
        .children(h.group.clip({ x: 0, y: 0, width: 1920, height: 1080 }).children(picture)),
      h.label
        .geometry({ x: width / 2, y: 330 })
        .style({ fontSize: 150, fill: white, anchor: "middle" })
        .children("corte", h.span.style({ fill: red }).children(".")),
      h.label
        .geometry({ x: width / 2, y: 470 })
        .style({
          fontSize: 52,
          fill: scene === "finale" ? ink : white,
          family: scene === "finale" ? mono : "Inter",
          anchor: "middle",
          ...(scene === "finale" ? { box: { fill: lime, padding: { x: 28, y: 12 }, radius: 999 } } : {}),
        })
        .children(
          ...(typeof scene === "number"
            ? [
                h.span
                  .style({
                    fontSize: 34,
                    fill: white,
                    family: mono,
                    box: { fill: red, padding: { x: 12, y: 6 }, radius: 8 },
                  })
                  .children(`${scene + 1}/${segments.length}`),
                "  ",
              ]
            : []),
          heading,
        ),
      // How far into the reel: a dot for every feature, filled up to the one playing.
      ...segments.map((_, dot) =>
        h.ellipse
          .geometry({ cx: width / 2 + (dot - (segments.length - 1) / 2) * 56, cy: 1760, rx: 14, ry: 14 })
          .style({ fill: dot < reached ? red : night, stroke: { color: dot < reached ? red : muted, width: 4 } }),
      ),
    )
  },
})

// The lines below the picture, bigger than on a landscape screen, the speaker named over them.
const UprightCaption = Video.view({
  name: "UprightCaption",
  props: Schema.Struct({ caption: Captions.Active }),
  view: (h, { caption }) => {
    const speaker = caption.speaker ?? ""
    const pop = Math.min(1, caption.age / 6)
    return h.group
      .opacity(pop)
      .translateBy({ x: 0, y: 24 * (1 - pop) })
      .children(
        h.label
          .geometry({ x: width / 2, y: 1405 })
          .style({
            fontSize: 26,
            fill: ink,
            family: mono,
            anchor: "middle",
            box: { fill: speakerColor.get(speaker) ?? "#CCB7FF", padding: { x: 16, y: 8 }, radius: 10 },
          })
          .children(speaker),
        h.label
          .geometry({ x: width / 2, y: 1500 })
          .style({
            fontSize: 56,
            fill: white,
            anchor: "middle",
            maxWidth: 920,
            lineHeight: 1.15,
            box: { fill: night, padding: { x: 26, y: 18 }, radius: 18 },
          })
          .children(caption.text),
      )
  },
})

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    audio: soundtrack,
    captions: { lingerFrames: 6, draw: VideoUI.overlay(UprightCaption, (caption) => ({ caption })) },
    assets,
    scenes: scenes((scene) =>
      VideoUI.shot(Upright, (_, at) => ({ scene, cues: typeof scene === "number" ? segmentCues(scene, at) : {} })),
    ),
  }),
)
