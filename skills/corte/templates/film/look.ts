import { Animation, Cut, GoogleFonts, type Video } from "corte-video"
import { Option } from "effect"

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

/**
 * A shot's frame: its ground painted edge to edge, and what it holds laid out over it. A shot
 * lays its parts out by where they go in the frame, `align: "center"`, `{ x: "start", y: "end" }`,
 * not by pixels, so it holds at 16:9 and at 9:16 alike.
 */
export const Frame = (h: Video.H, ground: string = color.ground) => h.group.style({ fill: ground })

/** The safe area: the whole frame less the safe margins, for anything that must be read. */
export const Safe = (h: Video.H) => h.group.geometry({ width: "fill", height: "fill" }).overlap({ padding: safe })

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export const lerp = (from: number, to: number, share: number) => from + (to - from) * share

/** A flash that peaks on every beat of the cut and dies out in a fifth of a second: a light, a scale, a shake. */
export const pulse = (cut: Cut.Shape, now: Video.Now) =>
  Option.match(Cut.beat(cut, now.at), {
    onNone: () => 0,
    onSome: ({ from }) => 1 - Animation.progress(now, { start: from, length: "0.2 seconds" }),
  })
