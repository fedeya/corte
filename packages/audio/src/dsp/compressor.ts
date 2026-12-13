import type { Channels } from "./filters.ts"

// `Mix.compress` and the music ducked under the voices: a feed-forward compressor after Giannoulis,
// Massberg and Reiss, "Digital Dynamic Range Compressor Design — A Tutorial and Analysis" (JAES
// 60(6), 2012). The level is measured, turned into decibels, put through the static gain computer
// with its quadratic soft knee, and only then smoothed, in decibels, by the smooth branching peak
// detector. Placing the detector in the log domain after the gain computer is what the paper
// recommends: a smooth envelope, no attack lag, and the knee as wide as it was asked to be. Of its
// smooth detectors, the branching one is taken over the decoupled one because its attack and
// release each reach 1 - 1/e of a step in exactly their own time constant, where the decoupled
// one smooths its release with its attack too, lengthening it: a film's settings mean what they say. All channels share
// one gain, from their combined level, so a stereo image doesn't move when the sound is turned down.

/** How a compressor reacts: where it starts, how hard it pushes, how fast it moves. */
export interface Ducking {
  readonly sampleRate: number
  /** The level, in dB, past which the sound is turned down. */
  readonly threshold: number
  /** How many dB of input above the threshold make one dB of output: 1 leaves the sound as it is. */
  readonly ratio: number
  /** The knee's whole width in dB, centred on the threshold, where the ratio eases in: 0 is a hard knee. */
  readonly knee: number
  /** The time constant, in ms, of the gain going down: a step is 63% of the way there after it. */
  readonly attack: number
  /** The time constant, in ms, of the gain coming back up. */
  readonly release: number
}

/** A compressor's settings, with the gain in dB that makes up for what it took away. */
export interface Compression extends Ducking {
  readonly makeup: number
}

// The level is a running mean square, the channels' powers averaged, doubled so a sine reads its
// peak: a full-scale sine is 0 dB, as AES17 counts dBFS. FFmpeg's compressor, which the mix used
// before, read a sine 0.7 dB under its peak at any pitch. A peak detector on the samples themselves
// would see a sine rise and fall twice a cycle, and the gain would chase it. The mean is two poles
// of 1.5 ms: short beside any attack, so the ballistics stay those of the attack and the release
// (a step's reduction lags by about a millisecond), and steep enough to hold a 1 kHz sine within a
// hundredth of a dB. Below about 200 Hz a sine's ripple gets through, the attack catches its crests
// and the release holds them, so a bass note reads up to a dB over its RMS, nearer its peak.
const averaging = 0.0015

// How many samples of the key are summed at once.
const block = 4096

const decibelsPerNeper = 20 / Math.LN10

/** The one-pole coefficient whose step response reaches 1 - 1/e in `seconds`, as the paper defines a time constant. */
const coefficient = (seconds: number, sampleRate: number) => (seconds > 0 ? Math.exp(-1 / (seconds * sampleRate)) : 0)

/** The gain computer on `over` dB past the threshold, `slope` being 1 - 1 / ratio. */
const curve = (over: number, slope: number, knee: number) => {
  if (2 * over <= -knee) return 0
  if (2 * over < knee) return (slope * (over + knee / 2) ** 2) / (2 * knee)
  return slope * over
}

/**
 * How many dB the gain computer turns a level of `level` dB down by: nothing below the knee, the
 * ratio's share of the excess above it, and between, the paper's quadratic soft knee, which meets
 * both with the same slope, so the curve has no corner a listener hears as the gain catching.
 */
export const reduction = (level: number, { threshold, ratio, knee }: Pick<Ducking, "threshold" | "ratio" | "knee">) =>
  curve(level - threshold, 1 - 1 / ratio, knee)

/**
 * A gain follower: given each sample's power summed over the key's channels, the gain that sample is
 * turned by, in linear terms, with `makeup` dB on top. It keeps its state from one block to the next,
 * so a whole film can be followed a block at a time.
 */
const follower = (settings: Ducking, makeup: number, channels: number, moving?: Moving) => {
  if (moving !== undefined) return movingFollower(settings, channels, moving)
  const { sampleRate, threshold, knee } = settings
  const mean = 1 - coefficient(averaging, sampleRate)
  const attack = coefficient(settings.attack / 1000, sampleRate)
  const release = coefficient(settings.release / 1000, sampleRate)
  // Below the knee's foot nothing is taken, so the logarithm is skipped there: in power, doubled
  // as the level is, against the foot in dB.
  const foot = 10 ** ((threshold - knee / 2) / 10)
  const doubled = 2 / Math.max(1, channels)
  const slope = 1 - 1 / settings.ratio
  // The two poles of the mean square.
  let smooth = 0
  let power = 0
  // The gain reduction in dB, the paper's y_L: zero is none.
  let held = 0
  return (sums: Float64Array, count: number, out: Float32Array) => {
    for (let index = 0; index < count; index++) {
      smooth += mean * ((sums[index] ?? 0) * doubled - smooth)
      power += mean * (smooth - power)
      const target = power > foot ? curve((decibelsPerNeper / 2) * Math.log(power) - threshold, slope, knee) : 0
      // The smooth branching peak detector: the attack's coefficient while the reduction grows,
      // the release's while it shrinks.
      held = target > held ? attack * held + (1 - attack) * target : release * held + (1 - release) * target
      out[index] = Math.exp((makeup - held) / decibelsPerNeper)
    }
  }
}

/** A compressor's threshold, ratio and makeup at each sample, from the first it follows. */
export type Moving = (index: number) => Pick<Compression, "threshold" | "ratio" | "makeup">

/** The follower with a threshold, a ratio and a makeup that move, each at the sample it turns. */
const movingFollower = (settings: Ducking, channels: number, moving: Moving) => {
  const { sampleRate, knee } = settings
  const mean = 1 - coefficient(averaging, sampleRate)
  const attack = coefficient(settings.attack / 1000, sampleRate)
  const release = coefficient(settings.release / 1000, sampleRate)
  const doubled = 2 / Math.max(1, channels)
  let smooth = 0
  let power = 0
  let held = 0
  let followed = 0
  return (sums: Float64Array, count: number, out: Float32Array) => {
    for (let index = 0; index < count; index++, followed++) {
      const { threshold, ratio, makeup } = moving(followed)
      smooth += mean * ((sums[index] ?? 0) * doubled - smooth)
      power += mean * (smooth - power)
      const target = power > 0 ? curve((decibelsPerNeper / 2) * Math.log(power) - threshold, 1 - 1 / ratio, knee) : 0
      held = target > held ? attack * held + (1 - attack) * target : release * held + (1 - release) * target
      out[index] = Math.exp((makeup - held) / decibelsPerNeper)
    }
  }
}

// Each sample's power from `start` to `end` of `key`, summed over its channels, into `sums`: a channel
// at a time, each only as far as it runs, since reading past a typed array's end would leave the
// engine's fast path.
const power = (key: Channels, start: number, end: number, sums: Float64Array) => {
  sums.fill(0)
  for (const channel of key) {
    const stop = Math.min(end, channel.length)
    for (let index = start; index < stop; index++) {
      const sample = channel[index] ?? 0
      sums[index - start] = (sums[index - start] ?? 0) + sample * sample
    }
  }
}

/**
 * The gain each sample of `main` is turned by, in linear terms, from the level of `key`, with
 * `makeup` dB on top. Where `key` runs out it counts as silence.
 */
const gains = (key: Channels, length: number, settings: Ducking, makeup: number, moving?: Moving): Float32Array => {
  const out = new Float32Array(length)
  const follow = follower(settings, makeup, key.length, moving)
  const sums = new Float64Array(Math.min(block, length))
  for (let start = 0; start < length; start += block) {
    const end = Math.min(length, start + block)
    power(key, start, end, sums)
    follow(sums, end - start, out.subarray(start, end))
  }
  return out
}

/**
 * The ducking a block at a time, for a mix that goes through a film in blocks: each call turns the
 * first `count` samples of `main` down in place, by how loud the same samples of `key` are, and
 * carries on from where the last call left off.
 */
export const ducker = (settings: Ducking, channels: number) => {
  const follow = follower(settings, 0, channels)
  let sums = new Float64Array(0)
  let gain = new Float32Array(0)
  return (main: Channels, key: Channels, count: number) => {
    if (sums.length < count) {
      sums = new Float64Array(count)
      gain = new Float32Array(count)
    }
    power(key, 0, count, sums)
    follow(sums, count, gain)
    for (const samples of main) {
      for (let index = 0; index < count; index++) samples[index] = (samples[index] ?? 0) * (gain[index] ?? 1)
    }
    return gain
  }
}

const apply = (channels: Channels, gain: Float32Array): Channels =>
  channels.map((samples) => {
    const out = new Float32Array(samples.length)
    for (let index = 0; index < samples.length; index++) out[index] = (samples[index] ?? 0) * (gain[index] ?? 1)
    return out
  })

const longest = (channels: Channels) => channels.reduce((length, samples) => Math.max(length, samples.length), 0)

/**
 * `channels` compressed together, by their own combined level, then made up by `makeup` dB; with
 * `moving`, by the threshold, ratio and makeup it gives at each sample instead.
 */
export const compress = (channels: Channels, settings: Compression, moving?: Moving): Channels =>
  apply(channels, gains(channels, longest(channels), settings, settings.makeup, moving))

/**
 * `main` turned down by how loud `key` is, as a sidechain: the music under the voices. `main` comes
 * back as long as it went in; where `key` is shorter, it counts as silence there.
 */
export const duck = (main: Channels, key: Channels, settings: Ducking): Channels =>
  apply(main, gains(key, longest(main), settings, 0))
