import type { Sequence } from "corte"

// One clock for the picture and the score: 120 beats a minute at 30 frames a second, so a beat
// is 15 frames and a bar 60. Every era lasts whole bars and enters on a downbeat, transition or
// not, so the cuts land where the music turns.

export const fps = 30
export const width = 1920
export const height = 1080
export const beat = 15
export const bar = 4 * beat

type Transition = NonNullable<Sequence.Shot<never>["transition"]>

/** The eras, in order: how many bars each lasts, and how it enters over the one before. */
export const eras = [
  { name: "horse", year: 1878, bars: 5 },
  { name: "jam", year: 1896, bars: 5 },
  { name: "moon", year: 1902, bars: 3, transition: { kind: "slice", durationInFrames: 14 } },
  { name: "talkie", year: 1927, bars: 3, transition: { kind: "iris", durationInFrames: 20 } },
  { name: "color", year: 1939, bars: 3, transition: { kind: "fade", durationInFrames: 12 } },
  { name: "tv", year: 1969, bars: 4 },
  { name: "pixels", year: 1984, bars: 3, transition: { kind: "wipe", durationInFrames: 12 } },
  { name: "demo", year: 1993, bars: 3, transition: { kind: "slide", durationInFrames: 12 } },
  { name: "triangles", year: 1995, bars: 4, transition: { kind: "zoom", durationInFrames: 14 } },
  { name: "now", year: 2026, bars: 5 },
  { name: "corte", year: 2026, bars: 5 },
] as const satisfies ReadonlyArray<{
  readonly name: string
  readonly year: number
  readonly bars: number
  readonly transition?: Transition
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

/** An era's frames: its bars, and the next era's transition, which overlaps its end. */
export const lengthOf = (index: number): number => {
  const era = eras[index]
  const next = eras[index + 1]
  return (
    (era === undefined ? 0 : era.bars * bar) +
    (next !== undefined && "transition" in next ? next.transition.durationInFrames : 0)
  )
}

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
