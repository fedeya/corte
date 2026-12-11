import { Effect } from "effect"
import { Easing, Animation, Assets, Composition, Film, Scene, Video } from "corte-video"
import { inter } from "../hello-video/settings.ts"

// A tour of what corte draws without measuring: a title over a grid of what it does, wrapped text,
// effects, a layer drawn with big pixels, a mask, a dashed line that draws itself and a video clip,
// over four seconds.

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

/** A curve that runs past its end by `over` (0.3 is 30%) and rings back, settled by the window's end. */
const wobble = (over: number) => {
  const turn = (-5 * Math.PI) / Math.log(over)
  return Easing.sample((t) => 1 - Math.exp(-5 * t) * (Math.cos(turn * t) + (5 / turn) * Math.sin(turn * t)))
}
/** How the title arrives: a fifth past its size, and back. */
const pop = wobble(0.2)

const Chip = (h: Video.H, word: string, fill: string) =>
  h.group
    .overlap({ padding: { x: 12, y: 5 } })
    .style({ fill, radius: 8 })
    .children(h.label.style({ fontSize: 20, fill: ink }).children(word))

/** A cell of the tour's grid: as wide as its column, as tall as every other. */
const Cell = (h: Video.H) => h.group.geometry({ width: "fill", height: 214 })

const Tour = Video.view({
  name: "FeatureTour",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const enter = Animation.progress(now, { length: "0.83 seconds" }, { easing: pop })
    const draw = Animation.progress(now, { start: "0.7 seconds", length: "2 seconds" }, { easing: Easing.easeInOut })
    // The ball rolls across for as long as the shot lasts.
    const roll = Animation.progress(now, {}, { easing: Easing.easeInOut })
    const length = 620
    // A column down the frame: the title and its chips, then the features in a grid of three.
    return h.group
      .column({ gap: 28, align: "center", padding: { x: 40, top: 36, bottom: 40 } })
      .style({ fill: ink })
      .children(
        h.group
          .column({ gap: 14, align: "center" })
          .style({ transform: { scale: enter } })
          .children(
            h.label.style({ fontSize: 60, fill: paper }).children("Nothing measured."),
            h.label.style({ fontSize: 24, fill: lilac }).children("Text wraps, boxes fit, groups lay out."),
            h.group.row({ gap: 10 }).children(Chip(h, "row", lime), Chip(h, "wrap", solar), Chip(h, "badge", lilac)),
          ),
        h.group
          .grid({ columns: 3, gap: 24 })
          .geometry({ width: "fill" })
          .children(
            // Wrapped text in a box at the bottom of its cell, so it grows upward as it wraps.
            Cell(h).children(
              h.group
                .geometry({ align: { x: "start", y: "end" } })
                .overlap({ padding: 18 })
                .style({ fill: "#24213A", radius: 14 })
                .children(
                  h.label
                    .style({ fontSize: 28, fill: paper, lineHeight: 1.3 })
                    .children(
                      "A caption long enough to wrap, with ",
                      h.span.style({ fill: lime }).children("a styled word"),
                      " inside it.",
                    ),
                ),
            ),
            // A blurred glow, a card with a shadow, and light blended over it, each in the middle.
            Cell(h)
              .overlap({ align: "center" })
              .children(
                h.ellipse.geometry({ width: 180, height: 180 }).style({ fill: violet, blur: 18 }),
                h.rect
                  .geometry({ width: 160, height: 140 })
                  .style({
                    fill: paper,
                    radius: 18,
                    shadow: { x: 0, y: 14, blur: 12, color: "#000000", opacity: 0.6 },
                  }),
                h.ellipse
                  .geometry({ width: 120, height: 120 })
                  .style({ fill: orange, blend: "multiply", translate: { x: 40, y: -30 } }),
              ),
            // A layer with an eighth of the frame's pixels across, drawn as big squares: the ball
            // rolls over them, and the clip around them stays sharp.
            h.layer
              .geometry({ width: "fill", height: 214 })
              .style({
                fill: "#24213A",
                resolution: 1 / 8,
                sampling: "pixelated",
                clip: { x: 0, y: 0, width: "100%", height: "100%", radius: 16 },
              })
              .children(
                h.label.geometry({ align: "center" }).style({ fontSize: 64, fill: lilac }).children("pixels"),
                h.ellipse
                  .geometry({ at: { x: `${12 + 76 * roll}%`, y: "82%" }, anchor: "center", width: 52, height: 52 })
                  .style({ fill: lime }),
              ),
            // A picture that fades out to the right through a mask, its gradient in the mask's box.
            Cell(h).children(
              h.mask(
                h.rect.geometry({ width: "fill", height: "fill" }).style({
                  fill: Scene.Gradient.Linear({
                    from: { x: 0, y: 0 },
                    to: { x: "100%", y: 0 },
                    stops: [
                      { offset: 0.4, color: "#FFFFFF" },
                      { offset: 1, color: "#FFFFFF", opacity: 0 },
                    ],
                  }),
                }),
              ),
              h.image.source(Wave).geometry({ width: "fill", height: "fill" }).style({ fit: "cover" }),
            ),
            // A line that draws itself, with a dash as long as the curve, in the middle of its cell.
            Cell(h)
              .overlap({ align: "center" })
              .children(
                h.path
                  .source("M 0 180 C 100 0 260 0 360 180")
                  .style({
                    stroke: {
                      color: lime,
                      width: 8,
                      cap: "round",
                      dash: [length, length],
                      dashOffset: length * (1 - draw),
                    },
                  }),
              ),
            // A video clip, played from its start, cut to its cell's rounded box.
            Cell(h)
              .style({ clip: { x: 0, y: 0, width: "100%", height: "100%", radius: 16 } })
              .children(
                h.video.source(Bars).time(now.age).geometry({ width: "fill", height: "fill" }).style({ fit: "cover" }),
              ),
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
