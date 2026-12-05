import { Effect, Schema } from "effect"
import { Assets, Composition, Film, GoogleFonts, Video } from "corte"

// The picture a link to the site unfurls as: the home's stage, Clac in the light, and on the wall
// what the page is. Made with corte: `bun run --cwd apps/docs og` renders the home's card and one for
// each guide and each module of the API (og/cards.ts). 1200 × 630 is the size Open Graph and X's
// large card ask for.

const Stage = Assets.image("Stage", new URL("../public/rollo/hero/stage.jpg", import.meta.url))
const Limelight = Assets.font("Limelight", new URL("../public/fonts/Limelight-Regular.ttf", import.meta.url))
const Archivo = GoogleFonts.Archivo({ weight: 500 })

const width = 1200
const height = 630
// The stage is 1440 × 1050; at the card's width it's 875 tall, lifted so the frame holds Clac from
// his beret to his shoes.
const stageHeight = Math.round((1050 * width) / 1440)
const lift = 172
// The wall between the left curtain and Clac; the summary keeps clear of his hands.
const wall = { x: 204, y: 140, width: 480, height: 330 }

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
    h.group(
      h.image.source(Stage).geometry({ x: 0, y: -lift, width, height: stageHeight }).style({ fit: "fill" }),
      h.stack
        .size({ width: wall.width, height: wall.height })
        .translateBy({ x: wall.x, y: wall.y })
        .gap(18)
        .children(
          h.label
            .geometry({ x: 0, y: 0 })
            .style({ font: Archivo, fontSize: 20, fill: "#141311", letterSpacing: 6 })
            .children(eyebrow),
          h.label
            .geometry({ x: 0, y: 0 })
            .style({ font: Limelight, fontSize: 56, minFontSize: 40, lineHeight: 1.08, fill: "#141311" })
            .children(title),
          h.label
            .geometry({ x: 0, y: 0 })
            .style({ font: Archivo, fontSize: 22, minFontSize: 17, lineHeight: 1.35, maxWidth: 420, fill: "#2b2925" })
            .children(summary),
        ),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width, height, fps: 30 },
    props: CardProps,
    assets: { images: [Stage], fonts: [Limelight, Archivo] },
    timeline: (props) => Film.shot(Card, Effect.succeed(props), { length: "1 second" }),
  }),
)
