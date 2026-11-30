import type { Audio, Video } from "corte"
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

/** What a shot knows besides its own frame. */
export interface Ctx {
  readonly fonts: Video.Fonts
  /** A cue in this shot's own frames: a line's `id` from script.ts, or a moment a shot declares. */
  readonly cue: (name: string) => Audio.Cue
  /** This frame counted from the film's start, for the beat: `pulse(ctx.global)`. */
  readonly global: number
  /** Another shot at one of its own frames: a cold open, a callback, a screen inside the frame. */
  readonly shot: (h: Video.H, name: ShotName, frame: number) => Video.Content
}

/** A shot, drawn at a frame counted from its own start. */
export type Part = (h: Video.H, frame: number, ctx: Ctx) => Video.Content
