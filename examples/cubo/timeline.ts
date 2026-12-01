// One clock for the picture and the score: 120 beats a minute at 30 frames a second, so a beat
// is 15 frames and a bar 60. Every part lasts whole bars, so the cuts land where the music turns.

export const fps = 30
export const width = 1920
export const height = 1080
export const beat = 15
export const bar = 4 * beat

/** The parts, in order, and how many bars each lasts. */
export const parts = [
  { name: "prompt", bars: 3 },
  { name: "v1", bars: 3 },
  { name: "v2", bars: 2 },
  { name: "v3", bars: 2 },
  { name: "v4", bars: 2 },
  { name: "v5", bars: 2 },
  { name: "v6", bars: 2 },
  { name: "v7", bars: 2 },
  { name: "v8", bars: 1 },
  { name: "v9", bars: 1 },
  { name: "v10", bars: 1 },
  { name: "v11", bars: 1 },
  { name: "fractal", bars: 3 },
  { name: "march", bars: 2 },
  { name: "stop", bars: 3 },
  { name: "delete", bars: 2 },
  { name: "eyes", bars: 3 },
  { name: "jk", bars: 2 },
  { name: "party", bars: 2 },
  { name: "aerial", bars: 3 },
  { name: "end", bars: 3 },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly bars: number }>

export type PartName = (typeof parts)[number]["name"]

/** Where a part starts, in frames of the whole film. */
export const startOf = (name: PartName): number => {
  let at = 0
  for (const part of parts) {
    if (part.name === name) return at
    at += part.bars * bar
  }
  return at
}

export const lengthOf = (name: PartName): number => (parts.find((part) => part.name === name)?.bars ?? 0) * bar

export const total = parts.reduce((sum, { bars }) => sum + bars * bar, 0)

/** A part, and a frame counted from its start. */
export interface PartFrame {
  readonly part: PartName
  readonly local: number
}

/** The part a frame of the film falls in, and the frame counted from its start. */
export const partAt = (frame: number): PartFrame => {
  let found: PartFrame = { part: "prompt", local: frame }
  for (const { name } of parts) {
    const start = startOf(name)
    if (frame >= start) found = { part: name, local: frame - start }
  }
  return found
}
