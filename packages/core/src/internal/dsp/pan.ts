import type { Channels, Param } from "./filters.ts"

// Where a sound sits left to right. One channel goes by the constant-power pan law: all of it in one
// ear at a side, as much in each in the middle, 3 dB down, which is how a clip of one channel already
// comes into the mix. Two go by the W3C's StereoPannerNode (Web Audio API, §1.31): in the middle as
// they are, toward a side the other ear's channel folded into that one's, by the same law.

/**
 * How much of each channel each ear hears at `pan`, from -1 to 1, for one channel when `mono`:
 * `[leftOfLeft, leftOfRight, rightOfLeft, rightOfRight]`, one channel's in the first and third.
 */
export const panWeights = (pan: number, mono: boolean): readonly [number, number, number, number] => {
  const p = Math.min(1, Math.max(-1, pan))
  if (mono) {
    const angle = ((p + 1) * Math.PI) / 4
    return [Math.SQRT2 * Math.cos(angle), 0, Math.SQRT2 * Math.sin(angle), 0]
  }
  const angle = ((p <= 0 ? p + 1 : p) * Math.PI) / 2
  return p <= 0 ? [1, Math.cos(angle), 0, Math.sin(angle)] : [Math.cos(angle), 0, Math.sin(angle), 1]
}

/**
 * One sample, `left` and `right` or `left` alone for one channel, set at `pan`, from -1 to 1: what
 * each ear hears of it.
 */
export const panSample = (left: number, right: number | undefined, pan: number): readonly [number, number] => {
  const p = Math.min(1, Math.max(-1, pan))
  if (right === undefined) {
    const angle = ((p + 1) * Math.PI) / 4
    const sample = left * Math.SQRT2
    return [sample * Math.cos(angle), sample * Math.sin(angle)]
  }
  const angle = ((p <= 0 ? p + 1 : p) * Math.PI) / 2
  return p <= 0
    ? [left + right * Math.cos(angle), right * Math.sin(angle)]
    : [left * Math.cos(angle), right + left * Math.sin(angle)]
}

/**
 * `channels` set left to right at `pan` at each of their samples. Unpanned, one channel stays one, so
 * a pan further on, a nest's, still pans it by its own law.
 */
export const panned = (channels: Channels, pan: Param | undefined): Channels => {
  const [left, right] = channels
  if (left === undefined) return []
  if (pan === undefined || pan === 0) return channels
  const panAt = typeof pan === "number" ? () => pan : pan
  const length = Math.max(left.length, right?.length ?? 0)
  const [toLeft, toRight] = [new Float32Array(length), new Float32Array(length)]
  for (let index = 0; index < length; index++) {
    const [l, r] = panSample(left[index] ?? 0, right === undefined ? undefined : (right[index] ?? 0), panAt(index))
    toLeft[index] = l
    toRight[index] = r
  }
  return [toLeft, toRight]
}
