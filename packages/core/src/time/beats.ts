import * as Moment from "../moment.ts"
import type { TempoChange } from "../film/timeline.ts"

// The film's beat grid, counted from its changes of tempo: `Cut.beat` reads a moment on it after
// the layout, and `Tempo.lines` reads each line as the timeline reaches it. Each change starts a grid
// of its own with a downbeat where it happens; the beat and bar before it end there, short.

/** A moment's place on the grid: its beat and bar since the film began, and its beat's lines. */
export interface Place {
  readonly index: number
  readonly bar: number
  readonly beat: number
  /** The line of its beat, in flicks. */
  readonly line: number
  /** The next line, or the next change of tempo when one comes first, in flicks. */
  readonly next: number
  readonly change: TempoChange
}

/**
 * The beat that has its line at `until` or before, on the grid of `changes`, in the order they were
 * made: of two at one moment, the last holds. `undefined` before the first change.
 */
export const placeOf = (changes: ReadonlyArray<TempoChange>, until: number): Place | undefined => {
  const sorted = [...changes].sort((a, b) => Moment.Order(a.at, b.at))
  let index = 0
  let bar = 0
  for (const [position, change] of sorted.entries()) {
    if (until < change.at.flicks) break
    const following = sorted[position + 1]
    const beatLength = (60 / change.bpm) * Moment.flicksPerSecond
    const barLength = beatLength * change.beatsPerBar
    // Lines at or before a flick, on a grid that starts with a downbeat at the change: a line is on
    // its nearest flick.
    const linesTo = (flicks: number, length: number) => Math.floor((flicks - change.at.flicks + 0.5) / length) + 1
    if (following !== undefined && until >= following.at.flicks) {
      index += linesTo(following.at.flicks - 1, beatLength)
      bar += linesTo(following.at.flicks - 1, barLength)
      continue
    }
    const beats = linesTo(until, beatLength) - 1
    const bars = linesTo(until, barLength) - 1
    return {
      index: index + beats,
      bar: bar + bars,
      beat: beats - bars * change.beatsPerBar,
      line: change.at.flicks + Math.round(beats * beatLength),
      next: Math.min(
        change.at.flicks + Math.round((beats + 1) * beatLength),
        following?.at.flicks ?? Number.POSITIVE_INFINITY,
      ),
      change,
    }
  }
  return undefined
}

/** A line of the grid: where a beat starts, in flicks, and whether a bar starts there too. */
export interface Line {
  readonly flicks: number
  readonly downbeat: boolean
}

/**
 * Every line of the grid of `changes` before `end`, in flicks, as `placeOf` places them: each change
 * starts a grid with a downbeat where it happens, and the last of two at one moment holds.
 */
export const linesOf = (changes: ReadonlyArray<TempoChange>, end: number): ReadonlyArray<Line> => {
  const sorted = [...changes].sort((a, b) => Moment.Order(a.at, b.at))
  const lines: Array<Line> = []
  for (const [position, change] of sorted.entries()) {
    const until = Math.min(end, sorted[position + 1]?.at.flicks ?? Number.POSITIVE_INFINITY)
    const beatLength = (60 / change.bpm) * Moment.flicksPerSecond
    for (let beat = 0; ; beat++) {
      const flicks = change.at.flicks + Math.round(beat * beatLength)
      if (flicks >= until) break
      lines.push({ flicks, downbeat: beat % change.beatsPerBar === 0 })
    }
  }
  return lines
}
