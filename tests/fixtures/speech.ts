import { type Film, Moment } from "corte-video"
import { stereoPcm16 } from "./wav.ts"

// A take of a line: a tone a twentieth of a second per character, between half seconds of silence.
export const toneOf = (text: string) => {
  const samples = Math.round((48_000 * text.length) / 20) + 48_000
  const tone = stereoPcm16(48_000, samples)
  for (let i = 24_000; i < samples - 24_000; i++) tone.write(i, 4000, 4000)
  return tone.bytes
}

// How long each line of a layout lasts, in seconds, to the millisecond.
export const lengths = ({ timing }: Pick<Film.Layout, "timing">) =>
  timing.lines.map(({ start, end }) => Math.round((Moment.toSeconds(end) - Moment.toSeconds(start)) * 1000) / 1000)
