import { Assets, Sound } from "corte"

// The reel's own sounds, synthesized: a 1928 sound cartoon gave its characters instruments for
// voices, so the director shouts through a muted trumpet, and a slide whistle drops what falls.

const tau = Math.PI * 2
/** A sawtooth from its phase, in turns. */
const saw = (phase: number) => 2 * (phase - Math.floor(phase + 0.5))
const env = (age: number, attack: number, length: number, release: number) =>
  age < attack ? age / attack : age < length ? 1 : Math.max(0, 1 - (age - length) / release)

/** A one-pole lowpass over a running signal, its cutoff given each sample. */
const lowpass = () => {
  let y = 0
  return (x: number, cutoff: number, rate = 48_000) => {
    const a = 1 - Math.exp((-tau * cutoff) / rate)
    y += a * (x - y)
    return y
  }
}

/** "¡COR-TEN!" through a megaphone: two muted-trumpet blasts, the wah opening on each. */
export const shout = (() => {
  const filter = lowpass()
  const filter2 = lowpass()
  let phase = 0
  return Sound.synth("shout", {
    length: "0.95 seconds",
    points: { ten: "0.36 seconds" },
    render: (age, noise) => {
      if (age === 0) phase = 0
      const syllable = age < 0.32 ? 0 : 1
      const local = syllable === 0 ? age : age - 0.36
      const pitch = (syllable === 0 ? 311 : 233) * (1 + 0.012 * Math.sin(tau * 6 * age))
      phase += pitch / 48_000
      const wah = 500 + 2600 * Math.min(1, local / 0.09) * Math.exp(-local * 2.2)
      const body = filter2(filter(saw(phase) + noise() * 0.08, wah), wah * 1.2)
      const gate = syllable === 0 ? env(age, 0.02, 0.26, 0.06) : env(local, 0.02, 0.48, 0.12)
      return Math.tanh(body * 2.6) * 0.8 * gate
    },
  })
})()

/** A slide whistle falling: what drops from on high. */
export const slideDown = (() => {
  let phase = 0
  return Sound.synth("slide-down", {
    length: "0.5 seconds",
    render: (age) => {
      if (age === 0) phase = 0
      const pitch = 1900 * 2 ** (-age * 3.2)
      phase += pitch / 48_000
      return Math.sin(tau * phase) * 0.45 * env(age, 0.02, 0.42, 0.08) * (1 + 0.1 * Math.sin(tau * 9 * age))
    },
  })
})()

/** The other face: a low cluster and a hiss, swelling and gone. */
export const sting = Sound.synth("sting", {
  length: "1.1 seconds",
  render: (age, noise) => {
    const notes = [55, 58.27, 82.41, 87.31, 116.54]
    const tone = notes.reduce((sum, hz, index) => sum + Math.sin(tau * hz * age + index) * (1 / (index + 1.5)), 0)
    return (tone * 0.6 + noise() * 0.06) * env(age, 0.01, 0.35, 0.7)
  },
})

/** A typewriter's key: a dry click with the slug's knock. */
export const key = Sound.synth("key", {
  length: "0.07 seconds",
  render: (age, noise) => noise() * 0.7 * Math.exp(-age * 140) + Math.sin(tau * 320 * age) * 0.4 * Math.exp(-age * 70),
})

/** The carriage's bell at the end of a line. */
export const ding = Sound.synth("ding", {
  length: "1.2 seconds",
  render: (age) =>
    (Math.sin(tau * 2093 * age) * 0.5 + Math.sin(tau * 5230 * age) * 0.15) *
    Math.exp(-age * 4) *
    Math.min(1, age * 2000),
})

/** A soprano holding "Ah!" with all she has, swelling and trilling: a voice that is not Clac's. */
export const opera = (() => {
  let phase = 0
  const formants = [
    [800, 1.0, 80],
    [1150, 0.5, 90],
    [2900, 0.25, 120],
  ] as const
  return Sound.synth("opera", {
    length: "3.2 seconds",
    render: (age) => {
      if (age === 0) phase = 0
      const melody = age < 1.2 ? 784 : age < 2.0 ? 880 : 1047
      const vibrato = 1 + 0.025 * Math.sin(tau * 5.8 * age) * Math.min(1, age * 2)
      const pitch = melody * vibrato
      phase += pitch / 48_000
      // A sum of harmonics, each as loud as the vowel's formants let it be.
      let sample = 0
      for (let n = 1; n <= 10; n++) {
        const hz = pitch * n
        let gain = 0
        for (const [center, level, width] of formants) gain += level / (1 + ((hz - center) / width) ** 2)
        sample += (Math.sin(tau * phase * n) * gain) / n ** 0.3
      }
      return sample * 0.32 * env(age, 0.08, 2.9, 0.3)
    },
  })
})()

/**
 * The foley, played on recorded instruments (scripts/band.ts renders it): the wood of Clac's clap,
 * the slide whistle, the traps, the bassoon Clac laughs on, the band's sign-off.
 */
const file = (name: string) => Assets.sound(`Foley-${name}`, new URL(`./assets/foley/${name}.flac`, import.meta.url))
export const foley = {
  clap: file("clap"),
  tock: file("tock"),
  crash: file("crash"),
  thud: file("thud"),
  roll: file("roll"),
  swell: file("swell"),
  slideUp: file("slide-up"),
  slideDown: file("slide-down"),
  bell: file("bell"),
  sparkle: file("sparkle"),
  /** The other face: low strings and brass on a cluster, the timpani under. */
  stab: file("stab"),
  /** Clac's laugh, on the bassoon: a snicker, a chuckle, and the whole thing, lower each time. */
  chuckle1: file("chuckle-1"),
  chuckle2: file("chuckle-2"),
  chuckle3: file("chuckle-3"),
  shout: file("shout"),
  opera: file("opera"),
  /** Shave and a haircut… two bits. */
  twoBits: file("two-bits"),
}
export const foleyAssets = Object.values(foley)
