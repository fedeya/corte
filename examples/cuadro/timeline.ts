// One clock for the picture and the score: a tempo. Every era lasts whole bars and is cut in on a
// downbeat, so the cuts land where the music turns. Cuadro.ts holds each era for its bars, the
// score plays each era's section on the same beat lines, and a part that draws the film inside the
// film reads where each era is from the cut. Nothing here is in seconds or frames: corte keeps the
// time a bar takes. How an era enters over the one before is in Cuadro.ts, beside its shot.

export const fps = 30
export const width = 1920
export const height = 1080
export const bpm = 120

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

export type Era = (typeof eras)[number]["name"]
