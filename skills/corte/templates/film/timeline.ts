import { Duration } from "effect"

// One clock for the picture and the music: a tempo map. Each shot lasts whole bars at the tempo
// in effect, so every cut lands on a downbeat; a shot with a `bpm` changes the tempo from there on,
// which is where escalation can live (a trip can run 120, then 150, then 180). Film.ts sets that
// tempo and holds each shot for its bars, the score lays its bars under the same table, and a shot
// reads the beat from the cut, `Cut.beat`.

export const fps = 30
export const width = 1920
export const height = 1080

/** `count` frames of the picture, as time: to wait a few frames in a shot's script. */
export const frames = (count: number): Duration.Duration => Duration.seconds(count / fps)

/**
 * The shots, in order, by their views' names: how many bars each lasts, the tempo from it on, and
 * its key poses, the frames in the shot the animatic draws, each held until the next (without
 * them, the shot's middle frame). How a shot enters over the one before is in Film.ts, beside it:
 * most shots enter on a hard cut, and a transition is a choice that has to mean something.
 */
export const shots = [
  { name: "Hook", bars: 2, bpm: 120 },
  { name: "Turn", bars: 4, poses: [20, 120] },
  { name: "Button", bars: 3, poses: [10, 70] },
  { name: "Landing", bars: 2, bpm: 100 },
] as const satisfies ReadonlyArray<{
  readonly name: string
  readonly bars: number
  readonly bpm?: number
  readonly poses?: ReadonlyArray<number>
}>

export type ShotName = (typeof shots)[number]["name"]

/** The tempo of the shot at `index`: its own `bpm`, or the last one set before it. */
export const bpmAt = (index: number): number => {
  for (let at = Math.min(index, shots.length - 1); at >= 0; at--) {
    const shot = shots[at]
    if (shot !== undefined && "bpm" in shot) return shot.bpm
  }
  return 120
}

/** Seconds in a beat at the tempo of the shot at `index`. */
export const beatSeconds = (index: number) => 60 / bpmAt(index)

/** Where each shot starts in the film, in seconds, and where the film ends, last. */
const starts: Array<number> = [0]
for (const [index, shot] of shots.entries()) starts.push((starts[index] ?? 0) + shot.bars * 4 * beatSeconds(index))

/** Where a shot starts, in seconds: on its bar line. */
export const startOf = (name: ShotName): number => starts[shots.findIndex((shot) => shot.name === name)] ?? 0

/** The whole film, in seconds. */
export const total = starts[shots.length] ?? 0

/** Every beat of the film, in seconds: for the rhythm report's `--beats`. */
export const beats = (): ReadonlyArray<number> =>
  shots.flatMap((shot, index) =>
    Array.from({ length: shot.bars * 4 }, (_, beat) => (starts[index] ?? 0) + beat * beatSeconds(index)),
  )
