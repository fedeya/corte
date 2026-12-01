// One clock for the picture and the score: 120 beats a minute at 30 frames a second, so a bar is
// 60 frames. Every part lasts whole bars.

export const fps = 30
export const width = 1920
export const height = 1080
export const bar = 60

export const parts = [
  { name: "dusk", bars: 4 },
  { name: "arrive", bars: 3 },
  { name: "night", bars: 2 },
  { name: "projector", bars: 2 },
  { name: "show", bars: 6 },
  { name: "inside", bars: 3 },
  { name: "out", bars: 2 },
  { name: "finale", bars: 4 },
  { name: "end", bars: 2 },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly bars: number }>

export type PartName = (typeof parts)[number]["name"]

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
