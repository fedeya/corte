import { Effect } from "effect"
import { Animation, Assets, Composition, Film, Scene, Video } from "corte"
import { inter } from "../hello-video/settings.ts"

// A tour of what corte draws without measuring: wrapped text, stacks, effects, masks, a dashed
// line that draws itself, a video clip, and a layer drawn with big pixels, over 120 frames.

const video = { width: 1280, height: 720, fps: 30 }
const ink = "#141222"
const paper = "#FFFAED"
const lime = "#DCFF47"
const lilac = "#CCB7FF"
const orange = "#FF6443"
const solar = "#FFD048"
const violet = "#5B3DD5"
const Wave = Assets.image("Wave", new URL("../showcase/assets/wave.png", import.meta.url))
const Bars = Assets.video("Bars", new URL("./assets/bars.mp4", import.meta.url))

const Chip = (h: Video.H, word: string, fill: string) =>
  h.group
    .overlap({ padding: { x: 12, y: 5 } })
    .style({ fill, radius: 8 })
    .children(h.label.style({ fontSize: 20, fill: ink }).children(word))

const Tour = Video.view({
  name: "FeatureTour",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const enter = Animation.spring({ frame, fps: video.fps, damping: 12 })
    const draw = Animation.progress(frame, 20, 60, "easeInOut")
    const length = 620
    return h.group(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: video.width, height: video.height }).style({ fill: ink }),
      // A stack centered on x = 640: a title, a line under it, and a row of chips.
      h.group
        .column({ gap: 14, align: "center" })
        .geometry({ at: { x: 640, y: 36 }, anchor: { x: "center", y: "start" } })
        .style({ transform: { scale: enter, origin: { x: "center", y: 60 } } })
        .children(
          h.label.style({ fontSize: 60, fill: paper }).children("Nothing measured."),
          h.label.style({ fontSize: 24, fill: lilac }).children("Text wraps, boxes fit, stacks stack."),
          h.group.row({ gap: 10 }).children(Chip(h, "stack", lime), Chip(h, "wrap", solar), Chip(h, "badge", lilac)),
        ),
      // Wrapped text in a box that grows upward from its baseline.
      h.group
        .geometry({ at: { x: 42, y: 420 }, anchor: { y: "lastBaseline" } })
        .overlap({ padding: 18 })
        .style({ fill: "#24213A", radius: 14 })
        .children(
          h.label
            .geometry({ maxWidth: 380 })
            .style({ fontSize: 28, fill: paper, lineHeight: 1.3 })
            .children(
              "A caption long enough to wrap, with ",
              h.span.style({ fill: lime }).children("a styled word"),
              " inside it.",
            ),
        ),
      // A blurred glow, a card with a shadow, and light blended over it.
      h.group
        .style({ blur: 18 })
        .children(
          h.ellipse
            .geometry({ at: { x: 640, y: 360 }, anchor: "center", width: 180, height: 180 })
            .style({ fill: violet }),
        ),
      h.group
        .style({ shadow: { x: 0, y: 14, blur: 12, color: "#000000", opacity: 0.6 } })
        .children(
          h.rect.geometry({ at: { x: 560, y: 290 }, width: 160, height: 140 }).style({ fill: paper, radius: 18 }),
        ),
      h.group
        .style({ blend: "multiply" })
        .children(
          h.ellipse
            .geometry({ at: { x: 680, y: 330 }, anchor: "center", width: 120, height: 120 })
            .style({ fill: orange }),
        ),
      // A picture that fades out to the right through a mask.
      h.group(
        h.mask(
          h.rect.geometry({ at: { x: 60, y: 480 }, width: 380, height: 200 }).style({
            fill: Scene.Gradient.Linear({
              from: { x: 0, y: -480 },
              to: { x: 380, y: -480 },
              stops: [
                { offset: 0.4, color: "#FFFFFF" },
                { offset: 1, color: "#FFFFFF", opacity: 0 },
              ],
            }),
          }),
        ),
        h.image
          .source(Wave)
          .geometry({ at: { x: 60, y: 480 }, width: 380, height: 200 })
          .style({ fit: "cover" }),
      ),
      // A line that draws itself, with a dash as long as the curve.
      h.path
        .d("M 500 650 C 600 470 760 470 860 650")
        .style({
          stroke: { color: lime, width: 8, cap: "round", dash: [length, length], dashOffset: length * (1 - draw) },
        }),
      // A video clip, played from its start, inside a rounded clip.
      h.group.style({ clip: { x: 880, y: 460, width: 340, height: 200, radius: 16 } }).children(
        h.video
          .source(Bars)
          .time(frame / video.fps)
          .geometry({ at: { x: 880, y: 460 }, width: 340, height: 200 })
          .style({ fit: "cover" }),
      ),
      // A layer with an eighth of the frame's pixels across, as squares from the frame's corner: the
      // ball rolls over them, and the clip around them stays sharp. The card's edges are on the grid.
      h.layer
        .style({
          resolution: 1 / 8,
          sampling: "pixelated",
          clip: { x: 896, y: 168, width: 320, height: 224, radius: 16 },
        })
        .children(
          h.rect.geometry({ at: { x: 896, y: 168 }, width: 320, height: 224 }).style({ fill: "#24213A" }),
          h.label
            .geometry({ at: { x: 1056, y: 300 }, anchor: { x: "center", y: "baseline" } })
            .style({ fontSize: 64, fill: lilac, textAlign: "center" })
            .children("pixels"),
          h.ellipse
            .geometry({
              at: { x: 936 + 240 * Animation.progress(frame, 0, 120, "easeInOut"), y: 350 },
              anchor: "center",
              width: 52,
              height: 52,
            })
            .style({ fill: lime }),
        ),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video,
    assets: { fonts: [Assets.font("Inter", inter)], images: [Wave], videos: [Bars] },
    timeline: () => Film.shot(Tour, Effect.void, { length: "4 seconds" }),
  }),
)
