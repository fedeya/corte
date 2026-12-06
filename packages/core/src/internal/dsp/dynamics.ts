import { integrated, kWeighted } from "../loudness.ts"
import { type Channels, type Param, paramAt } from "./filters.ts"

// `Mix.gate` and `Mix.loudness`: a noise gate as Zölzer's "DAFX" (2nd ed., §4.2.3) draws it, and a
// clip brought to a loudness as ITU-R BS.1770 measures one.

const longest = (channels: Channels) => channels.reduce((length, samples) => Math.max(length, samples.length), 0)

// A gate opens over a millisecond, quick enough to keep a word's first consonant and slow enough not
// to click, and stays open for 10 ms after the sound was last over its threshold, longer than a
// period of anything over 100 Hz, so it doesn't chatter on a low note's every cycle.
const opening = 0.001
const holding = 0.01

/**
 * The sound silenced while every channel's samples are quieter than `threshold` dB below full
 * scale, by a gain that rises to 1 over a millisecond once one is louder and, held open for `holding`
 * past the last, falls to 0 over `release` seconds, both in straight lines.
 */
export const gate = (
  channels: Channels,
  sampleRate: number,
  { threshold, release }: { readonly threshold: Param; readonly release: number },
): Channels => {
  const length = longest(channels)
  const thresholdAt = paramAt(threshold)
  const [up, down] = [1 / Math.max(1, opening * sampleRate), 1 / Math.max(1, release * sampleRate)]
  const hold = Math.round(holding * sampleRate)
  const gain = new Float32Array(length)
  let level = 0
  let loud = Number.NEGATIVE_INFINITY
  for (let index = 0; index < length; index++) {
    let peak = 0
    for (const samples of channels) peak = Math.max(peak, Math.abs(samples[index] ?? 0))
    if (peak > 0 && 20 * Math.log10(peak) >= thresholdAt(index)) loud = index
    level = index - loud <= hold ? Math.min(1, level + up) : Math.max(0, level - down)
    gain[index] = level
  }
  return channels.map((samples) => samples.map((sample, index) => sample * (gain[index] ?? 0)))
}

/**
 * The sound turned up or down by one gain to `lufs`, its integrated loudness measured as BS.1770
 * measures a programme's: one channel as it's heard, in both ears. Silence, or a sound too quiet for
 * the measure's gate, stays as it is.
 */
export const loudness = (channels: Channels, lufs: number): Channels => {
  const [left, right] = channels
  if (left === undefined) return []
  const weighted = kWeighted(left)
  const measured = integrated(right === undefined ? [weighted, weighted] : [weighted, kWeighted(right)])
  if (!Number.isFinite(measured)) return channels.map((samples) => samples.slice())
  const gain = 10 ** ((lufs - measured) / 20)
  return channels.map((samples) => samples.map((sample) => sample * gain))
}
