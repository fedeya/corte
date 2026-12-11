import {
  type Assets,
  Captions,
  Composition,
  Cut,
  Film,
  Moment,
  Sound,
  Tempo,
  Transition,
  Video,
  type Scene,
} from "corte-video"
import { Effect, Option, Schema } from "effect"
import { Demo, PixelEra, PixelMarks, TriangleMarks, Triangles } from "./digital.ts"
import { Corte, CorteMarks, Now, NowMarks } from "./finale.ts"
import type { Ctx } from "./look.ts"
import { images, videos } from "./media.ts"
import { Horse, HorseMarks, Jam, JamMarks, Moon, MoonMarks } from "./silent.ts"
import { Color, ColorMarks, Talkie, TalkieMarks, Tv, TvMarks } from "./talkies.ts"
import { score } from "./score.ts"
import { cast, script } from "./script.ts"
import { Burn, Stage, Snow, Tunnel } from "./sources.ts"
import { bar, bpm, type Era, eraAt, eras, fps, height, startOf, width } from "./timeline.ts"
import { Body, Deco, FellItalic, Mono, Pixel, Michroma, Term, fonts } from "./fonts.ts"

// Cuadro: a brief history of the moving picture, from Muybridge's horse to this file. In
// Spanish a "cuadro" is a frame of film, and a painting.

const assets = { fonts, images, videos, sources: [Stage, Snow, Tunnel, Burn] }

const lengthOf = (era: Era) => (eras.find(({ name }) => name === era)?.bars ?? 0) * bar

/**
 * What `era` knows, drawn inside `here`: the fonts, and the film at any other frame. That frame is
 * drawn `Video.at` its own era's moment, with the marks that era's shot has in the cut.
 */
const context = (fonts: Video.Fonts, cut: Cut.Shape, here: Era, era: Era): Ctx => ({
  fonts,
  film: (h, frame) => {
    const { era: then, local: at } = eraAt(frame)
    if (then === here || then === era) return h.group()
    const drawn = { key: `${frame}`, from: startOf(then) - startOf(era), durationInFrames: lengthOf(then), frame: at }
    return Video.at(h, drawn, (now) => parts[then](h, now, context(fonts, cut, here, then), cut))
  },
})

const reads = { time: Video.Time, fonts: Video.Fonts, cut: Cut.Cut }

/** What an era's own shot knows: itself, at its own moment. */
const own = (h: { readonly reads: { readonly fonts: Video.Fonts; readonly cut: Cut.Shape } }, era: Era) =>
  context(h.reads.fonts, h.reads.cut, era, era)

/** Each era as a view: its part at the shot's moment, drawn with the marks its script returns. */
const views = {
  horse: Video.view({
    name: "horse",
    props: HorseMarks,
    reads,
    view: (h) => Horse(h, h.reads.time, own(h, "horse"), h.props),
  }),
  jam: Video.view({ name: "jam", props: JamMarks, reads, view: (h) => Jam(h, h.reads.time, own(h, "jam"), h.props) }),
  moon: Video.view({
    name: "moon",
    props: MoonMarks,
    reads,
    view: (h) => Moon(h, h.reads.time, own(h, "moon"), h.props),
  }),
  talkie: Video.view({
    name: "talkie",
    props: TalkieMarks,
    reads,
    view: (h) => Talkie(h, h.reads.time, own(h, "talkie"), h.props),
  }),
  color: Video.view({
    name: "color",
    props: ColorMarks,
    reads,
    view: (h) => Color(h, h.reads.time, own(h, "color"), h.props),
  }),
  tv: Video.view({ name: "tv", props: TvMarks, reads, view: (h) => Tv(h, h.reads.time, own(h, "tv"), h.props) }),
  pixels: Video.view({
    name: "pixels",
    props: PixelMarks,
    reads,
    view: (h) => PixelEra(h, h.reads.time, own(h, "pixels"), h.props),
  }),
  demo: Video.view({ name: "demo", reads, view: (h) => Demo(h, h.reads.time, own(h, "demo")) }),
  triangles: Video.view({
    name: "triangles",
    props: TriangleMarks,
    reads,
    view: (h) => Triangles(h, h.reads.time, own(h, "triangles"), h.props),
  }),
  now: Video.view({ name: "now", props: NowMarks, reads, view: (h) => Now(h, h.reads.time, own(h, "now"), h.props) }),
  corte: Video.view({
    name: "corte",
    props: CorteMarks,
    reads,
    view: (h) => Corte(h, h.reads.time, own(h, "corte"), h.props),
  }),
}

/** An era drawn from another: with the marks its shot has in the cut, and nothing where the cut has no such shot. */
const marked = <Marks>(
  h: Video.H,
  found: Option.Option<{ readonly props: Marks }>,
  draw: (marks: Marks) => Video.Content,
): Video.Content => Option.match(found, { onNone: () => h.group(), onSome: ({ props }) => draw(props) })

/** Each era's part, drawn at any moment of it by another era: the film at any frame. */
const parts: Readonly<Record<Era, (h: Video.H, now: Video.Now, ctx: Ctx, cut: Cut.Shape) => Video.Content>> = {
  horse: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.horse), (marks) => Horse(h, now, ctx, marks)),
  jam: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.jam), (marks) => Jam(h, now, ctx, marks)),
  moon: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.moon), (marks) => Moon(h, now, ctx, marks)),
  talkie: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.talkie), (marks) => Talkie(h, now, ctx, marks)),
  color: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.color), (marks) => Color(h, now, ctx, marks)),
  tv: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.tv), (marks) => Tv(h, now, ctx, marks)),
  pixels: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.pixels), (marks) => PixelEra(h, now, ctx, marks)),
  demo: (h, now, ctx) => Demo(h, now, ctx),
  triangles: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.triangles), (marks) => Triangles(h, now, ctx, marks)),
  now: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.now), (marks) => Now(h, now, ctx, marks)),
  corte: (h, now, ctx, cut) => marked(h, Cut.find(cut, views.corte), (marks) => Corte(h, now, ctx, marks)),
}

/**
 * An era's program: its script from the era's first frame, held for the era's bars. What the script
 * returns, the moments it placed, is what the era's view is drawn with.
 */
const held = <A, E, R>(era: Era, script: (start: Moment.Moment) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = yield* Film.now
    const marks = yield* script(start)
    yield* Film.until(Moment.add(start, yield* Tempo.bars(lengthOf(era) / bar)))
    return marks
  })

/**
 * The film: the score from the start, and each era for its bars, playing its script. Most eras cut
 * in on their downbeat; the others enter over the one before, their transition centred on the cut.
 */
const timeline = () =>
  Effect.gen(function* () {
    yield* Sound.play(score(), { gain: 0.6 })
    yield* Film.shot(views.horse, held("horse", script.horse))
    yield* Film.shot(views.jam, held("jam", script.jam))
    yield* Film.shot(views.moon, held("moon", script.moon), { transition: Transition.slice("0.5 seconds") })
    yield* Film.shot(views.talkie, held("talkie", script.talkie), { transition: Transition.iris("0.7 seconds") })
    yield* Film.shot(views.color, held("color", script.color), { transition: Transition.fade("0.4 seconds") })
    yield* Film.shot(views.tv, held("tv", script.tv))
    yield* Film.shot(views.pixels, held("pixels", script.pixels), { transition: Transition.wipe("0.4 seconds") })
    yield* Film.shot(views.demo, held("demo", script.demo), { transition: Transition.slide("0.4 seconds") })
    yield* Film.shot(views.triangles, held("triangles", script.triangles), {
      transition: Transition.zoom("0.5 seconds"),
    })
    yield* Film.shot(views.now, held("now", script.now))
    yield* Film.shot(views.corte, held("corte", script.corte))
  })

/** How each era sets its subtitles: in its own type, on its own kind of card. */
interface Look {
  readonly font: Assets.FontFile
  readonly fontSize: number
  readonly fill: string
  readonly speaker: string
  readonly box: Scene.TextBox
  readonly letterSpacing?: number
}

const intertitle: Look = {
  font: FellItalic,
  fontSize: 48,
  fill: "#F4EAD5",
  speaker: "#E3B95F",
  box: {
    fill: "#0B0806",
    opacity: 0.88,
    padding: { x: 28, y: 12 },
    radius: 2,
    stroke: { color: "#F4EAD5", width: 2, opacity: 0.7 },
  },
}
const deco: Look = {
  font: Deco,
  fontSize: 40,
  fill: "#E6C36A",
  speaker: "#FFFFFF",
  letterSpacing: 1,
  box: {
    fill: "#000000",
    opacity: 0.82,
    padding: { x: 26, y: 14 },
    radius: 4,
    stroke: { color: "#E6C36A", width: 1.5, opacity: 0.8 },
  },
}
const modern: Look = {
  font: Body,
  fontSize: 44,
  fill: "#FFFAED",
  speaker: "#DCFF47",
  box: { fill: "#0E0C16", opacity: 0.88, padding: { x: 24, y: 14 }, radius: 16 },
}

const looks: Readonly<Record<Era, Look>> = {
  horse: intertitle,
  jam: intertitle,
  moon: intertitle,
  talkie: deco,
  color: deco,
  tv: {
    font: Michroma,
    fontSize: 34,
    fill: "#FFFFFF",
    speaker: "#9DB8E0",
    letterSpacing: 1,
    box: { fill: "#000000", opacity: 0.75, padding: { x: 24, y: 14 } },
  },
  pixels: {
    font: Pixel,
    fontSize: 28,
    fill: "#FFFFFF",
    speaker: "#FFD23F",
    box: { fill: "#000000", padding: { x: 20, y: 16 } },
  },
  demo: {
    font: Term,
    fontSize: 58,
    fill: "#7CFF6B",
    speaker: "#FFE66D",
    box: { fill: "#000000", opacity: 0.85, padding: { x: 22, y: 6 } },
  },
  triangles: {
    font: Mono,
    fontSize: 34,
    fill: "#FFFFFF",
    speaker: "#DCFF47",
    box: {
      fill: "#0B0B1A",
      opacity: 0.85,
      padding: { x: 22, y: 12 },
      radius: 4,
      stroke: { color: "#FFFFFF", width: 2, opacity: 0.6 },
    },
  },
  now: modern,
  corte: modern,
}

/** A caption's box as its group paints it: faded as a whole, its stroke too. */
const boxPaint = ({ padding: _, opacity = 1, stroke, ...paint }: Scene.TextBox) => ({
  ...paint,
  fillOpacity: opacity,
  ...(stroke === undefined ? {} : { stroke: { ...stroke, opacity: (stroke.opacity ?? 1) * opacity } }),
})

/** A subtitle, in the look of the era it's said in: it rises in, and fades out. */
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  reads: { time: Video.Time },
  view: (h) => {
    const { caption } = h.props
    const look = looks[eraAt(h.reads.time.frame).era]
    const rise = Math.min(1, caption.age / 6)
    // At the foot of the frame, in the middle.
    return h.group
      .overlap({ padding: { bottom: 42 }, align: { x: "center", y: "end" } })
      .style({ opacity: Math.min(rise, caption.remaining / 4), translate: { x: 0, y: 14 * (1 - rise) } })
      .children(
        h.group
          .overlap({ padding: look.box.padding ?? 0 })
          .style(boxPaint(look.box))
          .children(
            h.label
              .geometry({ maxWidth: 1500 })
              .style({
                fontSize: look.fontSize,
                fill: look.fill,
                font: look.font,
                ...(look.letterSpacing === undefined ? {} : { letterSpacing: look.letterSpacing }),
                textAlign: "center",
              })
              .children(
                ...(caption.speaker === undefined
                  ? []
                  : [h.span.style({ fill: look.speaker }).children(`${caption.speaker}  `)]),
                caption.text,
              ),
          ),
      )
  },
})

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: { linger: "0.2 seconds", draw: Captions.view(Caption) },
}).pipe(Composition.provide([Tempo.layer({ bpm }), ...cast]), Composition.entry)
