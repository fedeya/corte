import { startOf as cuboStart, total as cuboTotal } from "../cubo/timeline.ts"
import { startOf } from "./timeline.ts"

// The program: which stretch of Cubo the screen plays at each moment of Pase, and how it's heard.
// Both films keep 120 beats a minute, start their parts on a bar and go round the same four
// chords: each reel starts on a bar of Cubo with the chord Pase is on, so the two scores fit.

export interface Reel {
  /** The frame of Pase it starts on, and how many it lasts. */
  readonly at: number
  readonly frames: number
  /** The frame of Cubo it starts from. */
  readonly from: number
  /** Through the drive-in's speakers, as it is outside the screen; or clean, from inside it; or not at all. */
  readonly heard: "speakers" | "clean" | "muted"
}

export const reels: ReadonlyArray<Reel> = [
  // From the projector's start, through the show and the dive into the screen.
  { at: startOf("projector") + 60, frames: 480, from: cuboStart("v7") + 60, heard: "speakers" },
  // Inside the screen, the party, heard as it is.
  { at: startOf("inside") + 60, frames: 120, from: cuboStart("party"), heard: "clean" },
  // Back out, the crowd from above, through the speakers again.
  { at: startOf("out"), frames: 120, from: cuboStart("aerial"), heard: "speakers" },
  // The fireworks have the sound to themselves; the screen shows Cubo's end.
  { at: startOf("finale"), frames: 240, from: cuboStart("end"), heard: "muted" },
]

/** The frame of Cubo on the screen at a frame of Pase. */
export const reelAt = (frame: number): number => {
  const started = reels.filter((candidate) => frame >= candidate.at)
  const reel = started[started.length - 1] ?? reels[0]
  if (reel === undefined) return 0
  return Math.min(cuboTotal - 1, reel.from + Math.max(0, frame - reel.at))
}
