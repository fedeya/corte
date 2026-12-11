import { Animation, type Assets, Easing, type Moment, Scene, Text, Video } from "corte-video"
import { Duration, Result } from "effect"
import { type Era, height, width } from "./timeline.ts"

// What every era shares: how a part of the film is drawn, old film stock, the year that opens
// each era, and code typed one token at a time.

/** What a part of the film knows besides its moment: the fonts, to measure by, and the rest of the film. */
export interface Ctx {
  readonly fonts: Video.Fonts
  /** Where the cut has an era, from its start to its end. */
  readonly placed: (era: Era) => Moment.Range
  /** Where the film ends. */
  readonly end: Moment.Moment
  /** Whole beats of the film since the era drawn at `now` began, at whatever tempo it's in. */
  readonly beats: (now: Video.Now) => number
  /** The film at any moment before this era: every frame is a function. */
  readonly film: (h: Video.H, at: Moment.Moment) => Video.Content
}

/**
 * One era of the film, drawn at its moment: its seconds counted from its start, and its marks, the
 * moments its script placed and its sounds are heard on, which it counts from with
 * `Video.since(now, mark)` and names its windows by.
 */
export type Part<Marks = void> = (h: Video.H, now: Video.Now, ctx: Ctx, marks: Marks) => Video.Content

/**
 * Whether a line is being said `ahead` seconds from now, counted as a window counts: from the frame
 * it starts in up to the one it ends in. For a picture of other moments than its own, as an optical
 * soundtrack is.
 */
export const saidIn = (now: Video.Now, line: Moment.Range, ahead: number) =>
  Video.since(now, line.start) + ahead >= 0 && Video.since(now, line.end) + ahead < 0

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share

/**
 * How far through its stretch `now` is, not held at its ends: a shot is drawn before its start and
 * past its end under a transition, and a move that runs through the shot keeps moving there.
 */
export const through = (now: Video.Now) => now.age / (now.age + now.remaining)

/**
 * So many frames of the film, as a length of time: for what is counted in frames whatever the
 * film's rate, as a flash that lasts one.
 */
export const frames = (now: Video.Now, count: number) => Duration.seconds(count / now.fps)

// Seconds since a mark are a hair off the numbers they stand for, as 1.4 + 0.2 is short of 1.6: a
// count that has just come to a whole number is that number, not the one before it.
const settled = (count: number) => {
  const nearest = Math.round(count)
  return Math.abs(count - nearest) < 1e-6 ? nearest : count
}

/**
 * Which pose is on, of something that shows `rate` of them a second: 0 for the first, a whole
 * number. Counted from the start of the stretch `now` is of, or so many seconds after a mark,
 * `Video.since(now, mark)`.
 */
export const pose = (clock: Video.Now | number, rate: number) =>
  typeof clock === "number"
    ? Math.floor(settled(clock * rate))
    : Math.round(Video.posterize(clock, { rate }).age * rate)

/**
 * How far through a cycle `period` seconds long it is, `seconds` after a mark: from 0 up to 1, then
 * round again.
 */
export const cycle = (seconds: number, period: number) => {
  const turns = settled(seconds / period)
  return turns - Math.floor(turns)
}

/**
 * A curve that runs past its end by `over` (0.3 is 30%) and rings back, settled by the end of its
 * window: how something lands that has weight. Each use is a constant: the curve is sampled once.
 */
export const wobble = (over: number) => {
  const turn = (-5 * Math.PI) / Math.log(over)
  return Easing.sample((t) => 1 - Math.exp(-5 * t) * (Math.cos(turn * t) + (5 / turn) * Math.sin(turn * t)))
}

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

/** Scratches and dust: a few, different on every frame, as a print that has been run many times. */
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
export const Film = (h: Video.H, now: Video.Now, stock: Stock, ...children: ReadonlyArray<Video.Content>) => {
  const { sepia = 0.75, grain = 0.16, flicker = 1, weave = 3, color = false, seed = 7 } = stock
  // What is a frame's own: the grain, the light and the wear are new on every one.
  const frame = Video.frame(now)
  const light = 1 - flicker * (0.04 + 0.1 * Animation.random(seed, frame, 99))
  const drift = {
    x: weave * Animation.noise(now.age * 10, seed),
    y: weave * 1.4 * Animation.noise(now.age * 12, seed + 1),
  }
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
  /** The baseline of the year once in its corner. */
  readonly top?: number
}

// When the year does what, from the start of the stretch it's drawn in: it lands just after the
// cut, moves to its corner, and a rule draws under it there.
const landing = wobble(0.22)
const landed: Video.Window = { start: "0.1 seconds" }
const lands: Video.Window = { start: "0.1 seconds", length: "0.77 seconds" }
const moves: Video.Window = { start: "0.9 seconds", end: "1.4 seconds" }
const rules: Video.Window = { start: "1.2 seconds", end: "1.7 seconds" }

/**
 * The year that opens an era: it lands big in the middle of the frame, then moves to the top
 * corner and stays. It counts from the start of the stretch `now` is of: an era's, or a window's
 * from a mark. Measured from the font, so the corner is the same for every typeface.
 */
export const Stamp = (h: Video.H, now: Video.Now, ctx: Ctx, options: StampProps) => {
  const { text, font, fill, size = 230, small = 60, stroke, letterSpacing = 0, top = 116 } = options
  // Nothing until it lands. From then on it's there, past the end of its stretch too, where a
  // transition still draws the shot.
  if (!Video.within(now, landed)) return h.group()
  const pop = Animation.progress(now, lands, { easing: landing })
  const move = Animation.progress(now, moves, { easing: Easing.easeInOut })
  const fontSize = lerp(size, small, move)
  const measured = (at: number) =>
    Result.match(
      Text.layout(text, { fonts: ctx.fonts, fontSize: at, font, letterSpacing: letterSpacing * (at / size) }),
      { onSuccess: ({ width }) => width, onFailure: () => 0 },
    )
  const x = lerp(width / 2, 64 + measured(small) / 2, move)
  const y = lerp(height / 2 + size * 0.34, top, move)
  const rule = Animation.progress(now, rules, { easing: Easing.easeOut })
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

/** Code typed `count` characters in, one span per token, so each keeps its color. */
export const Typed = (h: Video.H, tokens: ReadonlyArray<Token>, count: number): ReadonlyArray<Video.Content> => {
  let left = Math.max(0, Math.floor(count))
  return tokens.flatMap(([text, color]) => {
    const shown = text.slice(0, left)
    left -= shown.length
    return shown.length === 0 ? [] : [h.span.style({ fill: color }).children(shown)]
  })
}

export const length = (tokens: ReadonlyArray<Token>) => tokens.reduce((sum, [text]) => sum + text.length, 0)
