import type { Spec } from "corte/Composition"

// ¡Corten!: four takes of one shot. Each starts with the clapper and the music from the top; the
// director cuts the first three, so the song never gets past its intro until the last take, which
// plays on into the credits. 120 BPM at 30 fps: a beat is 15 frames, a bar 60.

export const fps = 30
export const beatFrames = 15
export const barFrames = 4 * beatFrames

/** Frames local to each take: when the director speaks, the clapper claps, and the cut lands. */
export interface Take {
  readonly name: string
  readonly durationInFrames: number
  /** The director's "¡Acción!" starts here. */
  readonly action: number
  /** The clapper closes, and the music starts from its first beat. */
  readonly clap: number
  /** "¡Corten!": the picture freezes on this frame and the music stops. */
  readonly cut: number
  /** The stamp lands. */
  readonly stamp: number
  /** The line of code that fixes the take slides in; the last take needs none. */
  readonly note?: number
}

const wipe = 12

export const takes = {
  // Each "¡Acción!" ends on its clap.
  first: { name: "take-1", durationInFrames: 210, action: 40, clap: 56, cut: 150, stamp: 152, note: 166 },
  second: { name: "take-2", durationInFrames: 180, action: 7, clap: 44, cut: 120, stamp: 122, note: 136 },
  third: { name: "take-3", durationInFrames: 180, action: 14, clap: 46, cut: 126, stamp: 128, note: 146 },
  // "¡Esa va!" comes 15 frames into the line; there, two bars after the clap, the chorus lands.
  last: { name: "take-4", durationInFrames: 225, action: 11, clap: 50, cut: 155, stamp: 170 },
} as const satisfies Record<string, Take>

export const credits = { name: "credits", durationInFrames: 260, fade: 15, irisFrom: 206 }
export const logo = { name: "logo", durationInFrames: 66, action: 26, cut: 46 }

// Where each shot starts in the whole film: every take wipes in over the last 12 frames of the one
// before it, the credits fade in, and the logo is a hard cut.
const second = takes.first.durationInFrames - wipe
const third = second + takes.second.durationInFrames - wipe
const last = third + takes.third.durationInFrames - wipe
const creditsStart = last + takes.last.durationInFrames - credits.fade
const logoStart = creditsStart + credits.durationInFrames

export const start = { first: 0, second, third, last, credits: creditsStart, logo: logoStart }
export const transition = { wipe }

export const video = {
  width: 1920,
  height: 1080,
  fps,
  durationInFrames: logoStart + logo.durationInFrames,
} satisfies Spec

/** The song's runs: from each take's clap to its cut, and the last one to the final "¡Corten!". */
export const music = [
  { from: start.first + takes.first.clap, to: start.first + takes.first.cut, stops: true },
  { from: start.second + takes.second.clap, to: start.second + takes.second.cut, stops: true },
  { from: start.third + takes.third.clap, to: start.third + takes.third.cut, stops: true },
  { from: start.last + takes.last.clap, to: start.logo + logo.cut, stops: false },
] as const

export const claps = [
  start.first + takes.first.clap,
  start.second + takes.second.clap,
  start.third + takes.third.clap,
  start.last + takes.last.clap,
  start.logo + logo.cut,
]
export const stamps = [
  start.first + takes.first.stamp,
  start.second + takes.second.stamp,
  start.third + takes.third.stamp,
]
export const approval = start.last + takes.last.stamp
export const wipes = [start.second, start.third, start.last]
export const iris = start.credits + credits.irisFrom

/** What the director says, in Spanish, and its subtitle. */
export interface Line {
  readonly text: string
  readonly frame: number
  readonly caption: string
}

export const lines = {
  first: [
    { text: "¡Acción!", frame: takes.first.action, caption: "Action!" },
    { text: "¡Corten! No entra.", frame: takes.first.cut, caption: "Cut! It doesn't fit." },
  ],
  second: [
    { text: "Toma dos. ¡Acción!", frame: takes.second.action, caption: "Take two. Action!" },
    { text: "¡Corten! Más drama.", frame: takes.second.cut, caption: "Cut! More drama." },
  ],
  third: [
    { text: "Toma tres. ¡Acción!", frame: takes.third.action, caption: "Take three. Action!" },
    { text: "¡Corten! ¿Qué es este quilombo?", frame: takes.third.cut, caption: "Cut! What is this mess?" },
  ],
  last: [
    { text: "Última toma. ¡Acción!", frame: takes.last.action, caption: "Last take. Action!" },
    { text: "¡Corten! ¡Esa va!", frame: takes.last.cut, caption: "Cut! That's the one." },
  ],
  logo: [{ text: "¡Corten!", frame: logo.action, caption: "Cut!" }],
} satisfies Record<string, ReadonlyArray<Line>>

export const output = "out/launch/corten.mp4"
