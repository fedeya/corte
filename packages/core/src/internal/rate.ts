import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

// A frame rate, exact. A rate is a whole number of frames a second, or one slowed by 1.001, as NTSC
// slowed 30 to 29.97…: k × 1000 / 1001. Each is a double JavaScript holds, `30000 / 1001`, and maps
// back to its ratio, `{ frames: 30000, per: 1001 }`, so every count of frames, flicks and samples is
// done here in integers, BigInt where it can pass 2^53. Its own module so `Moment`, the mix and the
// renderers share it without a cycle; it's public as `Moment.FrameRate`.

/** Flicks in a second: `Moment.flicksPerSecond`. */
export const flicksPerSecond = 705_600_000
const flicks = BigInt(flicksPerSecond)

// How close a number has to be to k / 1.001 to be it: a few ulps of how it was worked out, as
// `30 / 1.001` or `24000 / 1001 * 1.25`, and far from `29.97`, which is 3e-5 away.
const tolerance = 1e-9

/**
 * The rate a number is, as the double corte keeps it: a whole number of frames a second as it is,
 * and anything within a hair of k / 1.001 as `k * 1000 / 1001`. `undefined` for any other number.
 */
export const snap = (fps: number): number | undefined => {
  if (!Number.isFinite(fps) || fps <= 0) return undefined
  if (Number.isSafeInteger(fps)) return fps
  const k = Math.round(fps * 1.001)
  if (k < 1 || !Number.isSafeInteger(k * 1000)) return undefined
  const canonical = (k * 1000) / 1001
  return Math.abs(fps - canonical) <= canonical * tolerance ? canonical : undefined
}

/** Whether a number is a rate as corte keeps it: what `snap` gives back unchanged. */
const isCanonical = (fps: number) => snap(fps) === fps

/** Why a number isn't a rate, and what to write instead. */
export const problem = (fps: number): string => {
  const kinds = "a whole number of frames a second, such as 30, or one slowed by 1.001 for NTSC, such as 30000 / 1001"
  if (!Number.isFinite(fps) || fps <= 0) return `${fps} isn't a rate to count a film in: a frame rate is ${kinds}`
  const k = Math.round(fps * 1.001)
  if (k >= 1 && Math.abs(fps * 1.001 - k) < 0.001 * k && !Number.isSafeInteger(fps)) {
    const ntsc = Number(((k * 1000) / 1001).toFixed(3))
    return `${fps} isn't a frame rate corte keeps exactly: write ${k * 1000} / 1001, or ${k} / 1.001, for NTSC's ${ntsc} fps, or ${k} for ${k} frames a second`
  }
  return `${fps} isn't a frame rate corte keeps exactly: a rate is ${kinds}`
}

const Canonical = Schema.Finite.check(Schema.makeFilter((fps: number) => isCanonical(fps) || problem(fps))).pipe(
  Schema.brand("FrameRate"),
)

/**
 * A frame rate: a whole number of frames a second, such as `30`, or one slowed by 1.001 for NTSC,
 * written as the division, `30000 / 1001` (29.97…) or `24000 / 1001` (23.976…). The double that
 * division gives maps back to its ratio, so corte counts frames, flicks and samples at it exactly.
 *
 * Decoding a number snaps it: `30 / 1.001`, `30000 / 1001` and `24000 / 1001 * 1.25` all decode to
 * `30000 / 1001`. `29.97`, `23.976` and `12.5` aren't rates corte keeps exactly, and fail with a
 * message that says what to write. `FrameRate.make` takes a rate as corte keeps it, a whole number
 * or `k * 1000 / 1001`, for a literal; a film's `video` takes a plain number and decodes it.
 *
 * It's a number: what counts frames, as `Video.frame(now) / now.fps` does, reads it as one. What counts with a rate, `Moment.toFrame`, `fromFrame` and `formatTimecode`,
 * takes this brand, so a sample rate can't be passed for it.
 *
 * ```ts
 * import { Moment } from "corte-video"
 * import { Schema } from "effect"
 *
 * export const thirty = Moment.FrameRate.make(30)
 * export const ntsc = Moment.FrameRate.make(30000 / 1001)
 * // Decoding snaps a rate worked out another way.
 * export const same = Schema.decodeUnknownSync(Moment.FrameRate)(30 / 1.001) === ntsc
 * ```
 *
 * @category models
 */
export const FrameRate = Schema.Finite.pipe(
  Schema.decodeTo(
    Canonical,
    SchemaTransformation.transform({ decode: (fps: number) => snap(fps) ?? fps, encode: (fps: number) => fps }),
  ),
).annotate({ expected: "a frame rate, such as 30 or 30000 / 1001" })
export type FrameRate = typeof FrameRate.Type

/** A rate's exact ratio: `frames` frames every `per` seconds, `per` 1 or 1001. */
export interface Ratio {
  readonly frames: bigint
  readonly per: bigint
}

/**
 * The ratio of a rate. A number that isn't one, which only a cast gets here, throws an
 * `IllegalArgumentError` that says what to write.
 */
export const ratioOf = (fps: number): Ratio => {
  if (!isCanonical(fps)) throw new Cause.IllegalArgumentError(problem(fps))
  return Number.isSafeInteger(fps)
    ? { frames: BigInt(fps), per: 1n }
    : { frames: BigInt(Math.round(fps * 1.001)) * 1000n, per: 1001n }
}

/** Whether a number is a rate, without throwing. */
export const isRate = isCanonical

/** The rate as FFmpeg and ffprobe write it: `30`, `30000/1001`. */
export const ratio = (fps: number): string => {
  const { frames, per } = ratioOf(fps)
  return per === 1n ? String(frames) : `${frames}/${per}`
}

/** The rate for a person to read, in messages and output: `30 fps`, `29.97 fps (30000/1001)`. */
export const format = (fps: number): string => {
  const { per } = ratioOf(fps)
  return per === 1n ? `${fps} fps` : `${Number(fps.toFixed(3))} fps (${ratio(fps)})`
}

/** How long a frame lasts, for a message: `1/30 of a second`, `1001/30000 of a second`. */
export const frameLength = (fps: number): string => {
  const { frames, per } = ratioOf(fps)
  return `${per}/${frames} of a second`
}

/** The frames a timecode second counts, non-drop-frame: 30 at 30000/1001, 24 at 24000/1001. */
export const nominal = (fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(per === 1n ? frames : frames / 1000n)
}

// Exact integer division, rounding down or up, for negatives too.
export const floorDiv = (a: bigint, b: bigint): bigint => (a >= 0n ? a / b : -((-a + b - 1n) / b))
export const ceilDiv = (a: bigint, b: bigint): bigint => -floorDiv(-a, b)
// The nearest whole number to a / b, a half up, as `Math.round` rounds.
const roundDiv = (a: bigint, b: bigint): bigint => floorDiv(2n * a + b, 2n * b)

/**
 * Where frame `frame` starts, in flicks: its first whole flick. A frame between two, as slow motion
 * draws, is the flick at or after it.
 */
export const frameStart = (frame: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number.isSafeInteger(frame)
    ? Number(ceilDiv(BigInt(frame) * flicks * per, frames))
    : // Over the ratio, not the double, so half a frame at 30000/1001 is a whole number of flicks.
      Math.ceil((frame * flicksPerSecond * Number(per)) / Number(frames))
}

/** The frame a flick falls in. */
export const frameOf = (flick: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(floorDiv(BigInt(flick) * frames, flicks * per))
}

/**
 * The flick `count` frames from `flick`, at or after it: exact for a whole number of frames, so a
 * frame's start moved by whole frames is another frame's start.
 */
export const shift = (flick: number, count: number, fps: number): number => {
  if (!Number.isSafeInteger(count)) {
    const { frames, per } = ratioOf(fps)
    return Math.ceil(flick + (count * flicksPerSecond * Number(per)) / Number(frames))
  }
  // Rounding a duration up and adding it to an already rounded frame start
  // can land one flick late. Keep the offset inside the frame instead.
  const frame = frameOf(flick, fps)
  const offset = flick - frameStart(frame, fps)
  const target = frame + count
  const start = frameStart(target, fps)
  return offset === 0 ? start : Math.min(start + offset, frameStart(target + 1, fps) - 1)
}

/**
 * The sample frame `frame`'s sound starts on at `sampleRate`: the nearest to its start, as the mix
 * counts it. At a rate that divides the sample rate, the one it starts on.
 */
export const firstSample = (frame: number, sampleRate: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(roundDiv(BigInt(frame) * BigInt(sampleRate) * per, frames))
}

/** The first sample at or after frame `frame`'s start at `sampleRate`. */
export const sampleAtOrAfter = (frame: number, sampleRate: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(ceilDiv(BigInt(frame) * BigInt(sampleRate) * per, frames))
}

/** The frame sample `sample` falls in at `sampleRate`. */
export const frameOfSample = (sample: number, sampleRate: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(floorDiv(BigInt(sample) * frames, BigInt(sampleRate) * per))
}

/** The frames `count` samples at `sampleRate` reach into: the first whole number of frames that holds them. */
export const framesOfSamples = (count: number, sampleRate: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(ceilDiv(BigInt(count) * frames, BigInt(sampleRate) * per))
}

/** Where frame `frame` starts, to the nearest millisecond, a half up: for subtitles. */
export const millisOf = (frame: number, fps: number): number => {
  const { frames, per } = ratioOf(fps)
  return Number(roundDiv(BigInt(frame) * 1000n * per, frames))
}
