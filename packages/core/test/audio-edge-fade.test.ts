import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Layer, Schema } from "effect"
import { Film, Footage, Mix, Sound, Speech, Video } from "corte-video"
import { highpass } from "@corte/audio/Filters"
import { sampleRate } from "@corte/audio/Signal"
import { soundtrack } from "../src/audio/placements.ts"
import { mix, mixApart } from "../src/audio/soundtrack.ts"
import { services } from "../../../tests/support.ts"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"

// Automatic micro-fade on edges where corte cuts into or cuts off a waveform (#147):
// trims (from / to), stop, group stop, loops, nest placement windows, film start and film end.
// A sound played whole from its start to its end stays unchanged sample for sample.

const video = { width: 20, height: 20, fps: 30 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Show = Video.view({
  name: "Show",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip } = h.props
    return h.video.clip(clip, h.reads.time).geometry({ width: 20, height: 20 })
  },
})

class Narrator extends Speech.Voice<Narrator>()("edge-fade/Narrator") {}

// A 220 Hz cosine at -23 dBFS (peak ~0.0708): starts at its positive peak and repeats every 48000/220 samples.
const amplitude = 10 ** (-23 / 20)
const freq = 220
const cosineSamples = (seconds: number, rate = sampleRate) => {
  const count = Math.round(seconds * rate)
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i++) samples[i] = amplitude * Math.cos((2 * Math.PI * freq * i) / rate)
  return samples
}

// Find a time (seconds) near `target` where the 220 Hz cosine is at its positive peak (cos == 1).
const peakNear = (target: number) => Math.round(target * freq) / freq

// High-frequency (>4 kHz) RMS in dBFS inside a 10 ms window centered at `second`.
const highBandDbAt = (channel: Float32Array, second: number) => {
  const filtered = highpass([channel], sampleRate, 4000)[0]!
  const center = Math.round(second * sampleRate)
  const half = Math.round(0.005 * sampleRate)
  const from = Math.max(0, center - half)
  const to = Math.min(filtered.length, center + half)
  let energy = 0
  for (let i = from; i < to; i++) {
    const s = filtered[i] ?? 0
    energy += s * s
  }
  const rms = Math.sqrt(energy / Math.max(1, to - from))
  return rms === 0 ? -Infinity : 20 * Math.log10(rms)
}

const renderMix = <E, R = never>(timeline: () => Effect.Effect<unknown, E, Film.Timeline | R>, seconds = 1) =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(
      Film.make({
        video,
        timeline: () => Film.shot(Black, Effect.andThen(timeline(), Effect.sleep(`${seconds} seconds`))),
      }),
      undefined,
    )
    return mix({ ...soundtrack(prepared.layout, prepared.video.fps), video: prepared.video })[0]!
  }).pipe(Effect.provide(services))

describe("cut-edge micro-fade (#147)", () => {
  it.effect("leaves a sound played whole unchanged sample for sample", () =>
    Effect.gen(function* () {
      const raw = cosineSamples(0.5)
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [raw] })
      const audio = yield* renderMix(() => Sound.play(bed), 1)
      // Mono centered goes through constant-power pan (1 / sqrt(2)).
      for (let i = 0; i < raw.length; i++) {
        expect(audio[i]).toBeCloseTo(raw[i]! * Math.SQRT1_2, 6)
      }
      // First and last samples sit right at the non-zero waveform value, not faded to 0.
      expect(Math.abs(audio[0]!)).toBeGreaterThan(amplitude * 0.5)
      expect(Math.abs(audio[raw.length - 1]!)).toBeGreaterThan(amplitude * 0.5)
    }),
  )

  it.effect("fades trimmed from and to edges so cutting at a peak does not click above 4 kHz", () =>
    Effect.gen(function* () {
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [cosineSamples(1)] })
      const cutInAt = peakNear(0.2)
      const cutOutAt = peakNear(0.6)
      const clipDuration = cutOutAt - cutInAt
      const audio = yield* renderMix(
        () =>
          Effect.gen(function* () {
            yield* Effect.sleep("0.1 seconds")
            yield* Sound.play(bed, { from: `${cutInAt} seconds`, to: `${cutOutAt} seconds` })
          }),
        1,
      )
      // Unfaded peak cuts produce a ~+16 dB burst above 4 kHz; faded edges stay at or below the steady material around them.
      const around = highBandDbAt(audio, 0.1 + clipDuration / 2)
      expect(highBandDbAt(audio, 0.1)).toBeLessThanOrEqual(around + 1)
      expect(highBandDbAt(audio, 0.1 + clipDuration)).toBeLessThanOrEqual(around + 1)
      expect(highBandDbAt(audio, 0.1)).toBeLessThan(-75)
      expect(highBandDbAt(audio, 0.1 + clipDuration)).toBeLessThan(-75)
      // Middle of the trimmed clip stays at full level.
      const mid = Math.round((0.1 + clipDuration / 2) * sampleRate)
      let peak = 0
      for (let i = mid - 200; i < mid + 200; i++) peak = Math.max(peak, Math.abs(audio[i] ?? 0))
      expect(peak).toBeCloseTo(amplitude * Math.SQRT1_2, 3)
    }),
  )

  it.effect("fades a stopped sound and a stopped loop without clicking", () =>
    Effect.gen(function* () {
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [cosineSamples(1)] })
      const stopAt = peakNear(0.35)
      const stopped = yield* renderMix(
        () =>
          Effect.gen(function* () {
            const playing = yield* Sound.play(bed)
            yield* Effect.sleep(`${stopAt} seconds`)
            yield* playing.stop
          }),
        0.6,
      )
      expect(highBandDbAt(stopped, stopAt)).toBeLessThan(-80)

      const loopStopped = yield* renderMix(
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              const looping = yield* Sound.loop(bed)
              yield* Effect.sleep(`${stopAt} seconds`)
              yield* looping.stop
            }),
          ),
        0.6,
      )
      expect(highBandDbAt(loopStopped, stopAt)).toBeLessThan(-80)
    }),
  )

  it.effect("fades a sound cut by the film's start or end", () =>
    Effect.gen(function* () {
      const bed = Sound.fromSamples("bed", {
        sampleRate,
        channels: [cosineSamples(1)],
        points: { cue: Duration.seconds(peakNear(0.3)) },
      })
      // Cut by film start (placed before 0 via sync) and by film end (1s sound in a 0.5s film).
      const audio = yield* renderMix(() => Sound.play(bed, { sync: "cue" }), peakNear(0.5))
      expect(highBandDbAt(audio, 0)).toBeLessThan(-80)
      expect(highBandDbAt(audio, peakNear(0.5))).toBeLessThan(-80)
    }),
  )

  it.effect("fades a group bus cut by Mix.stop", () =>
    Effect.gen(function* () {
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [cosineSamples(1)] })
      const stopAt = peakNear(0.35)
      const group = Mix.group("beds", { role: "music", filters: [Mix.reverb({ tail: "0.4 seconds", wet: 0.4 })] })
      const audio = yield* renderMix(
        () =>
          Effect.gen(function* () {
            yield* Sound.play(bed, { through: group })
            yield* Effect.sleep(`${stopAt} seconds`)
            yield* Mix.stop(group)
          }),
        0.6,
      )
      const around = highBandDbAt(audio, stopAt / 2)
      expect(highBandDbAt(audio, stopAt)).toBeLessThanOrEqual(around + 1)
      expect(highBandDbAt(audio, stopAt)).toBeLessThan(-75)
    }),
  )

  it.effect("fades a voice line cut short by stop", () =>
    Effect.gen(function* () {
      const raw = cosineSamples(0.8)
      const wav = stereoPcm16(sampleRate, raw.length)
      for (let i = 0; i < raw.length; i++) {
        const sample = Math.round(raw[i]! * 32_767)
        wav.write(i, sample, sample)
      }
      const cast = Layer.succeed(Narrator, { speak: () => Effect.succeed([wav.bytes]), trim: false })
      const stopAt = peakNear(0.3)
      const audio = yield* renderMix(
        () =>
          Effect.gen(function* () {
            const line = yield* Narrator.say("Hold steady.")
            yield* Effect.sleep(`${stopAt} seconds`)
            yield* line.stop
          }),
        0.6,
      ).pipe(Effect.provide(cast))
      const around = highBandDbAt(audio, stopAt / 2)
      expect(highBandDbAt(audio, stopAt)).toBeLessThanOrEqual(around + 1)
      expect(highBandDbAt(audio, stopAt)).toBeLessThan(-75)
    }),
  )

  it.effect("fades a trimmed nest placement window", () =>
    Effect.gen(function* () {
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [cosineSamples(1)] })
      const cutInAt = peakNear(0.2)
      const cutOutAt = peakNear(0.6)
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Effect.gen(function* () {
              const inner = yield* Film.nest(
                "inner",
                Film.shot(Black, Effect.andThen(Sound.play(bed), Effect.sleep("1 second"))),
                { size: { width: 20, height: 20 } },
              )
              yield* Film.shot(Black, Effect.sleep("0.1 seconds"), { key: "lead" })
              yield* Film.shot(
                Show,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(inner, { from: `${cutInAt} seconds`, to: `${cutOutAt} seconds` })
                  yield* clip.ended
                  return { clip }
                }),
                { key: "clip" },
              )
              yield* Film.shot(Black, Effect.sleep("0.2 seconds"), { key: "tail" })
            }),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const audio = mix({ ...soundtrack(prepared.layout, prepared.video.fps), video: prepared.video })[0]!
      expect(highBandDbAt(audio, 0.1)).toBeLessThan(-80)
      expect(highBandDbAt(audio, 0.1 + (cutOutAt - cutInAt))).toBeLessThan(-80)
    }),
  )

  it.effect("does not distort an explicit fadeIn or fadeOut on a trimmed sound", () =>
    Effect.gen(function* () {
      const raw = new Float32Array(sampleRate).fill(0.2)
      const bed = Sound.fromSamples("bed", { sampleRate, channels: [raw] })
      const explicit = yield* renderMix(
        () =>
          Sound.play(bed, { from: "0.1 seconds", to: "0.6 seconds", fadeIn: "0.05 seconds", fadeOut: "0.05 seconds" }),
        0.6,
      )
      // At 2 ms (halfway through the 4 ms automatic ramp window), an explicit 50 ms fadeIn should
      // still match the explicit -60 dB linear-in-dB curve without a second ramp multiplied on top.
      const t = 0.002
      const expectedGain = 10 ** ((-60 + 60 * (t / 0.05)) / 20)
      expect(explicit[Math.round(t * sampleRate)]).toBeCloseTo(0.2 * Math.SQRT1_2 * expectedGain, 5)
    }),
  )

  it.effect("preserves the stopped bus edge fade in balance attribution during the final 4 ms", () =>
    Effect.gen(function* () {
      const a = Sound.fromSamples("a", { sampleRate, channels: [new Float32Array(sampleRate).fill(0.2)] })
      const b = Sound.fromSamples("b", { sampleRate, channels: [new Float32Array(sampleRate).fill(0.1)] })
      const stopAt = 0.2
      const group = Mix.group("beds", { role: "music" })
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          timeline: () =>
            Film.shot(
              Black,
              Effect.gen(function* () {
                // Sound `a` feeds a short reverb insert whose tail extends past the group stop,
                // while `b` starts after the insert closes so `splitLayer` separates them cleanly.
                yield* Sound.play(a, { through: group, fadeOut: "0.02 seconds" })
                yield* Effect.scoped(
                  Effect.gen(function* () {
                    yield* Mix.insertScoped(group, Mix.reverb({ tail: "0.3 seconds", wet: 0.3 }))
                    yield* Effect.sleep("0.05 seconds")
                  }),
                )
                yield* Effect.sleep("0.05 seconds")
                yield* Sound.play(b, { through: group, fadeOut: "0.02 seconds" })
                yield* Effect.sleep(`${stopAt - 0.1} seconds`)
                yield* Mix.stop(group)
                yield* Effect.sleep("0.2 seconds")
              }),
            ),
        }),
        undefined,
      ).pipe(Effect.provide(services))
      const mixed = mixApart({ ...soundtrack(prepared.layout, prepared.video.fps), video: prepared.video })
      const stopSample = Math.round(stopAt * sampleRate)
      // Compare a 1 ms window well before the stop against the final 1 ms inside the 4 ms bus edge fade.
      const steady = mixed.balance?.(
        { _tag: "Sound", index: 1, through: [] },
        "music",
        stopSample - 1000,
        stopSample - 952,
      )
      const tail = mixed.balance?.({ _tag: "Sound", index: 1, through: [] }, "music", stopSample - 48, stopSample)
      expect(steady?._tag).toBe("Measured")
      expect(tail?._tag).toBe("Measured")
      if (steady?._tag === "Measured" && tail?._tag === "Measured") {
        expect(tail.level).toBeLessThan(steady.level - 15)
      }
    }),
  )
})
