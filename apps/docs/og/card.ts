import { Effect, Schema } from "effect"
import { Assets, Composition, Film, GoogleFonts, Scene, Video } from "corte-video"

// The picture a link to the site unfurls as: what the page is, large, on the site's board (white on
// black), and beside it the home's stage with Clac in the light. Made with corte:
// og/cards.ts, at build, renders the home's card and one for each guide and each module of the
// API. 1200 × 630 is the size Open Graph and X's large card ask for.

const Stage = Assets.image("Stage", new URL("../public/rollo/hero/stage.jpg", import.meta.url))
const Mark = Assets.image("Mark", new URL("../public/brand/clac-icon.png", import.meta.url))
const Limelight = Assets.font("Limelight", new URL("../public/fonts/Limelight-Regular.ttf", import.meta.url))
const Archivo = GoogleFonts.Archivo({ weight: 500 })
const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })

const width = 1200
const height = 630
// The site's board and chalk (src/global.css).
const board = "#0b0b0b"
const chalk = "#f4f1ea"
const soft = "#cbc7be"
const muted = "#8b8881"

// The stage, 1440 × 1050, at two thirds: Clac stands in the right half, beret to shoes.
const stage = { at: { x: 285, y: -40 }, width: 960, height: 700 }
// The board is this wide, and fades into the stage's wall over `fade`.
const edge = 620
const fade = 200
// The words keep this much room from the board's sides, its top and its bottom.
const inset = { left: 64, right: 40, top: 70, bottom: 48 }

export const CardProps = Schema.Struct({
  /** Over the title, in small capitals: what kind of page it is. */
  eyebrow: Schema.String,
  title: Schema.String,
  summary: Schema.String,
})

const Card = Video.view({
  name: "Card",
  props: CardProps,
  view: (h, { eyebrow, title, summary }) =>
    h.group.style({ fill: board }).children(
      h.image.source(Stage).geometry(stage).style({ fit: "fill" }),
      // The board over the stage's left, and its fade into the stage.
      h.group
        .row()
        .geometry({ height: "fill" })
        .children(
          h.group
            .column({ gap: 40, padding: inset })
            .geometry({ width: edge, height: "fill" })
            .style({ fill: board })
            .children(
              h.group
                .column({ gap: 22 })
                .geometry({ width: "fill", height: "fill" })
                .children(
                  h.label.style({ font: Mono, fontSize: 17, fill: muted, letterSpacing: 4 }).children(eyebrow),
                  h.label
                    .style({ font: Limelight, fontSize: 80, minFontSize: 52, lineHeight: 1.02, fill: chalk })
                    .children(title),
                  h.label
                    .style({ font: Archivo, fontSize: 25, minFontSize: 19, lineHeight: 1.38, fill: soft })
                    .children(summary),
                ),
              // The mark and the domain, along the bottom.
              h.group.row({ gap: 16, align: "center" }).children(
                h.group
                  .geometry({ width: 52, height: 52 })
                  .style({ radius: 12, clip: "box" })
                  .children(h.image.source(Mark).geometry({ width: "fill", height: "fill" })),
                h.label.style({ font: Limelight, fontSize: 34, fill: chalk }).children("corte"),
                h.label.style({ font: Mono, fontSize: 17, fill: muted, letterSpacing: 1 }).children("corte.fedeya.sh"),
              ),
            ),
          h.rect.geometry({ width: fade, height: "fill" }).style({
            fill: Scene.Gradient.Linear({
              from: { x: 0, y: 0 },
              to: { x: "100%", y: 0 },
              stops: [
                { offset: 0, color: board },
                { offset: 1, color: board, opacity: 0 },
              ],
            }),
          }),
        ),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width, height, fps: 30 },
    props: CardProps,
    assets: { images: [Stage, Mark], fonts: [Limelight, Archivo, Mono] },
    timeline: (props) => Film.shot(Card, Effect.succeed(props), { length: "1 second" }),
  }),
)
