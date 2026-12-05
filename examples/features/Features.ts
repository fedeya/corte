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
  h.label
    .geometry({ x: 0, y: 0 })
    .style({ fontSize: 20, fill: ink, box: { fill, padding: { x: 12, y: 5 }, radius: 8 } })
    .children(word)

const Tour = Video.view({
  name: "FeatureTour",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const enter = Animation.spring({ frame, fps: video.fps, damping: 12 })
    const draw = Animation.progress(frame, 20, 60, "easeInOut")
    const length = 620
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: video.width, height: video.height }).style({ fill: ink }),
      // A stack centered on x = 640: a title, a line under it, and a row of chips.
      h.stack
        .gap(14)
        .align("center")
        .translateBy({ x: 640, y: 36 })
        .transform({ scale: enter, origin: { x: 0, y: 60 } })
        .children(
          h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 60, fill: paper }).children("Nothing measured."),
          h.label
            .geometry({ x: 0, y: 0 })
            .style({ fontSize: 24, fill: lilac })
            .children("Text wraps, boxes fit, stacks stack."),
          h.stack
            .row()
            .gap(10)
            .children(Chip(h, "stack", lime), Chip(h, "wrap", solar), Chip(h, "badge", lilac)),
        ),
      // Wrapped text in a box that grows upward from its baseline.
      h.label
        .geometry({ x: 60, y: 420 })
        .style({
          fontSize: 28,
          fill: paper,
          maxWidth: 380,
          baseline: "last",
          lineHeight: 1.3,
          box: { fill: "#24213A", padding: 18, radius: 14 },
        })
        .children(
          "A caption long enough to wrap, with ",
          h.span.style({ fill: lime }).children("a styled word"),
          " inside it.",
        ),
      // A blurred glow, a card with a shadow, and light blended over it.
      h.group.blur(18).children(h.ellipse.geometry({ cx: 640, cy: 360, rx: 90, ry: 90 }).style({ fill: violet })),
      h.group
        .shadow({ x: 0, y: 14, blur: 12, color: "#000000", opacity: 0.6 })
        .children(h.rect.geometry({ x: 560, y: 290, width: 160, height: 140, radius: 18 }).style({ fill: paper })),
      h.group
        .blend("multiply")
        .children(h.ellipse.geometry({ cx: 680, cy: 330, rx: 60, ry: 60 }).style({ fill: orange })),
      // A picture that fades out to the right through a mask.
      h.group.children(
        h.mask(
          h.rect.geometry({ x: 60, y: 480, width: 380, height: 200 }).style({
            fill: Scene.Gradient.Linear({
              from: { x: 60, y: 0 },
              to: { x: 440, y: 0 },
              stops: [
                { offset: 0.4, color: "#FFFFFF" },
                { offset: 1, color: "#FFFFFF", opacity: 0 },
              ],
            }),
          }),
        ),
        h.image.source(Wave).geometry({ x: 60, y: 480, width: 380, height: 200 }).style({ fit: "cover" }),
      ),
      // A line that draws itself, with a dash as long as the curve.
      h.path
        .geometry({ d: "M 500 650 C 600 470 760 470 860 650" })
        .style({
          stroke: { color: lime, width: 8, cap: "round", dash: [length, length], dashOffset: length * (1 - draw) },
        }),
      // A video clip, played from its start, inside a rounded clip.
      h.group.clip({ x: 880, y: 460, width: 340, height: 200, radius: 16 }).children(
        h.video
          .source(Bars)
          .time(frame / video.fps)
          .geometry({ x: 880, y: 460, width: 340, height: 200 })
          .style({ fit: "cover" }),
      ),
      // A layer with an eighth of the frame's pixels across, as squares from the frame's corner: the
      // ball rolls over them, and the clip around them stays sharp. The card's edges are on the grid.
      h.layer
        .resolution(1 / 8)
        .pixelated()
        .clip({ x: 896, y: 168, width: 320, height: 224, radius: 16 })
        .children(
          h.rect.geometry({ x: 896, y: 168, width: 320, height: 224 }).style({ fill: "#24213A" }),
          h.label
            .geometry({ x: 1056, y: 300 })
            .style({ fontSize: 64, fill: lilac, anchor: "middle" })
            .children("pixels"),
          h.ellipse
            .geometry({ cx: 936 + 240 * Animation.progress(frame, 0, 120, "easeInOut"), cy: 350, rx: 26, ry: 26 })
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
