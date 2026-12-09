import { Duration } from "effect"
import { Transition } from "corte-video"

// One clock for the picture and the score: 120 beats a minute at 30 frames a second, so a beat
// is 15 frames and a bar 60. Every era lasts whole bars and is cut in on a downbeat, its
// transition centred on the cut, so the cuts land where the music turns.

export const fps = 30
export const width = 1920
export const height = 1080
export const bpm = 120
export const beat = 15
export const bar = 4 * beat

/**
 * `count` frames of the picture, as time: the eras draw in frames, so what the timeline plays on
 * their moments counts in them too.
 */
export const frames = (count: number): Duration.Duration => Duration.seconds(count / fps)

/** The eras, in order: how many bars each lasts, and how it transitions in over the one before. */
export const eras = [
  { name: "horse", year: 1878, bars: 5 },
  { name: "jam", year: 1896, bars: 5 },
  { name: "moon", year: 1902, bars: 3, transition: Transition.slice(frames(14)) },
  { name: "talkie", year: 1927, bars: 3, transition: Transition.iris(frames(20)) },
  { name: "color", year: 1939, bars: 3, transition: Transition.fade(frames(12)) },
  { name: "tv", year: 1969, bars: 4 },
  { name: "pixels", year: 1984, bars: 3, transition: Transition.wipe(frames(12)) },
  { name: "demo", year: 1993, bars: 3, transition: Transition.slide(frames(12)) },
  { name: "triangles", year: 1995, bars: 4, transition: Transition.zoom(frames(14)) },
  { name: "now", year: 2026, bars: 5 },
  { name: "corte", year: 2026, bars: 5 },
] as const satisfies ReadonlyArray<{
  readonly name: string
  readonly year: number
  readonly bars: number
  readonly transition?: Transition.Transition
}>

export type Era = (typeof eras)[number]["name"]

/** Where an era starts, in frames of the whole film: on a bar line. */
export const startOf = (name: Era): number => {
  let at = 0
  for (const era of eras) {
    if (era.name === name) return at
    at += era.bars * bar
  }
  return at
}

export const total = eras.reduce((sum, { bars }) => sum + bars * bar, 0)

/** An era, and a frame counted from its start. */
export interface EraFrame {
  readonly era: Era
  readonly local: number
}

/** The era a frame of the film falls in, and the frame counted from its start. */
export const eraAt = (frame: number): EraFrame => {
  let found: EraFrame = { era: "horse", local: frame }
  for (const { name } of eras) {
    const start = startOf(name)
    if (frame >= start) found = { era: name, local: frame - start }
  }
  return found
}
