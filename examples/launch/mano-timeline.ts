// Mano: two capybaras play rock, paper, scissors, and one of them has scissors that cut
// everything. In Spanish a "mano" is a hand, and one round of a game. 30 fps.

export const fps = 30

export type Speaker = "CAPI" | "BARA"

/** Who says each line, and how: deadpan, both of them. */
export const cast = {
  CAPI: { model: "kokoro", voice: "am_puck" },
  BARA: { model: "kokoro", voice: "bm_george", speed: 0.95 },
} as const satisfies Record<Speaker, { readonly model: "kokoro"; readonly voice: string; readonly speed?: number }>

export interface Line {
  readonly speaker: Speaker
  readonly text: string
  /** The frame the line starts on. Each take was measured, and ends before the next line. */
  readonly frame: number
}

// The takes' lengths, in frames, are in the comments: the timing is built around them.
export const lines: ReadonlyArray<Line> = [
  { speaker: "CAPI", text: "Rock, paper, scissors. Best of one.", frame: 20 }, // 60
  { speaker: "BARA", text: "Fine.", frame: 92 }, // 28
  { speaker: "BARA", text: "Rock breaks scissors.", frame: 196 }, // 48
  { speaker: "CAPI", text: "Not these scissors.", frame: 262 }, // 33
  { speaker: "BARA", text: "That is not how scissors work.", frame: 396 }, // 71
  { speaker: "CAPI", text: "It is now.", frame: 478 }, // 25
  { speaker: "BARA", text: "Then I play paper.", frame: 520 }, // 51
  { speaker: "BARA", text: "Folded one thousand times.", frame: 584 }, // 72
  { speaker: "CAPI", text: "Cut.", frame: 680 }, // 18
  { speaker: "BARA", text: "You cut the table.", frame: 778 }, // 45
  { speaker: "CAPI", text: "It was in the way.", frame: 838 }, // 29
  { speaker: "BARA", text: "Best of three?", frame: 885 }, // 41
  { speaker: "CAPI", text: "Best of three.", frame: 940 }, // 30
]

/** What happens between the lines, by frame. */
export const beats = {
  /** Three shakes of the fists, then both throw. */
  count: [132, 146, 160],
  shoot: 174,
  /** CAPI's face cuts in, then the title over the scissors. */
  capiCutIn: { from: 256, to: 330 },
  infinite: { from: 300, to: 386 },
  snip: 350,
  rockSplit: 358,
  /** BARA slides a sheet of paper in, cuts in himself, and folds it. */
  paperIn: 540,
  baraCutIn: { from: 578, to: 652 },
  forbidden: { from: 598, to: 676 },
  folds: [612, 628, 644],
  snipPaper: 700,
  paperSplit: 704,
  /** The table goes, and the music with it. */
  tableSplit: 712,
  /** CAPI lifts the scissors, and cuts the film itself. */
  raise: 944,
  finalSnip: 972,
} as const

/** The skit, then the card that ends it, which the last snip slices its way into. */
export const skitFrames = 990
export const endFrames = 110
export const sliceFrames = 18

export const video = { width: 1920, height: 1080, fps, durationInFrames: skitFrames + endFrames - sliceFrames }

export const output = "out/launch/mano.mp4"
