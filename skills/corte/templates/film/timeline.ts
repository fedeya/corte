import type { Sequence } from "corte"

// One clock for the picture and the music: a tempo map. Each shot lasts whole bars at the tempo
// in effect, so every cut lands on a downbeat; a shot with a `bpm` changes the tempo from there on,
// which is where escalation can live (a trip can run 120, then 150, then 180). The score and the
// shots both read the beat from here.

export const fps = 30
export const width = 1920
export const height = 1080

type Transition = NonNullable<Sequence.Shot<never>["transition"]>

/**
 * The shots, in order: how many bars each lasts, the tempo from it on, the frame its board (the
 * animatic's still) shows, and how it enters over the one before. Most shots enter on a hard cut;
 * a transition is a choice that has to mean something.
 */
export const shots = [
  { name: "hook", bars: 2, bpm: 120 },
  { name: "turn", bars: 4 },
  { name: "button", bars: 3, board: 70 },
  { name: "landing", bars: 2, bpm: 100, transition: { kind: "slide", durationInFrames: 12 } },
] as const satisfies ReadonlyArray<{
  readonly name: string
  readonly bars: number
  readonly bpm?: number
  readonly board?: number
  readonly transition?: Transition
}>

export type ShotName = (typeof shots)[number]["name"]

const position = (name: ShotName) => shots.findIndex((shot) => shot.name === name)

/** The tempo of the shot at `index`: its own `bpm`, or the last one set before it. */
export const bpmAt = (index: number): number => {
  for (let at = Math.min(index, shots.length - 1); at >= 0; at--) {
    const shot = shots[at]
    if (shot !== undefined && "bpm" in shot) return shot.bpm
  }
  return 120
}

/** Frames in a beat at the tempo of the shot at `index`. */
export const beatFrames = (index: number) => (fps * 60) / bpmAt(index)

/** Where each shot starts in the film, exactly (before rounding to a frame). */
const exactStarts: Array<number> = [0]
for (const [index, shot] of shots.entries()) {
  exactStarts.push((exactStarts[index] ?? 0) + shot.bars * 4 * beatFrames(index))
}

/** Where a shot starts in the film: on its bar line, rounded to a frame. */
export const startOf = (name: ShotName): number => Math.round(exactStarts[position(name)] ?? 0)

/** The whole film, in frames. */
export const total = Math.round(exactStarts[shots.length] ?? 0)

/**
 * A shot's frames: its bars, and the next shot's transition, which overlaps its end. With the
 * overlap counted here, the next shot still starts on its bar line.
 */
export const lengthOf = (name: ShotName): number => {
  const index = position(name)
  const next = shots[index + 1]
  const overlap = next !== undefined && "transition" in next ? next.transition.durationInFrames : 0
  return Math.round(exactStarts[index + 1] ?? 0) - startOf(name) + overlap
}

/** Every beat of the film, in seconds: for the rhythm report's `--beats`. */
export const beats = (): ReadonlyArray<number> =>
  shots.flatMap((shot, index) =>
    Array.from({ length: shot.bars * 4 }, (_, beat) => ((exactStarts[index] ?? 0) + beat * beatFrames(index)) / fps),
  )

export interface Beat {
  /** Beats since the film started. */
  readonly index: number
  /** Frames since the last beat, and how far through the beat that is, from 0 to 1. */
  readonly age: number
  readonly phase: number
  /** Whether it's the first beat of a bar. */
  readonly downbeat: boolean
}

/** The beat at a frame of the film. */
export const beatAt = (frame: number): Beat => {
  let index = 0
  for (let shot = 0; shot < shots.length; shot++) {
    const from = exactStarts[shot] ?? 0
    const to = exactStarts[shot + 1] ?? 0
    const length = beatFrames(shot)
    const count = shots[shot]?.bars ?? 0
    if (frame < to || shot === shots.length - 1) {
      const within = Math.max(0, Math.min(count * 4 - 1, Math.floor((frame - from) / length)))
      const age = frame - (from + within * length)
      return { index: index + within, age, phase: age / length, downbeat: within % 4 === 0 }
    }
    index += count * 4
  }
  return { index: 0, age: 0, phase: 0, downbeat: true }
}

/** A flash that peaks on every beat and dies out over `frames`: a light, a scale, a shake. */
export const pulse = (frame: number, frames = 6): number => Math.max(0, 1 - beatAt(frame).age / frames)
