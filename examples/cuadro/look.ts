import { Easing, Animation, type Assets, Moment, Scene, Text, Video } from "corte-video"
import { Result, Schema } from "effect"
import { type Era, height, width } from "./timeline.ts"

// What every era shares: how a part of the film is drawn, old film stock, the year that opens
// each era, and code typed one token at a time.

/** Where a line is said, from its start to its end: a mark an era's script returns. */
export const Said = Schema.Struct({ start: Moment.Moment, end: Moment.Moment })

/** What a part of the film knows besides its moment: the fonts, to measure by, and the rest of the film. */
export interface Ctx {
  readonly fonts: Video.Fonts
  /** The film's frame rate. */
  readonly fps: number
  /** Where the cut places an era, in frames of the film: its first frame, and how many it lasts. */
  readonly placed: (era: Era) => { readonly start: number; readonly length: number }
  /** How many frames the film lasts. */
  readonly total: number
  /** Whole beats of the film since the era drawn at `now` began, at whatever tempo it's in. */
  readonly beats: (now: Video.Now) => number
  /** The film at any frame before this era, counted from the film's start: every frame is a function. */
  readonly film: (h: Video.H, frame: number) => Video.Content
}

/**
 * One era of the film, drawn at its moment: its frame counted from its start, and its marks, the
 * moments its script placed and its sounds are heard on, which it counts its frames from with
 * `Video.since(now, mark)`.
 */
export type Part<Marks = void> = (h: Video.H, now: Video.Now, ctx: Ctx, marks: Marks) => Video.Content

/**
 * The frames of its era a line is said on, from the one it starts in through the one it ends in:
 * for a picture drawn for other frames than its own, as an optical soundtrack is.
 */
export const spoken = (now: Video.Now, line: typeof Said.Type) => ({
  start: now.frame - Video.since(now, line.start),
  end: now.frame - Video.since(now, line.end) + 1,
})

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share
/** A node as big as what holds it: in a part of the film, the whole frame. */
export const full = { width: "fill", height: "fill" } as const

/** A dark edge round the frame, as old lenses and tubes give. */
export const Vignette = (h: Video.H, strength = 0.55, color = "#000000") =>
  h.rect
    .style({
      fill: Scene.Gradient.Radial({
        center: { x: "50%", y: "50%" },
        radius: width * 0.62,
        radiusY: height * 0.66,
        stops: [
          { offset: 0.55, color, opacity: 0 },
          { offset: 1, color, opacity: strength },
        ],
      }),
    })
    .geometry(full)

/** Scratches and dust: a few, different every frame, as a print that has been run many times. */
const Wear = (h: Video.H, frame: number, seed: number): ReadonlyArray<Video.Content> => {
  const random = (...keys: ReadonlyArray<number>) => Animation.random(seed, frame, ...keys)
  const scratches = Array.from({ length: Math.floor(random(0) * 3) }, (_, index) => {
    const light = random(2, index) > 0.4
    return h.rect
      .geometry({ at: { x: `${random(1, index) * 100}%`, y: 0 }, width: 1 + random(3, index) * 2.5, height: "fill" })
      .style({ fill: light ? "#FFFFFF" : "#000000", opacity: 0.18 + 0.3 * random(4, index) })
  })
  const dust = Array.from({ length: 7 }, (_, index) => {
    const size = 1.5 + random(5, index) ** 3 * 9
    return h.ellipse
      .geometry({
        at: { x: `${random(6, index) * 100}%`, y: `${random(7, index) * 100}%` },
        anchor: "center",
        width: 2 * size,
        height: 2 * (size * (0.5 + random(8, index))),
      })
      .style({ fill: random(9, index) > 0.5 ? "#000000" : "#FFFFFF", opacity: 0.25 + 0.4 * random(10, index) })
  })
  return [...scratches, ...dust]
}

export interface Stock {
  /** How much of the brown of old prints, from 0 to 1. */
  readonly sepia?: number
  readonly grain?: number
  /** How much the light flickers, from 0 to 1. */
  readonly flicker?: number
  /** How far the film weaves in the gate, in pixels. */
  readonly weave?: number
  /** Leave the colors alone: hand-tinted or color stock. */
  readonly color?: boolean
  readonly seed?: number
}

/**
 * Old film stock round a picture: black and white or tinted, grain that moves, light that
 * flickers, a frame that weaves in the gate, scratches, dust, and a dark edge.
 */
export const Film = (h: Video.H, frame: number, stock: Stock, ...children: ReadonlyArray<Video.Content>) => {
  const { sepia = 0.75, grain = 0.16, flicker = 1, weave = 3, color = false, seed = 7 } = stock
  const light = 1 - flicker * (0.04 + 0.1 * Animation.random(seed, frame, 99))
  const drift = { x: weave * Animation.noise(frame / 3, seed), y: weave * 1.4 * Animation.noise(frame / 2.5, seed + 1) }
  // The picture weaves in the gate; its tint reaches past the frame, so no edge shows as it does.
  return h.group.geometry(full).children(
    h.group
      .geometry(full)
      .style({ translate: drift })
      .children(
        h.layer
          .geometry(full)
          .style({
            filters: [Scene.Filter.Grain({ amount: grain, seed: frame })],
            color: { brightness: light, contrast: 1.1 },
          })
          .children(
            h.group
              .geometry(full)
              .style(color ? {} : { color: { saturate: 0 } })
              .children(...children),
            ...(sepia <= 0
              ? []
              : [
                  h.group
                    .geometry(full)
                    .style({ blend: "color", opacity: sepia })
                    .children(h.rect.geometry(full).style({ fill: "#8C5B2E", transform: { scale: 1.04 } })),
                ]),
            ...Wear(h, frame, seed),
          ),
      ),
    Vignette(h, 0.7),
  )
}

export interface StampProps {
  readonly text: string
  readonly font: Assets.FontFile
  readonly fill: string
  /** The size in the middle of the frame, and in its corner after. */
  readonly size?: number
  readonly small?: number
  readonly stroke?: { readonly color: string; readonly width: number }
  readonly letterSpacing?: number
  readonly start?: number
  /** The baseline of the year once in its corner. */
  readonly top?: number
}

/**
 * The year that opens an era: it lands big in the middle of the frame, then moves to the top
 * corner and stays. Measured from the font, so the corner is the same for every typeface.
 */
export const Stamp = (h: Video.H, frame: number, ctx: Ctx, options: StampProps) => {
  const { text, font, fill, size = 230, small = 60, stroke, letterSpacing = 0, start = 0, top = 116 } = options
  const age = frame - start
  if (age < 0) return h.group()
  const pop = Animation.spring({ frame: age, fps: ctx.fps, damping: 13, stiffness: 220 })
  const move = Animation.progress(age, { from: 24, to: 40, easing: Easing.easeInOut })
  const fontSize = lerp(size, small, move)
  const measured = (at: number) =>
    Result.match(
      Text.layout(text, { fonts: ctx.fonts, fontSize: at, font, letterSpacing: letterSpacing * (at / size) }),
      { onSuccess: ({ width }) => width, onFailure: () => 0 },
    )
  const x = lerp(width / 2, 64 + measured(small) / 2, move)
  const y = lerp(height / 2 + size * 0.34, top, move)
  const rule = Animation.progress(age, { from: 34, to: 48, easing: Easing.easeOut })
  return h.group.style({ shadow: { x: 0, y: 4, blur: 12, color: "#000000", opacity: 0.75 } }).children(
    h.group
      .geometry({ at: { x, y } })
      .style({ opacity: Math.min(1, pop * 1.4), transform: { origin: { x: 0, y: 0 }, scale: 0.6 + 0.4 * pop } })
      .children(
        h.label
          .geometry({ at: { x: 0, y: 0 }, anchor: { x: "center", y: "baseline" } })
          .style({
            fontSize,
            fill,
            font,
            letterSpacing: letterSpacing * (fontSize / size),
            ...(stroke === undefined
              ? {}
              : { stroke: { ...stroke, width: stroke.width * (fontSize / size), join: "round" } }),
            textAlign: "center",
          })
          .children(text),
      ),
    h.rect
      .geometry({ at: { x: 64, y: top + 20 }, width: measured(small) * rule, height: 4 })
      .style({ fill, opacity: rule }),
  )
}

/** A stretch of code in one color. */
export type Token = readonly [text: string, color: string]

/** Code typed `typed` characters in, one span per token, so each keeps its color. */
export const Typed = (h: Video.H, tokens: ReadonlyArray<Token>, count: number): ReadonlyArray<Video.Content> => {
  let left = Math.max(0, Math.floor(count))
  return tokens.flatMap(([text, color]) => {
    const shown = text.slice(0, left)
    left -= shown.length
    return shown.length === 0 ? [] : [h.span.style({ fill: color }).children(shown)]
  })
}

export const length = (tokens: ReadonlyArray<Token>) => tokens.reduce((sum, [text]) => sum + text.length, 0)
