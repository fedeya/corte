// Prints the reel's films for the page: each one's length and the seconds its sounds start at.
//   bun examples/rollo/scripts/cues.ts > <the docs app>/src/rollo/reel.ts
import * as Cast from "../reel/Cast.ts"
import * as Corten from "../reel/Corten.ts"
import * as Cut from "../reel/Cut.ts"
import * as Director from "../reel/Director.ts"
import * as Leader from "../reel/Leader.ts"
import * as Sees from "../reel/Sees.ts"

const reel = [
  ["0-leader", 8, Leader.sounds],
  ["1-corten", Corten.length, Corten.sounds],
  ["2-director", 18, Director.sounds],
  ["3-sees", 16, Sees.sounds],
  ["4-cast", 20, Cast.sounds],
  ["5-cut", 16, Cut.sounds],
] as const

console.log(`// Made by examples/rollo/scripts/cues.ts in the corte repo: the reel's films and their sounds.
import type { Part } from "./cinema.ts"

export const parts: ReadonlyArray<Part> = ${JSON.stringify(
  reel.map(([name, seconds, sounds]) => ({
    name,
    seconds,
    cues: [...new Set(sounds.map((sound) => Math.round(sound.at * 1000) / 1000))].sort((a, b) => a - b),
  })),
  undefined,
  2,
)}
`)
