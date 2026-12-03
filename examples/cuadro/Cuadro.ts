import { Captions, Composition, Cut, Film, Moment, type Scene, Sound, Tempo, Video, VideoUI } from "corte"
import { Effect, Option, Schema } from "effect"
import { Demo, PixelEra, Triangles } from "./digital.ts"
import { Corte, Now } from "./finale.ts"
import type { Ctx, Part } from "./look.ts"
import { Horse, Jam, Moon } from "./silent.ts"
import { Color, Talkie, Tv } from "./talkies.ts"
import { score } from "./score.ts"
import { cast, type Lines, script } from "./script.ts"
import { Burn, Stage, Snow, Tunnel } from "./sources.ts"
import { bar, bpm, type Era, eraAt, eras, fps, height, startOf, width } from "./timeline.ts"

// Cuadro: a brief history of the moving picture, from Muybridge's horse to this file. In
// Spanish a "cuadro" is a frame of film, and a painting.

const font = (file: string) => new URL(`./assets/fonts/${file}`, import.meta.url)
const file = (name: string) => new URL(`./assets/${name}`, import.meta.url)

const assets = {
  fonts: {
    Body: font("Inter-SemiBold.otf"),
    Bold: font("Inter-Bold.otf"),
    Black: font("InterDisplay-Black.otf"),
    Mono: font("JetBrainsMono-Medium.ttf"),
    Fell: font("IMFellEnglishSC-Regular.ttf"),
    FellItalic: font("IMFellEnglish-Italic.ttf"),
    Deco: font("Limelight-Regular.ttf"),
    Space: font("Michroma-Regular.ttf"),
    Pixel: font("PressStart2P-Regular.ttf"),
    Term: font("VT323-Regular.ttf"),
  },
  defaultFont: "Body",
  images: {
    card: file("horse-in-motion.jpg"),
    street: file("paris-omnibus.jpg"),
    hearse: file("paris-hearse.jpg"),
    moon: file("moon.jpg"),
    valley: file("valley.jpg"),
  },
  videos: { gallop: file("gallop.mp4") },
  sources: [Stage, Snow, Tunnel, Burn],
}

const parts: Readonly<Record<Era, Part>> = {
  horse: Horse,
  jam: Jam,
  moon: Moon,
  talkie: Talkie,
  color: Color,
  tv: Tv,
  pixels: PixelEra,
  demo: Demo,
  triangles: Triangles,
  now: Now,
  corte: Corte,
}

/** Where a line is said, from its start to its end. */
const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

/** What an era's shot draws with: the lines its picture follows, by name. */
const Props = Schema.Struct({ lines: Schema.Record(Schema.String, Said) })

const lengthOf = (era: Era) => (eras.find(({ name }) => name === era)?.bars ?? 0) * bar

/** The first frame that starts at `moment` or after it. */
const frameFrom = (moment: Moment.Moment) => {
  const frame = Moment.toFrame(moment, fps)
  return Moment.Equivalence(Moment.fromFrameUnsafe(frame, fps), moment) ? frame : frame + 1
}

/** An era's lines, in its own frames: the frames that start while each is said. */
const local = (lines: Lines, era: Era): Ctx["lines"] =>
  Object.fromEntries(
    Object.entries(lines).map(([name, { start, end }]) => [
      name,
      { start: frameFrom(start) - startOf(era), end: frameFrom(end) - startOf(era) },
    ]),
  )

/**
 * What `era` knows, drawn inside `here`: the fonts, its lines, and the film at any other frame. That
 * frame is drawn `Video.at` its own era's moment, with that era's lines as the cut has them.
 */
const context = (fonts: Video.Fonts, cut: Cut.Shape, here: Era, era: Era, lines: Lines): Ctx => ({
  fonts,
  lines: local(lines, era),
  film: (h, frame) => {
    const { era: then, local: at } = eraAt(frame)
    if (then === here || then === era) return h.group()
    const theirs = Option.match(Cut.find(cut, views[then]), { onNone: () => ({}), onSome: ({ props }) => props.lines })
    const drawn = { key: `${frame}`, from: startOf(then) - startOf(era), durationInFrames: lengthOf(then), frame: at }
    return Video.at(h, drawn, (now) => parts[then](h, now, context(fonts, cut, here, then, theirs)))
  },
})

/** An era as a view: its part at the shot's moment, with the composition's fonts and its lines. */
const view = (era: Era) =>
  Video.view({
    name: era,
    props: Props,
    reads: { time: Video.Time, fonts: Video.Fonts, cut: Cut.Cut },
    view: (h, { lines }) => parts[era](h, h.reads.time, context(h.reads.fonts, h.reads.cut, era, era, lines)),
  })

const views: Readonly<Record<Era, ReturnType<typeof view>>> = {
  horse: view("horse"),
  jam: view("jam"),
  moon: view("moon"),
  talkie: view("talkie"),
  color: view("color"),
  tv: view("tv"),
  pixels: view("pixels"),
  demo: view("demo"),
  triangles: view("triangles"),
  now: view("now"),
  corte: view("corte"),
}

/** The film: the score from the start, and each era for its bars, playing its script. */
const timeline = () =>
  Effect.gen(function* () {
    yield* Sound.play(score(), { gain: 0.6 })
    for (const era of eras) {
      yield* Film.shot(
        views[era.name],
        Effect.gen(function* () {
          const start = yield* Film.now
          const lines = yield* script[era.name](start)
          yield* Film.until(Moment.add(start, yield* Tempo.bars(era.bars)))
          return { lines }
        }),
        "enter" in era ? { enter: era.enter } : {},
      )
    }
  })

/** How each era sets its subtitles: in its own type, on its own kind of card. */
interface Look {
  readonly family: string
  readonly fontSize: number
  readonly fill: string
  readonly speaker: string
  readonly box: Scene.TextBox
  readonly letterSpacing?: number
}

const intertitle: Look = {
  family: "FellItalic",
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
  family: "Deco",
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
  family: "Body",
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
    family: "Space",
    fontSize: 34,
    fill: "#FFFFFF",
    speaker: "#9DB8E0",
    letterSpacing: 1,
    box: { fill: "#000000", opacity: 0.75, padding: { x: 24, y: 14 } },
  },
  pixels: {
    family: "Pixel",
    fontSize: 28,
    fill: "#FFFFFF",
    speaker: "#FFD23F",
    box: { fill: "#000000", padding: { x: 20, y: 16 } },
  },
  demo: {
    family: "Term",
    fontSize: 58,
    fill: "#7CFF6B",
    speaker: "#FFE66D",
    box: { fill: "#000000", opacity: 0.85, padding: { x: 22, y: 6 } },
  },
  triangles: {
    family: "Mono",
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

/** A subtitle, in the look of the era it's said in: it rises in, and fades out. */
const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  reads: { time: Video.Time },
  view: (h, { caption }) => {
    const look = looks[eraAt(h.reads.time.frame).era]
    const rise = Math.min(1, caption.age / 6)
    return h.group
      .translateBy({ x: 0, y: 14 * (1 - rise) })
      .opacity(Math.min(rise, caption.remaining / 4))
      .children(
        h.label
          .geometry({ x: width / 2, y: 1014 })
          .style({
            fontSize: look.fontSize,
            fill: look.fill,
            family: look.family,
            anchor: "middle",
            baseline: "last",
            maxWidth: 1500,
            box: look.box,
            ...(look.letterSpacing === undefined ? {} : { letterSpacing: look.letterSpacing }),
          })
          .children(
            ...(caption.speaker === undefined
              ? []
              : [h.span.style({ fill: look.speaker }).children(`${caption.speaker}  `)]),
            caption.text,
          ),
      )
  },
})

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: { linger: "0.2 seconds", draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
}).pipe(Composition.provide([Tempo.layer({ bpm }), ...cast]), Composition.entry)
