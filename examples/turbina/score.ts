// Turbina's timeline, in frames at 30 fps: every shot, and the tempo the music keeps in each. The
// picture and the soundtrack both read it, so a cut and the beat it lands on never drift apart.
import { Duration, Record } from "effect"

export const fps = 30

/** `count` frames of the picture, as time: the timeline places what's said on the frames it's drawn on. */
export const frames = (count: number): Duration.Duration => Duration.seconds(count / fps)
export const width = 1920
export const height = 1080

/** How long each shot is, in order. */
const lengths = {
  /** A second and a half of the peak, before anything makes sense. */
  avance: 45,
  pampa: 350,
  spot: 380,
  cubo: 360,
  efecto: 420,
  bit: 240,
  manada: 360,
  muuu: 240,
  tele: 336,
  fractal: 240,
  turbina: 420,
  bajon: 560,
  fin: 204,
} as const

export type ShotName = keyof typeof lengths

/** Each shot, by name, and the frames it spans in the film. */
export const shots = (() => {
  let at = 0
  return Record.map(lengths, (length) => {
    const span = { from: at, to: at + length }
    at += length
    return span
  })
})()

export const total = shots.fin.to

/** Where the cold open comes from: this stretch of the turbina shot, in its own frames. */
export const avanceFrom = 268

/** When the beat comes in, in the efecto shot; and when the title card comes up, in the last. */
export const beatIn = 180
export const titleAt = 120

/** Where the beat runs, and how many frames a beat takes there: 120, 150 and 180 BPM. */
export const sections: ReadonlyArray<{ readonly from: number; readonly to: number; readonly beat: number }> = [
  { from: shots.efecto.from + beatIn, to: shots.tele.from, beat: 15 },
  { from: shots.tele.from, to: shots.turbina.from, beat: 12 },
  { from: shots.turbina.from, to: shots.turbina.from + 400, beat: 10 },
  // The title card, after the fox's mistake.
  { from: shots.fin.from + titleAt, to: shots.fin.to, beat: 15 },
]

export interface Beat {
  /** Beats since the section started. */
  readonly index: number
  /** How far through the beat, from 0 to 1. */
  readonly phase: number
  /** Frames since the beat. */
  readonly age: number
  readonly length: number
  /** Whether a beat is playing at all here. */
  readonly on: boolean
}

/** The beat at a frame of the film. */
export const beatAt = (frame: number): Beat => {
  const section = sections.find(({ from, to }) => frame >= from && frame < to)
  if (section === undefined) return { index: 0, phase: 0, age: 1e9, length: 15, on: false }
  const since = frame - section.from
  const index = Math.floor(since / section.beat)
  const age = since - index * section.beat
  return { index, phase: age / section.beat, age, length: section.beat, on: true }
}

/** A flash that peaks on every beat and decays over `frames`. */
export const pulse = (frame: number, frames = 6): number => {
  const beat = beatAt(frame)
  return beat.on ? Math.max(0, 1 - beat.age / frames) : 0
}
