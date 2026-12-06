import { Cut, GoogleFonts, Video } from "corte"
import { Option } from "effect"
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

/**
 * The film's faces, placeholders until the look is designed: replace them with the film's own, a
 * Google family's (`GoogleFonts.Archivo({ weight: 800 })`) or a file's (`Assets.font(name, url)`).
 */
export const font = { display: GoogleFonts.Inter({ weight: 700 }), body: GoogleFonts.Inter({ weight: 600 }) } as const

/** Type sizes for a frame 1080 pixels high. Nothing that must be read is smaller than `small`. */
export const size = { hero: 168, title: 104, body: 60, small: 42 } as const

/** How far from every edge anything that matters stays: 5 percent of a 1920×1080 frame. */
export const safe = { x: 96, y: 54 } as const

/** The whole frame, as a node's geometry: a node with no `at` starts at the top-left corner. */
export const full = { width, height }
export const center = { x: width / 2, y: height / 2 }

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share

/** A flash that peaks on every beat of the cut and dies out over `frames`: a light, a scale, a shake. */
export const pulse = (cut: Cut.Shape, now: Video.Now, frames = 6) =>
  Option.match(Cut.beat(cut, now.at), {
    onNone: () => 0,
    onSome: ({ from }) => Math.max(0, 1 - Video.since(now, from) / frames),
  })
