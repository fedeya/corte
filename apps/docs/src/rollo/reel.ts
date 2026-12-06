// Made by examples/rollo/scripts/cues.ts in the corte repo: the reel's films and their sounds.
import type { Part } from "./cinema.ts"

export const parts: ReadonlyArray<Part> = [
  { name: "0-leader", seconds: 8, cues: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.125, 3.5, 6] },
  {
    name: "1-corten",
    seconds: 12.5,
    cues: [1.5, 1.55, 2.5, 2.54, 2.603, 3, 5, 6.85, 7.25, 7.35, 8.35, 8.75, 8.85, 9.5, 9.7, 11.75],
  },
  { name: "2-cut", seconds: 14, cues: [2.3, 7, 7.2, 7.6, 9, 10] },
]
