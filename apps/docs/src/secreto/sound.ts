// The secret path's sounds, made with Web Audio: a cartoon's squeaks, knocks and stings. Each plays
// from a tap, the gesture a browser waits for before it lets a page make a sound.

import { Context, Effect, Layer, Schema } from "effect"

export const Sound = Schema.Literals([
  /** A rubber squeak, higher with each knock. */
  "squeak",
  /** A flinch: a short boing, wider with each poke. */
  "boing",
  /** A knock on wood. */
  "knock",
  /** Eyes opening: a slide whistle up. */
  "whistleUp",
  /** Clac's other face: a low stab and a minor chord under it. */
  "sting",
  /** A jump out of the picture: a boing up and a whistle down. */
  "leap",
  /** A pen scratching a word out, twice. */
  "scratch",
  /** Links falling: a slide whistle down, and a clatter as they land. */
  "fall",
  /** The house lights going down: a low hum dying away. */
  "lightsDown",
  /** The film jamming in the gate, the lamp burning through it, and the gate starting up again. */
  "burn",
])
export type Sound = typeof Sound.Type

/** Plays the path's sounds; a browser without Web Audio stays silent. */
export class Sfx extends Context.Service<
  Sfx,
  {
    /** Plays `sound`; `times` is how many knocks in it is, or how many links fall. */
    readonly play: (sound: Sound, times: number) => Effect.Effect<void>
    /** The context, opened from a tap, and where to play into, for a sound made elsewhere. */
    readonly open: Effect.Effect<{ readonly audio: AudioContext; readonly out: AudioNode } | undefined>
  }
>()("docs/Sfx") {
  static readonly layer = Layer.sync(Sfx, () => {
    let opened: { audio: AudioContext; out: GainNode; noise: AudioBuffer } | undefined
    const open = () => {
      if (opened !== undefined) {
        if (opened.audio.state !== "running") void opened.audio.resume().catch(() => undefined)
        return opened
      }
      if (typeof AudioContext === "undefined") return undefined
      const audio = new AudioContext()
      void audio.resume().catch(() => undefined)
      const limiter = audio.createDynamicsCompressor()
      limiter.threshold.value = -8
      limiter.connect(audio.destination)
      const out = audio.createGain()
      out.gain.value = 0.5
      out.connect(limiter)
      const noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate)
      const data = noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      opened = { audio, out, noise }
      return opened
    }

    const tone = (type: OscillatorType, from: number, to: number, at: number, length: number, gain: number) => {
      const on = open()
      if (on === undefined) return
      const t = on.audio.currentTime + at
      const osc = on.audio.createOscillator()
      osc.type = type
      osc.frequency.setValueAtTime(from, t)
      osc.frequency.exponentialRampToValueAtTime(to, t + length)
      const envelope = on.audio.createGain()
      envelope.gain.setValueAtTime(0.0001, t)
      envelope.gain.exponentialRampToValueAtTime(gain, t + 0.008)
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + length)
      osc.connect(envelope).connect(on.out)
      osc.start(t)
      osc.stop(t + length + 0.02)
    }

    const hiss = (
      at: number,
      length: number,
      gain: number,
      frequency: number,
      q = 1,
      type: BiquadFilterType = "bandpass",
    ) => {
      const on = open()
      if (on === undefined) return
      const t = on.audio.currentTime + at
      const source = on.audio.createBufferSource()
      source.buffer = on.noise
      source.loop = true
      const filter = on.audio.createBiquadFilter()
      filter.type = type
      filter.frequency.value = frequency
      filter.Q.value = q
      const envelope = on.audio.createGain()
      envelope.gain.setValueAtTime(0.0001, t)
      envelope.gain.exponentialRampToValueAtTime(gain, t + 0.01)
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + length)
      source.connect(filter).connect(envelope).connect(on.out)
      source.start(t)
      source.stop(t + length + 0.02)
    }

    const sounds: Record<Sound, (times: number) => void> = {
      squeak: (times) => {
        const base = 700 + times * 220
        tone("sine", base, base * 1.6, 0, 0.09, 0.35)
        tone("sine", base * 1.5, base * 1.1, 0.08, 0.1, 0.25)
      },
      boing: (times) => {
        tone("triangle", 240 + times * 40, 120, 0, 0.18 + times * 0.06, 0.4)
        tone("sine", 480 + times * 80, 300, 0.01, 0.12, 0.15)
      },
      knock: (times) => {
        tone("sine", 190 + times * 30, 120, 0, 0.09, 0.6)
        hiss(0, 0.04, 0.3, 1800, 2)
      },
      whistleUp: () => tone("sine", 500, 1500, 0, 0.35, 0.3),
      sting: () => {
        tone("sawtooth", 110, 55, 0, 0.9, 0.3)
        for (const f of [220, 261.6, 311.1]) tone("triangle", f, f * 0.97, 0.02, 1.1, 0.12)
        hiss(0, 0.3, 0.25, 600, 0.8)
      },
      leap: () => {
        tone("square", 180, 720, 0, 0.22, 0.12)
        tone("sine", 1400, 300, 0.25, 0.6, 0.25)
      },
      scratch: () => {
        hiss(0, 0.16, 0.35, 3500, 3)
        hiss(0.2, 0.18, 0.35, 3000, 3)
        hiss(0.55, 0.35, 0.18, 2500, 2)
      },
      fall: (times) => {
        tone("sine", 1300, 220, 0, 0.8, 0.25)
        for (let i = 0; i < times; i++) {
          tone("triangle", 300 + Math.random() * 300, 140, 0.8 + i * 0.07, 0.07, 0.3)
          hiss(0.8 + i * 0.07, 0.05, 0.25, 2200, 1.5)
        }
      },
      lightsDown: () => {
        tone("sawtooth", 120, 40, 0, 1.6, 0.12)
        hiss(0, 1.4, 0.08, 300, 0.7, "lowpass")
      },
      burn: () => {
        // The gate chattering, slowing to a stop: a click a frame, frames getting longer.
        let at = 0
        let gap = 1 / 24
        while (at < 0.5) {
          hiss(at, 0.018, 0.9, 1800 + Math.random() * 600, 3)
          at += gap
          gap *= 1.12
        }
        // The motor groaning down, and the clunk as it sticks.
        tone("sawtooth", 96, 28, 0, 0.6, 0.25)
        tone("sine", 110, 45, 0.48, 0.27, 0.8)
        hiss(0.48, 0.12, 0.6, 400, 0.7)
        // The burn: a hiss swelling, and crackles.
        hiss(0.5, 1.4, 0.3, 2400, 0.7, "highpass")
        for (let i = 0; i < 50; i++) {
          hiss(
            0.55 + Math.pow(Math.random(), 0.7) * 1.1,
            0.004 + Math.random() * 0.01,
            0.6,
            2500 + Math.random() * 4500,
            2,
          )
        }
        // The film rethreaded: the gate chattering back up to speed.
        at = 1.7
        gap = 1 / 6
        while (at < 2.6) {
          hiss(at, 0.016, 0.6, 1900 + Math.random() * 500, 3)
          at += gap
          gap = Math.max(1 / 24, gap * 0.8)
        }
      },
    }

    return {
      play: (sound, times) => Effect.sync(() => sounds[sound](times)),
      open: Effect.sync(() => {
        const on = open()
        return on === undefined ? undefined : { audio: on.audio, out: on.out }
      }),
    }
  })
}
