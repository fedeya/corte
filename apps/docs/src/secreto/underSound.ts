// The terminal's sound, under the page: a low hum, the keys, a drop under Clac's dark face, and three
// recordings, the voice in the can, Clac's chuckle and his band. One AudioContext while the terminal
// is open, let out by the first key or tap, as a browser asks.

import { Clock, Context, Effect, Layer, Option, Schema, type Scope } from "effect"

export const Recording = Schema.Literals(["can", "chuckle", "band"])
export type Recording = typeof Recording.Type

const files: Record<Recording, string> = {
  can: "/under/can.mp3",
  chuckle: "/under/chuckle-2.mp3",
  band: "/rollo/clac-band.mp3",
}
/** Each recording's level, so they sit together. */
const levels: Record<Recording, number> = { can: 1.6, chuckle: 0.7, band: 0.5 }

/** A recording that didn't load or decode: the terminal plays on without it. */
class RecordingMissing extends Schema.TaggedError<RecordingMissing>("docs/RecordingMissing")("RecordingMissing", {
  recording: Recording,
  cause: Schema.Defect(),
}) {}

/** A recording playing: its length, and how to slow it or fade it out. */
export interface Playing {
  readonly seconds: number
  readonly rate: (rate: number) => Effect.Effect<void>
  readonly fade: Effect.Effect<void>
}

export class UnderSound extends Context.Service<
  UnderSound,
  {
    /** Opens the context for as long as `scope` is: the hum comes up, the recordings decode. */
    readonly open: Effect.Effect<void, never, Scope.Scope>
    /** A key, typed. */
    readonly key: Effect.Effect<void>
    /** Under the dark face: a drop in the floor. */
    readonly boom: Effect.Effect<void>
    /** Plays a recording, once it has decoded, waiting up to `wait` for it; nothing when it hasn't. */
    readonly play: (
      recording: Recording,
      options?: { readonly gain?: number; readonly loop?: boolean; readonly wait?: number },
    ) => Effect.Effect<Option.Option<Playing>>
  }
>()("docs/UnderSound") {
  static readonly layer = Layer.sync(UnderSound, () => {
    let on: { audio: AudioContext; out: GainNode; noise: AudioBuffer; buffers: Map<Recording, AudioBuffer> } | undefined

    const burst = (type: BiquadFilterType, freq: number, q: number, attack: number, decay: number, gain: number) => {
      if (on === undefined) return
      const t = on.audio.currentTime
      const source = on.audio.createBufferSource()
      source.buffer = on.noise
      const filter = on.audio.createBiquadFilter()
      filter.type = type
      filter.frequency.value = freq
      filter.Q.value = q
      const envelope = on.audio.createGain()
      envelope.gain.setValueAtTime(0.0001, t)
      envelope.gain.exponentialRampToValueAtTime(gain, t + attack)
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
      source.connect(filter).connect(envelope).connect(on.out)
      source.start(t, (t * 7.3) % 1.5)
      source.stop(t + attack + decay + 0.05)
    }

    /** Fetches and decodes a recording, given up if the terminal closes first. */
    const load = (audio: AudioContext, buffers: Map<Recording, AudioBuffer>, recording: Recording) =>
      Effect.tryPromise({
        try: async (signal) => {
          const response = await fetch(files[recording], { signal })
          if (!response.ok) throw new Error(`${files[recording]}: ${response.status}`)
          return audio.decodeAudioData(await response.arrayBuffer())
        },
        catch: (cause) => new RecordingMissing({ recording, cause }),
      }).pipe(
        Effect.map((buffer) => buffers.set(recording, buffer)),
        // A recording that doesn't load stays silent: the terminal goes on without it.
        Effect.ignore,
      )

    const opened = Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof AudioContext === "undefined") return
        const audio = new AudioContext()
        const limiter = audio.createDynamicsCompressor()
        limiter.threshold.value = -10
        limiter.ratio.value = 4
        limiter.connect(audio.destination)
        const out = audio.createGain()
        out.gain.value = 0.9
        out.connect(limiter)
        const noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate)
        const data = noise.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
        const buffers = new Map<Recording, AudioBuffer>()
        on = { audio, out, noise, buffers }
        // The dark under the page: only a hum, low.
        const hum = audio.createOscillator()
        hum.frequency.value = 41
        const level = audio.createGain()
        level.gain.value = 0.0001
        level.gain.setTargetAtTime(0.12, audio.currentTime, 1.5)
        hum.connect(level).connect(out)
        hum.start()
        const wake = () => void audio.resume().catch(() => undefined)
        window.addEventListener("pointerdown", wake, { capture: true })
        window.addEventListener("keydown", wake, { capture: true })
        return {
          audio,
          buffers,
          close: () => {
            window.removeEventListener("pointerdown", wake, { capture: true })
            window.removeEventListener("keydown", wake, { capture: true })
            on = undefined
            void audio.close().catch(() => undefined)
          },
        }
      }),
      (opened) => Effect.sync(() => opened?.close()),
    )

    // The recordings load in the terminal's scope: leaving it stops their downloads.
    const open = Effect.gen(function* () {
      const context = yield* opened
      if (context === undefined) return
      yield* Effect.forEach(Recording.literals, (recording) => load(context.audio, context.buffers, recording), {
        concurrency: "unbounded",
        discard: true,
      }).pipe(Effect.forkScoped)
    })

    const decoded = (recording: Recording, wait: number) =>
      Effect.gen(function* () {
        const from = yield* Clock.currentTimeMillis
        while (true) {
          const buffer = on?.buffers.get(recording)
          if (buffer !== undefined) return Option.some(buffer)
          if ((yield* Clock.currentTimeMillis) - from >= wait) return Option.none<AudioBuffer>()
          yield* Effect.sleep("60 millis")
        }
      })

    return UnderSound.of({
      open,
      key: Effect.sync(() => burst("bandpass", 3500 + Math.random() * 1500, 3, 0.002, 0.012, 0.08)),
      boom: Effect.sync(() => {
        if (on === undefined) return
        const t = on.audio.currentTime
        const drop = on.audio.createOscillator()
        drop.frequency.setValueAtTime(60, t)
        drop.frequency.exponentialRampToValueAtTime(28, t + 1.2)
        const envelope = on.audio.createGain()
        envelope.gain.setValueAtTime(0.0001, t)
        envelope.gain.exponentialRampToValueAtTime(0.6, t + 0.003)
        envelope.gain.exponentialRampToValueAtTime(0.0001, t + 1.2)
        drop.connect(envelope).connect(on.out)
        drop.start(t)
        drop.stop(t + 1.3)
        burst("lowpass", 200, 1, 0.01, 0.8, 0.3)
      }),
      play: (recording, { gain = 1, loop = false, wait = 0 } = {}) =>
        decoded(recording, wait).pipe(
          Effect.map(
            Option.flatMap((buffer) => {
              if (on === undefined) return Option.none()
              const { audio, out } = on
              const source = audio.createBufferSource()
              source.buffer = buffer
              source.loop = loop
              const level = audio.createGain()
              level.gain.value = gain * levels[recording]
              source.connect(level).connect(out)
              source.start()
              return Option.some<Playing>({
                seconds: buffer.duration,
                rate: (rate) => Effect.sync(() => source.playbackRate.setValueAtTime(rate, audio.currentTime)),
                fade: Effect.sync(() => level.gain.setTargetAtTime(0, audio.currentTime, 0.35)),
              })
            }),
          ),
        ),
    })
  })
}
