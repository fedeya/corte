// One clock for the picture and the music: a tempo map. Each shot lasts whole bars at the tempo
// in effect, so every cut lands on a downbeat; a shot with a `bpm` changes the tempo from there on,
// which is where escalation can live (a trip can run 120, then 150, then 180). Film.ts sets that
// tempo and holds each shot for its bars, the score plays each shot's section on the same beat
// lines, and a shot reads the beat from the cut, `Cut.beat`. Nothing here is in seconds: corte
// keeps the time a bar takes at each tempo.

export const fps = 30
export const width = 1920
export const height = 1080

/**
 * The shots, in order, by their views' names: how many bars each lasts, the tempo from it on (the
 * first sets the film's), and its key poses, the moments in the shot the animatic draws, in seconds
 * from its start, each held until the next (without them, the shot's middle). How a shot enters
 * over the one before is in Film.ts, beside it: most shots enter on a hard cut, and a transition is
 * a choice that has to mean something.
 */
export const shots = [
  { name: "Hook", bars: 2, bpm: 120 },
  { name: "Turn", bars: 4, poses: [0.7, 4] },
  { name: "Button", bars: 3, poses: [0.3, 2.3] },
  { name: "Landing", bars: 2, bpm: 100 },
] as const satisfies readonly [
  { readonly name: string; readonly bars: number; readonly bpm: number },
  ...ReadonlyArray<{
    readonly name: string
    readonly bars: number
    readonly bpm?: number
    readonly poses?: ReadonlyArray<number>
  }>,
]

export type ShotName = (typeof shots)[number]["name"]
