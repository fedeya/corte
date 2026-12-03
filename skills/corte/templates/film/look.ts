import { Cut, Moment, type Video } from "corte"
import { Duration, Option } from "effect"
import { height, width } from "./timeline.ts"

// The film's look in one place: its colors, its type, and what every shot shares. Until the look
// is designed these are the grays of an animatic, on purpose: the palette, the faces and the
// motion come from the film's subject (references/design.md), never from this file.

/** Grays to block shots out with. Replace them with the film's own four to six named colors. */
export const color = {
  ground: "#2B2B2B",
  surface: "#3D3D3D",
  ink: "#EDEDED",
  muted: "#9A9A9A",
  accent: "#D8D8D8",
  /** Marks what is still a placeholder, so nobody mistakes the template for a design. */
  placeholder: "#FF00FF",
} as const

/** Font keys, as `assets.fonts` in Film.ts declares them. */
export const font = { display: "Display", body: "Body" } as const

/** Type sizes for a frame 1080 pixels high. Nothing that must be read is smaller than `small`. */
export const size = { hero: 168, title: 104, body: 60, small: 42 } as const

/** How far from every edge anything that matters stays: 5 percent of a 1920×1080 frame. */
export const safe = { x: 96, y: 54 } as const

export const full = { x: 0, y: 0, width, height }
export const center = { x: width / 2, y: height / 2 }

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share

/**
 * Frames since `mark` at `now`, below 0 before it: a motion that starts on a mark the script gave,
 * a hit or a line, counts from it, `Animation.spring({ frame: since(now, hit), fps: now.fps })`.
 */
export const since = (now: Video.Now, mark: Moment.Moment) =>
  Duration.toSeconds(Moment.distance(mark, now.at)) * now.fps

/** A flash that peaks on every beat of the cut and dies out over `frames`: a light, a scale, a shake. */
export const pulse = (cut: Cut.Shape, now: Video.Now, frames = 6) =>
  Option.match(Cut.beat(cut, now.at), {
    onNone: () => 0,
    onSome: ({ phase, bpm }) => Math.max(0, 1 - (phase * 60 * now.fps) / bpm / frames),
  })
