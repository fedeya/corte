import type { Video } from "corte"
import { height, type ShotName, width } from "./timeline.ts"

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

/** What a shot knows besides its moment. */
export interface Ctx {
  /** The composition's fonts, to measure text with `Video.textWidth`. */
  readonly fonts: Video.Fonts
  /** Another shot at one of its own frames: a cold open, a callback, a screen inside the frame. */
  readonly shot: (h: Video.H, name: ShotName, frame: number) => Video.Content
}

/**
 * A shot, drawn at its moment: `now.frame` counts from the shot's start, `Video.cue(now, "id")` is a
 * line's `id` from script.ts or a moment a shot declares, in the shot's frames, and `now.at` is the
 * same instant in the whole film, a `Moment`: for the beat, `pulse(Moment.toFrame(now.at, now.fps))`.
 */
export type Part = (h: Video.H, now: Video.Now, ctx: Ctx) => Video.Content
