// The cut's sound: the cartoon's foley (in /cut/sound), the home's band, its other face and the
// projector's clatter (the home's own files, in /rollo), and the cuts themselves, synthesized (a snip
// is two bursts of filtered noise and a blade's ping). One AudioContext while the cut is on, let out
// by the reader's first click or key, as a browser asks: the slate waits for that click.

import { Clock, Context, Effect, Layer, Schema, type Scope } from "effect"

export const Recording = Schema.Literals([
  "clap",
  "tock",
  "slide-down",
  "slide-up",
  "thud",
  "crash",
  "chuckle-1",
  "sparkle",
  "swell",
  "bell",
  "roll",
  "two-bits",
  "clac-band",
  "clac-dark",
  "clatter",
])
export type Recording = typeof Recording.Type

/** The recordings the home already serves. */
const homes = new Set<Recording>(["clac-band", "clac-dark", "clatter"])
const fileOf = (recording: Recording) =>
  homes.has(recording) ? `/rollo/${recording}.mp3` : `/cut/sound/${recording}.mp3`

/** A recording that didn't load or decode: the cut plays on without it. */
class RecordingMissing extends Schema.TaggedError<RecordingMissing>("docs/CutRecordingMissing")("CutRecordingMissing", {
  recording: Recording,
  cause: Schema.Defect(),
}) {}

/** A sound looped under a scene: its level moved, or stopped. */
export interface Loop {
  readonly level: (to: number, seconds?: number) => Effect.Effect<void>
  readonly stop: (seconds?: number) => Effect.Effect<void>
}

/** The band and its other face, in sync: `dark(1)` lets the other one through. */
export interface Band extends Loop {
  readonly dark: (amount: number, seconds?: number) => Effect.Effect<void>
}

const silent: Band = { level: () => Effect.void, stop: () => Effect.void, dark: () => Effect.void }

export interface PlayOptions {
  readonly gain?: number
  readonly rate?: number
  readonly offset?: number
  readonly duration?: number
  readonly backwards?: boolean
}

export class CutSound extends Context.Service<
  CutSound,
  {
    /** Opens the context for as long as `scope` is, and starts the recordings loading in it. */
    readonly open: Effect.Effect<void, never, Scope.Scope>
    /** Waits until every recording has loaded or failed, or `ms` pass. */
    readonly ready: (ms: number) => Effect.Effect<void>
    readonly play: (recording: Recording, options?: PlayOptions) => Effect.Effect<void>
    readonly loop: (recording: Recording, options?: { readonly gain?: number }) => Effect.Effect<Loop>
    /** The band, its other face let through by `dark`: one at a time. */
    readonly band: (options: { readonly gain: number; readonly dark: number }) => Effect.Effect<Band>
    /** One snip of a pair of scissors: the blades closing, then the click where they meet. */
    readonly snip: (pitch: number, gain: number) => Effect.Effect<void>
    /** The projector's claw pulling one frame down. */
    readonly tick: (gain: number) => Effect.Effect<void>
    /** A letter typed into a speech bubble. */
    readonly blip: Effect.Effect<void>
    /** Paper fluttering down, for `seconds`. */
    readonly flutter: (seconds: number, gain: number) => Effect.Effect<void>
    /** A scrap landing on the pile: a paper slap, heavier for bigger pieces. */
    readonly land: (weight: number) => Effect.Effect<void>
    /** Splicing tape: a short rip, then the press. */
    readonly tape: Effect.Effect<void>
    /** A low drone that swells: the room going wrong. */
    readonly dread: (seconds: number, gain: number) => Effect.Effect<void>
    /** A short burst of the band's dark face, for when Clac's own face slips. */
    readonly sting: (seconds: number) => Effect.Effect<void>
  }
>()("docs/CutSound") {
  static readonly layer = Layer.sync(CutSound, () => {
    let on:
      | {
          audio: AudioContext
          out: GainNode
          noise: AudioBuffer
          buffers: Map<Recording, AudioBuffer>
          reversed: Map<Recording, AudioBuffer>
          loading: number
        }
      | undefined
    let band: Band | undefined

    const burst = (
      t: number,
      {
        gain,
        decay,
        type = "bandpass",
        freq = 3000,
        q = 1,
        attack = 0.001,
      }: {
        readonly gain: number
        readonly decay: number
        readonly type?: BiquadFilterType
        readonly freq?: number
        readonly q?: number
        readonly attack?: number
      },
    ) => {
      if (on === undefined) return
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
      source.start(t, Math.random() * 0.5, attack + decay + 0.05)
    }

    const ping = (t: number, freq: number, gain: number, decay: number, type: OscillatorType = "triangle") => {
      if (on === undefined) return
      const tone = on.audio.createOscillator()
      tone.type = type
      tone.frequency.value = freq
      const envelope = on.audio.createGain()
      envelope.gain.setValueAtTime(gain, t)
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + decay)
      tone.connect(envelope).connect(on.out)
      tone.start(t)
      tone.stop(t + decay + 0.02)
    }

    const reverse = (audio: AudioContext, buffer: AudioBuffer) => {
      const out = audio.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const from = buffer.getChannelData(channel)
        const to = out.getChannelData(channel)
        for (let i = 0; i < from.length; i++) to[i] = from[from.length - 1 - i] ?? 0
      }
      return out
    }

    const play = (
      recording: Recording,
      { gain = 1, rate = 1, offset = 0, duration, backwards = false }: PlayOptions = {},
    ) =>
      Effect.sync(() => {
        if (on === undefined) return
        const forward = on.buffers.get(recording)
        if (forward === undefined) return
        let buffer = forward
        if (backwards) {
          buffer = on.reversed.get(recording) ?? reverse(on.audio, forward)
          on.reversed.set(recording, buffer)
        }
        const source = on.audio.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = rate
        const level = on.audio.createGain()
        level.gain.value = gain
        source.connect(level).connect(on.out)
        source.start(on.audio.currentTime, offset, duration)
      })

    /** Fetches and decodes a recording, given up if the cut ends first. */
    const load = (audio: AudioContext, buffers: Map<Recording, AudioBuffer>, recording: Recording) =>
      Effect.tryPromise({
        try: async (signal) => {
          const response = await fetch(fileOf(recording), { signal })
          if (!response.ok) throw new Error(`${fileOf(recording)}: ${response.status}`)
          return audio.decodeAudioData(await response.arrayBuffer())
        },
        catch: (cause) => new RecordingMissing({ recording, cause }),
      }).pipe(
        Effect.map((buffer) => buffers.set(recording, buffer)),
        // A recording that doesn't load stays silent: the cut goes on without it.
        Effect.ignore,
        Effect.ensuring(
          Effect.sync(() => {
            if (on !== undefined) on.loading--
          }),
        ),
      )

    const opened = Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof AudioContext === "undefined") return undefined
        const audio = new AudioContext()
        const out = audio.createGain()
        out.gain.value = 0.85
        out.connect(audio.destination)
        const noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate)
        const data = noise.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
        const buffers = new Map<Recording, AudioBuffer>()
        on = { audio, out, noise, buffers, reversed: new Map(), loading: Recording.literals.length }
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
            band = undefined
            void audio.close().catch(() => undefined)
          },
        }
      }),
      (opened) => Effect.sync(() => opened?.close()),
    )

    // The recordings load in the cut's scope: ending it stops their downloads.
    const open = Effect.gen(function* () {
      const context = yield* opened
      if (context === undefined) return
      yield* Effect.forEach(Recording.literals, (recording) => load(context.audio, context.buffers, recording), {
        concurrency: "unbounded",
        discard: true,
      }).pipe(Effect.forkScoped)
    })

    const ready = (ms: number) =>
      Effect.gen(function* () {
        const from = yield* Clock.currentTimeMillis
        while (on !== undefined && on.loading > 0 && (yield* Clock.currentTimeMillis) - from < ms) {
          yield* Effect.sleep("50 millis")
        }
      })

    const loop = (recording: Recording, { gain = 0.2 }: { readonly gain?: number } = {}) =>
      Effect.sync((): Loop => {
        const buffer = on?.buffers.get(recording)
        if (on === undefined || buffer === undefined) return silent
        const { audio, out } = on
        const source = audio.createBufferSource()
        source.buffer = buffer
        source.loop = true
        const level = audio.createGain()
        level.gain.setValueAtTime(0, audio.currentTime)
        level.gain.linearRampToValueAtTime(gain, audio.currentTime + 0.6)
        source.connect(level).connect(out)
        source.start()
        return {
          level: (to, seconds = 0.4) =>
            Effect.sync(() => level.gain.setTargetAtTime(to, audio.currentTime, seconds / 3)),
          stop: (seconds = 0.5) =>
            Effect.sync(() => {
              level.gain.setTargetAtTime(0, audio.currentTime, seconds / 3)
              source.stop(audio.currentTime + seconds + 0.1)
            }),
        }
      })

    const startBand = ({ gain, dark }: { readonly gain: number; readonly dark: number }) =>
      Effect.sync((): Band => {
        if (band !== undefined) return band
        const lit = on?.buffers.get("clac-band")
        const shadow = on?.buffers.get("clac-dark")
        if (on === undefined || lit === undefined || shadow === undefined) return silent
        const { audio, out } = on
        const t = audio.currentTime + 0.05
        let level = gain
        const make = (buffer: AudioBuffer, to: number) => {
          const source = audio.createBufferSource()
          source.buffer = buffer
          source.loop = true
          source.loopStart = 0.5
          source.loopEnd = 32.5
          const g = audio.createGain()
          g.gain.setValueAtTime(0, t)
          g.gain.linearRampToValueAtTime(to, t + 0.6)
          source.connect(g).connect(out)
          source.start(t, 0.5)
          return { source, g }
        }
        const face = make(lit, gain * (1 - dark))
        const other = make(shadow, gain * dark)
        const made: Band = {
          dark: (amount, seconds = 0.06) =>
            Effect.sync(() => {
              face.g.gain.setTargetAtTime(level * (1 - amount), audio.currentTime, seconds)
              other.g.gain.setTargetAtTime(level * amount, audio.currentTime, seconds)
            }),
          level: (to, seconds = 0.5) =>
            Effect.sync(() => {
              level = to
              face.g.gain.setTargetAtTime(to, audio.currentTime, seconds / 3)
              other.g.gain.setTargetAtTime(0, audio.currentTime, seconds / 3)
            }),
          stop: (seconds = 0.6) =>
            Effect.sync(() => {
              face.g.gain.setTargetAtTime(0, audio.currentTime, seconds / 3)
              other.g.gain.setTargetAtTime(0, audio.currentTime, seconds / 3)
              face.source.stop(audio.currentTime + seconds + 0.1)
              other.source.stop(audio.currentTime + seconds + 0.1)
              band = undefined
            }),
        }
        band = made
        return made
      })

    const now = () => on?.audio.currentTime

    return CutSound.of({
      open,
      ready,
      play,
      loop,
      band: startBand,
      snip: (pitch, gain) =>
        Effect.sync(() => {
          const t = now()
          if (t === undefined) return
          burst(t, { gain: 0.35 * gain, decay: 0.03, freq: 4200 * pitch, q: 1.6 })
          burst(t + 0.032, { gain: 0.7 * gain, decay: 0.045, freq: 3000 * pitch, q: 1.2 })
          ping(t + 0.034, 2650 * pitch, 0.05 * gain, 0.07)
          ping(t + 0.034, 4100 * pitch, 0.03 * gain, 0.05)
        }),
      tick: (gain) =>
        Effect.sync(() => {
          const t = now()
          if (t === undefined) return
          burst(t, { gain: 0.22 * gain, decay: 0.012, type: "highpass", freq: 2500 })
          ping(t, 70, 0.18 * gain, 0.03, "sine")
        }),
      blip: Effect.sync(() => {
        if (on === undefined) return
        const { audio, out } = on
        const t = audio.currentTime
        const tone = audio.createOscillator()
        tone.type = "square"
        tone.frequency.value = 330 + Math.random() * 140
        const filter = audio.createBiquadFilter()
        filter.type = "lowpass"
        filter.frequency.value = 1400
        const envelope = audio.createGain()
        envelope.gain.setValueAtTime(0.02, t)
        envelope.gain.exponentialRampToValueAtTime(0.0001, t + 0.04)
        tone.connect(filter).connect(envelope).connect(out)
        tone.start(t)
        tone.stop(t + 0.05)
      }),
      flutter: (seconds, gain) =>
        Effect.sync(() => {
          if (on === undefined) return
          const { audio, out, noise } = on
          const t = audio.currentTime
          const source = audio.createBufferSource()
          source.buffer = noise
          source.loop = true
          const filter = audio.createBiquadFilter()
          filter.type = "bandpass"
          filter.frequency.value = 900
          filter.Q.value = 0.8
          const flap = audio.createGain()
          flap.gain.value = 0
          const wobble = audio.createOscillator()
          wobble.frequency.value = 11 + Math.random() * 6
          const depth = audio.createGain()
          depth.gain.value = 0.05 * gain
          wobble.connect(depth).connect(flap.gain)
          const envelope = audio.createGain()
          envelope.gain.setValueAtTime(0.0001, t)
          envelope.gain.exponentialRampToValueAtTime(1, t + 0.08)
          envelope.gain.setValueAtTime(1, t + seconds * 0.7)
          envelope.gain.exponentialRampToValueAtTime(0.0001, t + seconds)
          source.connect(filter).connect(flap).connect(envelope).connect(out)
          source.start(t)
          wobble.start(t)
          source.stop(t + seconds + 0.05)
          wobble.stop(t + seconds + 0.05)
        }),
      land: (weight) =>
        Effect.gen(function* () {
          const t = now()
          if (t === undefined) return
          burst(t, {
            gain: 0.25 + weight * 0.4,
            decay: 0.07 + weight * 0.08,
            type: "lowpass",
            freq: 500 + (1 - weight) * 900,
          })
          if (weight > 0.6) yield* play("thud", { gain: 0.35 * weight })
        }),
      tape: Effect.sync(() => {
        const t = now()
        if (t === undefined) return
        burst(t, { gain: 0.18, decay: 0.16, type: "highpass", freq: 1800, attack: 0.08 })
        burst(t + 0.25, { gain: 0.3, decay: 0.05, type: "lowpass", freq: 700 })
      }),
      dread: (seconds, gain) =>
        Effect.sync(() => {
          if (on === undefined) return
          const { audio, out } = on
          const t = audio.currentTime
          for (const [freq, type] of [
            [55, "sawtooth"],
            [58.3, "sawtooth"],
            [110.7, "triangle"],
          ] as const) {
            const tone = audio.createOscillator()
            tone.type = type
            tone.frequency.value = freq
            const filter = audio.createBiquadFilter()
            filter.type = "lowpass"
            filter.frequency.setValueAtTime(180, t)
            filter.frequency.linearRampToValueAtTime(520, t + seconds)
            const envelope = audio.createGain()
            envelope.gain.setValueAtTime(0.0001, t)
            envelope.gain.exponentialRampToValueAtTime(gain, t + seconds * 0.8)
            envelope.gain.exponentialRampToValueAtTime(0.0001, t + seconds + 0.4)
            tone.connect(filter).connect(envelope).connect(out)
            tone.start(t)
            tone.stop(t + seconds + 0.5)
          }
        }),
      sting: (seconds) =>
        Effect.gen(function* () {
          yield* play("clac-dark", { gain: 0.9, offset: 8.5 + Math.random() * 12, duration: seconds })
          const t = now()
          if (t !== undefined) ping(t, 55, 0.12, seconds + 0.3, "sawtooth")
        }),
    })
  })
}
