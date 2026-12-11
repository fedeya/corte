// One clock for the picture and the score: 120 beats a minute at 30 frames a second, so a beat
// is 15 frames and a bar 60. Every era lasts whole bars and is cut in on a downbeat, so the cuts
// land where the music turns. How an era enters over the one before is in Cuadro.ts, beside its shot.

export const fps = 30
export const width = 1920
export const height = 1080
export const bpm = 120
export const beat = 15
export const bar = 4 * beat

/** The eras, in order, and how many bars each lasts. */
export const eras = [
  { name: "horse", year: 1878, bars: 5 },
  { name: "jam", year: 1896, bars: 5 },
  { name: "moon", year: 1902, bars: 3 },
  { name: "talkie", year: 1927, bars: 3 },
  { name: "color", year: 1939, bars: 3 },
  { name: "tv", year: 1969, bars: 4 },
  { name: "pixels", year: 1984, bars: 3 },
  { name: "demo", year: 1993, bars: 3 },
  { name: "triangles", year: 1995, bars: 4 },
  { name: "now", year: 2026, bars: 5 },
  { name: "corte", year: 2026, bars: 5 },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly year: number; readonly bars: number }>

/**
 * The beats of the jam's era its music is written around: the tape stops where the gate catches, and
 * the march comes in where the film runs again. The score is made before the film is laid out, so it
 * can't read the script's marks: the script places both moments on these beats, and the score plays
 * to them.
 */
export const jam = { catches: 7, resumes: 10 } as const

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
