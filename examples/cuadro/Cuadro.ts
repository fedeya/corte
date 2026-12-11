import {
  type Assets,
  Captions,
  Composition,
  Cut,
  Film,
  Moment,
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
import { bpm, type Era, eras, fps, height, width } from "./timeline.ts"
import { Body, Deco, FellItalic, Mono, Pixel, Michroma, Term, fonts } from "./fonts.ts"

// Cuadro: a brief history of the moving picture, from Muybridge's horse to this file. In
// Spanish a "cuadro" is a frame of film, and a painting.

const assets = { fonts, images, videos, sources: [Stage, Snow, Tunnel, Burn] }

/** Where the cut places an era, in frames of the film: its first frame, and how many it lasts. */
const placed = (cut: Cut.Shape, era: Era) => {
  const shot = cut.shots.find(({ view }) => view === era)
  if (shot === undefined) return { start: 0, length: 0 }
  const start = Moment.toFrame(shot.start, cut.fps)
  return { start, length: Moment.toFrame(shot.end, cut.fps) - start }
}

/** An era, and a frame counted from its start. */
interface EraFrame {
  readonly era: Era
  readonly local: number
}

/** The era a frame of the film falls in, and the frame counted from its start. */
const eraAt = (cut: Cut.Shape, frame: number): EraFrame =>
  eras.reduce<EraFrame>(
    (found, { name }) => {
      const { start, length } = placed(cut, name)
      return length > 0 && frame >= start ? { era: name, local: frame - start } : found
    },
    { era: "horse", local: frame },
  )

/** The beat of the film at a moment, counted from the film's start. */
const beatAt = (cut: Cut.Shape, moment: Moment.Moment) =>
  Option.match(Cut.beat(cut, moment), { onNone: () => 0, onSome: ({ index }) => index })

/**
 * What `era` knows, drawn inside `here`: the fonts, where the cut has each era, and the film at any
 * other frame. That frame is drawn `Video.at` its own era's moment, with the marks that era's shot
 * has in the cut.
 */
const context = (fonts: Video.Fonts, cut: Cut.Shape, here: Era, era: Era): Ctx => ({
  fonts,
  fps: cut.fps,
  placed: (of) => placed(cut, of),
  total: Math.max(0, ...eras.map(({ name }) => placed(cut, name).start + placed(cut, name).length)),
  beats: (now) => {
    const shot = cut.shots.find(({ view }) => view === era)
    return shot === undefined ? 0 : beatAt(cut, now.at) - beatAt(cut, shot.start)
  },
  film: (h, frame) => {
    const { era: then, local: at } = eraAt(cut, frame)
    if (then === here || then === era) return h.group()
    const { start, length } = placed(cut, then)
    const drawn = { key: `${frame}`, from: start - placed(cut, era).start, durationInFrames: length, frame: at }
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
 * An era's options for its bars: a length of exactly them. A script that returns sooner holds to
 * them; one that runs past them fails the layout, saying by how much, instead of pushing every cut
 * after it off the music.
 */
const forBars = Effect.fn("forBars")(function* (era: Era) {
  return { length: yield* Tempo.bars(eras.find(({ name }) => name === era)?.bars ?? 1) }
})

/** An era's script with its section of the score under it, from its first beat until the shot ends. */
const scored = <A, E, R>(era: Era, script: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.forkScoped(score(era)), script)

/**
 * The film: each era for its bars, playing its script over its section of the score. Most eras cut
 * in on their downbeat; the others enter over the one before, their transition centred on the cut.
 */
const timeline = () =>
  Effect.gen(function* () {
    yield* Film.shot(views.horse, scored("horse", script.horse), yield* forBars("horse"))
    yield* Film.shot(views.jam, scored("jam", script.jam), yield* forBars("jam"))
    yield* Film.shot(views.moon, scored("moon", script.moon), {
      ...(yield* forBars("moon")),
      transition: Transition.slice("0.5 seconds"),
    })
    yield* Film.shot(views.talkie, scored("talkie", script.talkie), {
      ...(yield* forBars("talkie")),
      transition: Transition.iris("0.7 seconds"),
    })
    yield* Film.shot(views.color, scored("color", script.color), {
      ...(yield* forBars("color")),
      transition: Transition.fade("0.4 seconds"),
    })
    yield* Film.shot(views.tv, scored("tv", script.tv), yield* forBars("tv"))
    yield* Film.shot(views.pixels, scored("pixels", script.pixels), {
      ...(yield* forBars("pixels")),
      transition: Transition.wipe("0.4 seconds"),
    })
    yield* Film.shot(views.demo, scored("demo", script.demo), {
      ...(yield* forBars("demo")),
      transition: Transition.slide("0.4 seconds"),
    })
    yield* Film.shot(views.triangles, scored("triangles", script.triangles), {
      ...(yield* forBars("triangles")),
      transition: Transition.zoom("0.5 seconds"),
    })
    yield* Film.shot(views.now, scored("now", script.now), yield* forBars("now"))
    yield* Film.shot(views.corte, scored("corte", script.corte), yield* forBars("corte"))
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
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { caption } = h.props
    const look = looks[eraAt(h.reads.cut, h.reads.time.frame).era]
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
