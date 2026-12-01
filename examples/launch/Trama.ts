import { Animation, Video, VideoUI } from "corte"
import { AssetId } from "corte/Scene"
import type { Filter } from "corte/Scene"
import { inter } from "../hello-video/settings.ts"
import { soundtrack } from "./trama-score.ts"
import { fps, lookAt, start, video } from "./trama-timeline.ts"
import type { Look } from "./trama-timeline.ts"

// Trama: the same scene, drawn in one look after another by layers. The scene is shapes and two
// pictures; each look is a layer around it, and the captions, outside every layer, stay sharp.

const { width, height } = video
const mono = "JetBrains Mono"
const ink = "#2A1A17"
const paper = "#E9DEC8"
const night = "#0E0C18"
const white = "#FFFAED"
const lime = "#DCFF47"
const red = "#FF4B3A"
const greens = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] as const
const riso = ["#1D2B6B", "#E8505B", "#F4EBDD"] as const

const city = AssetId.make("city")
const pilot = AssetId.make("pilot")
const director = AssetId.make("director")

const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ease = (value: number) => Animation.Easing.easeOut(clamp(value))

// Stars over the city, each with its own twinkle.
const stars = Array.from({ length: 30 }, (_, index) => ({
  x: 20 + 1880 * Animation.random(11, index, 0),
  y: 40 + 440 * Animation.random(11, index, 1),
  size: 2 + 2 * Animation.random(11, index, 2),
  phase: 2 * Math.PI * Animation.random(11, index, 3),
}))

/** The scene every look draws: the city at night, and the capybara riding a tape over it. */
const World = (h: Video.H, frame: number) => {
  const seconds = frame / fps
  return h.group(
    h.group
      .transform({ scale: 1 + (0.1 * frame) / video.durationInFrames, origin: { x: width / 2, y: height / 2 } })
      .children(h.image.source(city).geometry({ x: 0, y: 0, width, height }).style({ fit: "cover" })),
    ...stars.map(({ x, y, size, phase }) =>
      h.ellipse
        .geometry({ cx: x, cy: y, rx: size, ry: size })
        .style({ fill: white, opacity: 0.35 + 0.65 * Math.abs(Math.sin(seconds * 2 + phase)) }),
    ),
    h.group
      .translateBy({ x: 1120 - 60 * Math.sin(seconds * 0.6), y: 250 + 22 * Math.sin(seconds * Math.PI) })
      .transform({ rotation: -7 + 3 * Math.sin(seconds * 1.3), origin: { x: 330, y: 330 } })
      .children(h.image.source(pilot).geometry({ x: 0, y: 0, width: 660, height: 660 })),
  )
}

const dither = (palette: readonly [string, string, ...Array<string>], bias = 0): Filter => ({
  kind: "dither",
  palette,
  bias,
})

/**
 * The scene lifted for a palette of few colors: brighter and harsher, adjusted as shapes before
 * the layer turns it into pixels, so the capybara stands out from the night.
 */
const Lifted = (h: Video.H, frame: number) => h.group.brightness(1.3).contrast(1.3).children(World(h, frame))

/** A layer of the scene: as many pixels as `resolution` says, filtered, and square if `pixelated`. */
const Layered = (
  h: Video.H,
  {
    resolution,
    pixelated,
    filters,
  }: { readonly resolution: number; readonly pixelated: boolean; readonly filters: ReadonlyArray<Filter> },
) => {
  const layer = h.layer.resolution(resolution).filters(...filters)
  return pixelated ? layer.pixelated() : layer
}

// Four layers at once, one in each quarter of the frame, each over the whole scene at half size.
const quarters = [
  { x: 0, y: 0, label: "COLOR", resolution: 1, pixelated: false, filters: [] },
  { x: 960, y: 0, label: "1-BIT", resolution: 1 / 3, pixelated: true, filters: [dither([ink, paper])] },
  { x: 0, y: 540, label: "GAME BOY", resolution: 1 / 6, pixelated: true, filters: [dither([...greens])] },
  {
    x: 960,
    y: 540,
    label: "RISO + GRAIN",
    resolution: 1 / 3,
    pixelated: true,
    filters: [
      { kind: "grain", amount: 0.12 },
      { kind: "dither", palette: [...riso], pattern: "bayer2" },
    ],
  },
] satisfies ReadonlyArray<{
  readonly x: number
  readonly y: number
  readonly label: string
  readonly resolution: number
  readonly pixelated: boolean
  readonly filters: ReadonlyArray<Filter>
}>

const Badge = (h: Video.H, text: string, fill: string, color: string) =>
  h.span.style({ fill: color, box: { fill, padding: { x: 12, y: 6 }, radius: 4 } }).children(text)

/** What the frame shows under the captions. */
const Picture = (h: Video.H, look: Look, frame: number): ReadonlyArray<Video.Content> => {
  switch (look) {
    case "color":
      return [World(h, frame)]
    case "mosaic": {
      // The squares grow from one pixel to 32, quickly at first and then settling.
      const size = Animation.interpolate(
        frame,
        [
          [start("mosaic"), 1],
          [start("mosaic") + 48, 32],
        ],
        "easeInOut",
      )
      return [Layered(h, { resolution: 1 / size, pixelated: true, filters: [] }).children(World(h, frame))]
    }
    case "oneBit":
      return [
        Layered(h, { resolution: 1 / 3, pixelated: true, filters: [dither([ink, paper])] }).children(Lifted(h, frame)),
      ]
    case "handheld":
      // 1920 / 12: as many pixels across as a Game Boy has.
      return [
        Layered(h, { resolution: 1 / 12, pixelated: true, filters: [dither([...greens])] }).children(Lifted(h, frame)),
      ]
    case "four":
      return [
        ...quarters.flatMap(({ x, y, label, resolution, pixelated, filters }): ReadonlyArray<Video.Content> => [
          // The grain moves with the frame; the scene inside each quarter is half its size.
          Layered(h, {
            resolution,
            pixelated,
            filters: filters.map((filter) => (filter.kind === "grain" ? { ...filter, seed: frame } : filter)),
          })
            .clip({ x, y, width: width / 2, height: height / 2 })
            .children(
              h.group
                .translateBy({ x, y })
                .transform({ scale: 0.5 })
                .children(filters.length === 0 ? World(h, frame) : Lifted(h, frame)),
            ),
          h.label
            .geometry({ x: x + width / 2 - 28, y: y + 54 })
            .style({ fontSize: 22, fill: white, family: mono, letterSpacing: 2, anchor: "end" })
            .children(Badge(h, label, night, white)),
        ]),
        h.rect.geometry({ x: width / 2 - 3, y: 0, width: 6, height }).style({ fill: night }),
        h.rect.geometry({ x: 0, y: height / 2 - 3, width, height: 6 }).style({ fill: night }),
      ]
    case "fade": {
      // The bias pushes every shade toward the paper, through the pattern.
      const bias = Animation.interpolate(
        frame,
        [
          [start("fade"), 0],
          [start("fade") + 48, 1],
        ],
        "easeIn",
      )
      return [
        Layered(h, { resolution: 1 / 3, pixelated: true, filters: [dither([ink, paper], bias)] }).children(
          Lifted(h, frame),
        ),
      ]
    }
    case "end":
      return [Ending(h, frame - start("end"))]
  }
}

/** The last card: the word, what it means twice, and the director, the only thing on it in pixels. */
const Ending = (h: Video.H, age: number) => {
  const shown = (from: number) => ease((age - from) / 10)
  return h.group(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: paper }),
    h.layer
      .resolution(1 / 4)
      .pixelated()
      .filters(dither([ink, paper]))
      .opacity(shown(0))
      .translateBy({ x: 140, y: 190 + 30 * (1 - shown(0)) })
      .children(h.image.source(director).geometry({ x: 0, y: 0, width: 640, height: 640 })),
    h.label
      .geometry({ x: 860, y: 470 })
      .style({ fontSize: 230, fill: ink, opacity: shown(4), letterSpacing: -6 })
      .children("trama"),
    h.label
      .geometry({ x: 868, y: 560 })
      .style({ fontSize: 38, fill: ink, opacity: shown(10), maxWidth: 900, lineHeight: 1.35 })
      .children(
        h.span.style({ fill: red }).children("(f.) "),
        "the plot of a story; the pattern of dots a picture is printed in.",
      ),
    h.label
      .geometry({ x: 868, y: 740 })
      .style({ fontSize: 30, fill: ink, family: mono, opacity: shown(18) })
      .children('h.layer.resolution(1 / 3).pixelated()\n  .filters({ kind: "dither", palette: [ink, paper] })'),
    h.label
      .geometry({ x: 868, y: 900 })
      .style({ fontSize: 30, fill: ink, opacity: shown(24) })
      .children(Badge(h, "corte", ink, lime), "  TypeScript in. MP4 out."),
  )
}

interface Caption {
  readonly text: string
  readonly code: string
  readonly box: string
  readonly color: string
  readonly accent: string
}

const captions: Record<Exclude<Look, "end">, Caption> = {
  color: {
    text: "One scene, drawn as shapes.",
    code: "h.group.children(city, stars, capybara)",
    box: night,
    color: white,
    accent: lime,
  },
  mosaic: {
    text: "A layer draws it to pixels first.",
    code: "h.layer.resolution(1 / 32).pixelated()",
    box: night,
    color: white,
    accent: lime,
  },
  oneBit: {
    text: "Two colors: every shade between them becomes a pattern.",
    code: '.filters({ kind: "dither", palette: [ink, paper] })',
    box: paper,
    color: ink,
    accent: red,
  },
  handheld: {
    text: "Four greens, 160 pixels across.",
    code: '.resolution(1 / 12).filters({ kind: "dither", palette: greens })',
    box: greens[3],
    color: greens[0],
    accent: greens[1],
  },
  four: {
    text: "Four layers over one scene, and the captions stay sharp.",
    code: "h.layer × 4",
    box: night,
    color: white,
    accent: lime,
  },
  fade: {
    text: "A bias fades it through the pattern.",
    code: '{ kind: "dither", palette: [ink, paper], bias }',
    box: paper,
    color: ink,
    accent: red,
  },
}

const names: Record<Exclude<Look, "end">, string> = {
  color: "COLOR",
  mosaic: "MOSAIC",
  oneBit: "ONE BIT",
  handheld: "GAME BOY",
  four: "FOUR LAYERS",
  fade: "ONE BIT, FADING",
}
const order: ReadonlyArray<Exclude<Look, "end">> = ["color", "mosaic", "oneBit", "handheld", "four", "fade"]

/** The caption and the corner label, drawn over every layer and never by one. */
const Overlay = (h: Video.H, look: Exclude<Look, "end">, age: number): ReadonlyArray<Video.Content> => {
  const caption = captions[look]
  return [
    h.label
      .geometry({ x: 72, y: 92 })
      .style({ fontSize: 24, fill: white, family: mono, letterSpacing: 3 })
      .children(
        Badge(h, `${order.indexOf(look) + 1}/${order.length}`, caption.accent, caption.box),
        Badge(h, names[look], caption.color, caption.box),
      ),
    h.group
      .opacity(ease(age / 6))
      .translateBy({ x: 0, y: 14 * (1 - ease(age / 8)) })
      .children(
        h.label
          .geometry({ x: width / 2, y: 1000 })
          .style({
            fontSize: 44,
            fill: caption.color,
            anchor: "middle",
            baseline: "last",
            lineHeight: 1.4,
            box: {
              fill: caption.box,
              padding: { x: 30, y: 18 },
              radius: 4,
              stroke: { color: caption.color, width: 3 },
            },
          })
          .children(
            caption.text,
            "\n",
            h.span.style({ family: mono, fontSize: 28, fill: caption.accent }).children(caption.code),
          ),
      ),
  ]
}

const Trama = Video.view({
  name: "Trama",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const { look, from } = lookAt(frame)
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night }),
      ...Picture(h, look, frame),
      ...(look === "end" ? [] : Overlay(h, look, frame - from)),
    )
  },
})

const image = (file: string) => new URL(`./assets/${file}`, import.meta.url)

export default VideoUI.composition({
  video,
  assets: {
    fonts: { Inter: inter, [mono]: image("final-final/JetBrainsMono-Medium.ttf") },
    defaultFont: "Inter",
    images: { city: image("orbita.png"), pilot: image("piloto.png"), director: image("cuts/take.webp") },
  },
  audio: soundtrack,
  component: Trama,
})
