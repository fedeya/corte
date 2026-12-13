// The mix's last stage: a look-ahead peak limiter that holds the sound under a ceiling between samples
// too, where a converter or an AAC encoder reaches past the loudest sample. The standard design
// (Zölzer, "DAFX", dynamics processing; Giannoulis, Massberg and Reiss, "Digital Dynamic Range
// Compressor Design", JAES 2012): the gain each sample needs, the least of it over the look-ahead,
// then a moving average as long as the look-ahead, so the gain is already down when the peak arrives.
// Past it the gain climbs back in a straight line, all the way up in `release` from wherever it was,
// as FFmpeg's alimiter, the mix's limiter before, was measured to do from outside: an exponential
// climb with `release` as its time constant left loud mixes a decibel quieter than they were.
//
// It runs as a stream: a film's sound goes in a block at a time and comes out as many samples later as
// the look-ahead needs, so a mix never holds more of the film than a block and that delay. The output
// keeps the input's timing: each sample comes out with its own index.

import type { Channels } from "./filters.ts"
import { before, louder } from "./oversample.ts"

// A point between two samples is a weighted sum of the samples from 15 before to 16 after (BS.1770-4,
// Annex 2). Holding the gain down that far either side of a peak scales every sample in the sum alike,
// so the point comes down with them.
const reach = before + 1

// How many samples after a point between two samples its sum reads: it can only be worked out once they
// have come in.
const after = before + 2

/** The ceiling (linear, true peak), how far ahead the gain comes down and how long it takes to come back, in ms. */
export interface Limit {
  readonly ceiling: number
  readonly attack: number
  readonly release: number
}

const attackSamples = (sampleRate: number, attack: number) => Math.max(1, Math.round((attack / 1000) * sampleRate))

// A new peak can affect gain up to lag samples earlier, and the point that
// sees it may itself be reach samples earlier. Include the whole filter on
// both sides and a sample of unity gain before the first possible attack.
export const leadIn = (sampleRate: number, limit: Limit) => attackSamples(sampleRate, limit.attack) + 3 * reach

/**
 * The extreme of a stream of values over a window from `back` before each to `ahead` after it, the
 * window cut at the stream's ends: the least with `lower`, else the most. A queue of indices whose
 * values only get less extreme from the front, so each value enters and leaves once. Values go in a
 * run at a time, each index's extreme coming out as soon as its window has, or once the stream ends.
 */
const sliding = (back: number, ahead: number, lower: boolean) => {
  const size = 2 ** Math.ceil(Math.log2(back + ahead + 2))
  const mask = size - 1
  const indices = new Float64Array(size)
  const values = new Float32Array(size)
  let [front, end, entered, produced] = [0, 0, 0, 0]
  // Each index's extreme up to `until`, written to `out` at the index less `shift`.
  const produce = (until: number, out: Float32Array, shift: number) => {
    for (; produced < until; produced++) {
      while ((indices[front & mask] ?? 0) < produced - back) front++
      out[produced - shift] = values[front & mask] ?? 0
    }
  }
  return {
    produced: () => produced,
    /** The next `count` values from `source` at `at` in, and the extremes whose window is complete out. */
    feed: (source: Float32Array, at: number, count: number, out: Float32Array, shift: number) => {
      for (let index = at; index < at + count; index++) {
        const value = source[index] ?? 0
        while (end > front) {
          const last = values[(end - 1) & mask] ?? 0
          if (lower ? last < value : last > value) break
          end--
        }
        indices[end & mask] = entered
        values[end & mask] = value
        end++
        entered++
        produce(entered - ahead, out, shift)
      }
    },
    /** The extremes of the last values, their windows cut at the stream's end. */
    finish: (out: Float32Array, shift: number) => produce(entered, out, shift),
  }
}

/**
 * A limiter for a sound `length` samples long that comes in a block at a time: `push` takes the
 * next `count` samples of each channel, and `emit` is given each run of samples as they're done, with
 * the index of the first, in order; `finish` gives the rest. Every channel takes the same gain.
 * Among the samples from `watch.from` up to `watch.to` (all of them by default), `loudest` is the
 * loudest level it heard, between samples too, and `deepest` the least gain it gave any, its release
 * from a peak before them included.
 */
export const limiting = (
  sampleRate: number,
  { ceiling, attack, release }: Limit,
  {
    channels,
    length,
    watch = { from: 0, to: length },
    gains: history,
  }: {
    readonly channels: number
    readonly length: number
    /** Optional gain history relative to the watched samples, for playback metering. */
    readonly gains?: Float32Array | undefined
    readonly watch?: { readonly from: number; readonly to: number } | undefined
  },
  emit: (out: Channels, at: number, count: number) => void,
) => {
  const ahead = attackSamples(sampleRate, attack)
  // A sample's gain is the least any sample needs from `reach` before it to `lag` after it.
  const lag = ahead - 1 + reach
  const releasing = Math.max(1, (release / 1000) * sampleRate)

  // What's come in and not yet gone out, from the absolute index `base`: the samples; the loudest of
  // any channel at each (`raw`); the same with the points after it (`levels`); the loudest sample of
  // each window (`windows`); the floor below which a point there can't matter (`floors`); and the
  // loudest level of each window (`held`), which gives the gain.
  let capacity = 1 << 14
  let samples = Array.from({ length: channels }, () => new Float32Array(capacity))
  let raw = new Float32Array(capacity)
  let levels = new Float32Array(capacity)
  // Which quarter sample raised a level. Between samples the point raises both
  // neighbours, so its offset from the second one is negative.
  let offsets = new Int8Array(capacity)
  let windows = new Float32Array(capacity)
  let floors = new Float32Array(capacity)
  let held = new Float32Array(capacity)
  let out = Array.from({ length: channels }, () => new Float32Array(capacity))
  let base = 0
  let received = 0
  // Points are worked out up to here, and the samples before here have gone out.
  let pointed = 0
  let done = 0

  // A point between two samples only lowers a gain where it is louder than every sample of a window it
  // falls in: a point after `index` counts at `index` and the next, and the windows that hold either
  // run from `lag` before `index` to `reach` after the next. So its floor is the least, over those
  // windows, of the loudest sample in each, and only points over it are worked out.
  const windowed = sliding(reach, lag, false)
  const floor = sliding(lag, reach + 1, true)
  const window = sliding(reach, lag, false)

  // The gain's own state: the envelope, its climb, and the moving average of how far down it is.
  const recent = new Float32Array(ahead)
  let previous = 1
  let climb = 0
  let reduction = 0
  let reducing = 0
  let heard = 0
  let deepest = 1
  let trigger = 0
  let deepestAt: number | undefined

  // Room for `more` samples: what no point or window reads any more is dropped from the front.
  const room = (more: number) => {
    const keep = Math.max(0, Math.min(done, pointed - before - 1))
    if (keep > base) {
      const [shift, kept] = [keep - base, received - base]
      for (const array of [...samples, raw, levels, offsets, windows, floors]) array.copyWithin(0, shift, kept)
      base = keep
    }
    if (received - base + more <= capacity) return
    while (received - base + more > capacity) capacity *= 2
    const grow = (array: Float32Array) => {
      const grown = new Float32Array(capacity)
      grown.set(array.subarray(0, received - base))
      return grown
    }
    samples = samples.map(grow)
    raw = grow(raw)
    levels = grow(levels)
    const larger = new Int8Array(capacity)
    larger.set(offsets)
    offsets = larger
    windows = grow(windows)
    floors = grow(floors)
    held = new Float32Array(capacity)
    out = out.map(() => new Float32Array(capacity))
  }

  // Each loudest sample of a window that has come in, into the floors.
  let floorFed = 0
  const floorUp = () => {
    const fed = windowed.produced() - floorFed
    floor.feed(windows, floorFed - base, fed, floors, base)
    floorFed += fed
  }

  // The gains of every sample whose window of final levels is complete, and those samples out.
  const gains = () => {
    const first = done
    const last = window.produced()
    for (let index = first; index < last; index++) {
      const loudest = held[index - base] ?? 0
      if (index >= watch.from && index < watch.to && loudest > heard) heard = loudest
      const wanted = loudest > ceiling ? ceiling / loudest : 1
      if (wanted < previous) {
        climb = (1 - wanted) / releasing
        // After the first look-ahead window, only a new point entering on
        // the right can lower the envelope. Keep its time through release.
        const source = index === 0 ? levels.indexOf(loudest) : index + lag - base
        trigger = (base + source) * 4 + (offsets[source] ?? 0)
      }
      const envelope = wanted < previous ? wanted : Math.min(wanted, previous + climb)
      previous = envelope
      const down = 1 - envelope
      if (index === 0) {
        recent.fill(down)
        reduction = down * ahead
        reducing = down > 0 ? ahead : 0
      } else {
        const slot = index % ahead
        const gone = recent[slot] ?? 0
        recent[slot] = down
        reduction += down - gone
        reducing += (down > 0 ? 1 : 0) - (gone > 0 ? 1 : 0)
      }
      // The running sum drifts by rounding, so when nothing in the window is down it is zero again.
      if (reducing === 0) reduction = 0
      const gain = reducing === 0 ? 1 : 1 - reduction / ahead
      if (history !== undefined && index >= watch.from && index < watch.to) history[index - watch.from] = gain
      if (index >= watch.from && index < watch.to && gain < deepest) {
        deepest = gain
        deepestAt = trigger
      }
      for (let channel = 0; channel < channels; channel++) {
        const target = out[channel]
        const source = samples[channel]
        if (target === undefined || source === undefined) continue
        const scaled = (source[index - base] ?? 0) * gain
        target[index - first] = scaled > ceiling ? ceiling : scaled < -ceiling ? -ceiling : scaled
      }
    }
    if (last > first) {
      emit(out, first, last - first)
      done = last
    }
  }

  // The points between samples up to `to`, each raising the level of the samples it lies between; then
  // each final level into the window that gives the gain.
  const advance = (to: number) => {
    if (to <= pointed) return
    const from = Math.max(base, pointed - before)
    const end = Math.min(received, to + after)
    for (const channel of samples) {
      louder(
        channel.subarray(from - base, end - base),
        ceiling,
        (at, point) => {
          const index = from + (at >> 2)
          if (index < pointed || index >= to) return
          if (point > (levels[index - base] ?? 0)) {
            levels[index - base] = point
            offsets[index - base] = at % 4
          }
          if (at % 4 !== 0 && index + 1 < length && point > (levels[index + 1 - base] ?? 0)) {
            levels[index + 1 - base] = point
            offsets[index + 1 - base] = (at % 4) - 4
          }
        },
        floors.subarray(from - base, end - base),
      )
    }
    // A level is final once the points on both sides of it are worked out: the one after it is among
    // them, and the one before it came earlier.
    window.feed(levels, pointed - base, to - pointed, held, base)
    pointed = to
  }

  return {
    loudest: () => heard,
    deepest: () => deepest,
    /** The quarter sample responsible for the deepest reduction, possibly before the selection. */
    deepestAt: () => deepestAt,
    push: (block: Channels, count: number) => {
      room(count)
      const at = received - base
      raw.fill(0, at, at + count)
      offsets.fill(0, at, at + count)
      for (let channel = 0; channel < channels; channel++) {
        const target = samples[channel]
        const source = block[channel]
        if (target === undefined || source === undefined) continue
        target.set(source.subarray(0, count), at)
        for (let index = 0; index < count; index++) {
          const sample = source[index] ?? 0
          const level = sample < 0 ? -sample : sample
          if (level > (raw[at + index] ?? 0)) raw[at + index] = level
        }
      }
      levels.set(raw.subarray(at, at + count), at)
      windowed.feed(raw, at, count, windows, base)
      floorUp()
      received += count
      advance(Math.min(floor.produced(), received - after))
      gains()
    },
    finish: () => {
      windowed.finish(windows, base)
      floorUp()
      floor.finish(floors, base)
      advance(length)
      window.finish(held, base)
      gains()
    },
  }
}

/**
 * `channels` held under `ceiling` (linear, true peak), linked so every channel takes the same gain.
 * `attack` is how far ahead the gain starts to come down, in milliseconds, and `release` how long it
 * takes to come back up from as far down as it went. A clip whose true peak is under the ceiling comes
 * out as it went in.
 */
export const limiter = (channels: Channels, sampleRate: number, limit: Limit): Channels => {
  const length = channels.reduce((longest, samples) => Math.max(longest, samples.length), 0)
  const result = channels.map(() => new Float32Array(length))
  const stream = limiting(sampleRate, limit, { channels: channels.length, length }, (out, at, count) => {
    for (const [channel, target] of result.entries()) {
      target.set((out[channel] ?? new Float32Array(0)).subarray(0, count), at)
    }
  })
  const block = 4096
  for (let start = 0; start < length; start += block) {
    const count = Math.min(block, length - start)
    stream.push(
      channels.map((samples) => samples.subarray(start, start + count)),
      count,
    )
  }
  stream.finish()
  return result
}
