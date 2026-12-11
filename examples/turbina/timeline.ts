// Turbina's clock. The documentary is led by its voice: a shot of the pampa lasts what its script
// takes, and has no row here. The trip is led by its music: each of its shots lasts whole bars at
// the tempo in effect, 120, then 150, then 180, so every cut lands on a downbeat. Turbina.ts sets
// that tempo and holds each shot for its bars, the score plays each shot's section on the same beat
// lines, and a shot reads the beat from the cut. Nothing here is in seconds.

export const fps = 30
export const width = 1920
export const height = 1080

/**
 * The shots that keep a beat, in order, by their views' names: how many bars each lasts and the
 * tempo from it on. Efecto's and Fin's bars start where their scripts end, when the beat comes in.
 */
export const shots = [
  /** A bar of the peak, before anything makes sense. */
  { name: "Avance", bars: 1, bpm: 180 },
  { name: "Efecto", bars: 4, bpm: 120 },
  { name: "Bit", bars: 4 },
  { name: "Manada", bars: 6 },
  { name: "Muuu", bars: 4 },
  { name: "Tele", bars: 7, bpm: 150 },
  { name: "Fractal", bars: 5 },
  /** Ten bars of the turbine, until the tape stops, then half a bar of white. */
  { name: "Turbina", bars: 10.5, bpm: 180 },
  /** The title, on the beat that comes back. */
  { name: "Fin", bars: 1.5, bpm: 120 },
] as const satisfies ReadonlyArray<{ readonly name: string; readonly bars: number; readonly bpm?: number }>

export type ShotName = (typeof shots)[number]["name"]

/** A shot that keeps a beat, as the table has it. */
export const shot = (name: ShotName): (typeof shots)[number] =>
  shots.find((candidate) => candidate.name === name) ?? shots[0]

/** How many beats a shot lasts, four to a bar. */
export const beatsOf = (name: ShotName): number => shot(name).bars * 4

/** The tempo the pampa keeps, where nothing plays to a beat: a chord of its bed a bar, a heartbeat a beat. */
export const pampa = 60

/** The turbine says its name on this beat of its shot: the build before it, the peak from it. */
export const drop = 10

/** The cold open is a bar of the peak: the one that starts on this beat of the turbine's shot. */
export const avance = 26
