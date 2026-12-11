import { Animation, Sound } from "corte-video"
import { Biquad, Bus, crunch, cencerro, limit, noise, play, rate, sampled, tau, tero, type Voice } from "./synth.ts"

// What happens, as it sounds: Spot's bell, the missing texture's hum, a bite, the static of a
// screen, the turbine, a fox's steps. Each is made once and played by the script where it happens,
// so the picture keys to where it's heard. They sit under the narrator and over the score.

const loudness = 0.6

/** An effect made from its voice: `seconds` of it, at `gain`, from `pan`. */
const effect = (name: string, seconds: number, make: () => Voice, gain: number, pan = 0) => {
  const bus = new Bus(Math.round(seconds * rate))
  play(bus, 0, seconds, make, gain, pan)
  const mixed = (channel: Float32Array) => channel.map((sample) => limit(sample) * loudness)
  return Sound.fromSamples(`turbina/${name}`, { sampleRate: rate, channels: [mixed(bus.left), mixed(bus.right)] })
}

/** The bell on Spot's neck, a cencerro: a dull iron clonk, on each step. */
export const bell = effect("bell", 0.5, () => cencerro(0), 0.2, 0.1)

/** Something crunchy being bitten, and a texture breaking as it goes. */
export const bite = effect("bite", 0.9, () => crunch(5), 0.75)

/** Static, when the camera goes through a screen. */
export const snow = effect(
  "snow",
  0.12,
  () => {
    const n = noise(48)
    return (t) => n() * Math.exp(-t * 18)
  },
  0.2,
)

/** The turbine saying its name: a low hit, falling. */
export const impact = effect(
  "impact",
  1.2,
  () => {
    let phase = 0
    const n = noise(12)
    return (t) => {
      phase += (40 + 90 * Math.exp(-t * 6)) / rate
      return Math.sin(tau * phase) * Math.exp(-t * 2.5) + n() * Math.exp(-t * 12) * 0.5
    }
  },
  0.7,
)

/** A fox's step in the grass. */
export const step = effect(
  "step",
  0.06,
  () => {
    const n = noise(122)
    const low = new Biquad("lowpass", 900, 0.7)
    return (t) => low.run(n()) * Math.exp(-t * 70)
  },
  0.12,
  0.4,
)

/** A lapwing, the tero that guards the pampa, scolding from somewhere round it: one for each `seed`. */
export const lapwing = (seed: number) =>
  sampled(`lapwing ${seed}`, 1, (bus) => play(bus, 0, 1, () => tero(seed)), "ambience")

/**
 * Whether the missing texture glitches `seconds` into its own clock, made up again ten times a
 * second: its picture and its hum agree.
 */
export const glitching = (seconds: number) => Animation.random(88, glitchAt(seconds)) > 0.86

/** Which tenth of a second of the cube's clock it is. */
const glitchAt = (seconds: number) => Math.floor(seconds * 10)

/** Where the hum changes, as the camera does: close on the cube, far from it, and in its place. */
const wide = 3.5
const pov = 6
const humLength = 9

/**
 * The missing texture's hum, and its glitches, from when the camera finds it: loud up close, quiet
 * from `wide`, louder from `pov`, and on until it's stopped. Its seconds are the cube's clock.
 */
export const hum = (() => {
  const bus = new Bus(Math.round(humLength * rate))
  const n = noise(77)
  const low = new Biquad("lowpass", 1400, 0.7)
  let phase = 0
  for (let index = 0; index < bus.length; index++) {
    const age = index / rate
    const glitch = glitching(age)
    phase += (glitch ? 240 + 900 * Animation.random(90, glitchAt(age)) : 120) / rate
    const tone = Math.sign(Math.sin(tau * phase)) * 0.4 + Math.sin(tau * phase * 0.5) * 0.5
    const loud = age < wide ? 0.14 : age < pov ? 0.05 : 0.09
    bus.add(index, low.run(tone + (glitch ? n() * 0.6 : 0)) * loud * (glitch ? 1.6 : 1), 0.15)
  }
  const mixed = (channel: Float32Array) => channel.map((sample) => limit(sample) * loudness)
  return Sound.fromSamples("turbina/hum", {
    sampleRate: rate,
    channels: [mixed(bus.left), mixed(bus.right)],
    points: { wide: `${wide} seconds`, pov: `${pov} seconds` },
  })
})()
