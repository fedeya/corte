import { Duration } from "effect"

// Turbina's timeline: every shot, how long it lasts, and the tempo of the trip. The documentary
// around it lasts seconds; the trip lasts beats, at 120, then 150, then 180, from where each shot's
// script sets its tempo. Turbina.ts holds each shot for its length, the score lays its music under
// the same table, and a shot reads the beat from the cut, so a cut and the beat it lands on never
// drift apart.

export const fps = 30
export const width = 1920
export const height = 1080

/** `count` frames of the picture, as time: a pause, or a lead, a few frames long. */
export const frames = (count: number): Duration.Duration => Duration.seconds(count / fps)

interface Shot {
  readonly name: string
  /** How long it lasts before its beats, if it has any. */
  readonly seconds?: number
  /** How many beats it lasts, after its seconds. */
  readonly beats?: number
  /** The tempo from its beats on: its script sets it where they start. */
  readonly bpm?: number
}

/** The shots, in order, by their views' names. */
const table = [
  /** A second and a half of the peak, before anything makes sense. */
  { name: "Avance", seconds: 1.5 },
  { name: "Pampas", seconds: 11.7 },
  { name: "Spot", seconds: 12.7 },
  { name: "Cubo", seconds: 12 },
  /** The texture takes effect, and six seconds in, the beat comes in. */
  { name: "Efecto", seconds: 6, beats: 16, bpm: 120 },
  { name: "Bit", beats: 16 },
  { name: "Manada", beats: 24 },
  { name: "Muuu", beats: 16 },
  { name: "Tele", beats: 28, bpm: 150 },
  { name: "Fractal", beats: 20 },
  /** Forty beats of the turbine, until the tape stops, then two of white. */
  { name: "Turbina", beats: 42, bpm: 180 },
  { name: "Bajon", seconds: 18.7 },
  /** The fox, and four seconds in, the title, on the beat that comes back. */
  { name: "Fin", seconds: 4, beats: 6, bpm: 120 },
] as const satisfies ReadonlyArray<Shot>

export type ShotName = (typeof table)[number]["name"]

export const shots: ReadonlyArray<Shot> = table

/** The tempo the film starts at, though nothing keeps it until the trip: the trip's first. */
export const bpm = shots.find((shot) => shot.bpm !== undefined)?.bpm ?? 120

const indexOf = (name: ShotName) => shots.findIndex((shot) => shot.name === name)

/** The tempo at the shot at `index`: its own, or the last one set before it. */
const bpmAt = (index: number): number => {
  for (let at = index; at >= 0; at--) {
    const tempo = shots[at]?.bpm
    if (tempo !== undefined) return tempo
  }
  return bpm
}

const lengthAt = (index: number): number => {
  const shot = shots[index]
  return (shot?.seconds ?? 0) + ((shot?.beats ?? 0) * 60) / bpmAt(index)
}

/** A shot, as the table has it. */
export const shot = (name: ShotName): Shot => shots[indexOf(name)] ?? { name }

/** How long a shot lasts, in seconds. */
export const lengthOf = (name: ShotName): number => lengthAt(indexOf(name))

/** Where a shot starts in the film, in seconds. */
export const startOf = (name: ShotName): number => {
  let at = 0
  for (let index = 0; index < indexOf(name); index++) at += lengthAt(index)
  return at
}

/** Where a shot's beats start in the film, in seconds: after its own seconds. */
export const beatsFrom = (name: ShotName): number => startOf(name) + (shot(name).seconds ?? 0)

/** Seconds in a beat at a shot's tempo. */
export const beatOf = (name: ShotName): number => 60 / bpmAt(indexOf(name))

/** The whole film, in seconds. */
export const total = shots.reduce((sum, _, index) => sum + lengthAt(index), 0)

/** Where the cold open comes from: this far into the turbine's shot, in seconds. */
export const avance = 8.9
