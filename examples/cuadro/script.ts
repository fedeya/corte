import { Audio, Sound, Speech } from "corte"
import type { Era } from "./timeline.ts"

// Who says what, and what everything sounds like, era by era, in each era's own frames. The
// narrator is Kokoro; the film's own voices are Supertonic, in French, English and Spanish, and
// an arcade cabinet is Kitten through a megaphone.

type Clip = Sound.Clip

const narrator = (text: string, options: { readonly startFrame: number; readonly id?: string }): Clip =>
  Speech.say(text, { model: "kokoro", voice: "af_heart", speed: 1.05, ...options })

const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)

/** A projector running: the shutter's clatter, eighteen times a second, over the motor's hum. */
const projector = (seconds: number, options: Sound.Options = {}): Clip =>
  Sound.custom(
    seconds,
    (age, noise) => {
      const shutter = (age * 18) % 1
      const clatter = noise() * 0.5 * Math.exp(-shutter * 40) + noise() * 0.06
      return (clatter + sine(age * 50) * 0.05) * Math.min(1, age * 8) * Math.min(1, (seconds - age) * 8)
    },
    { seed: 5, ...options },
  )

/** A jammed gate: the film stutters, grinds and screeches as it tears. */
const grind = (options: Sound.Options): Clip =>
  Sound.custom(
    1.4,
    (age, noise) => {
      const stutter = Math.sign(sine(age * (22 - 10 * age))) * 0.5 + 0.5
      return (noise() * 0.45 * stutter + sine(age * (900 - 500 * age)) * 0.12 * stutter) * Math.min(1, (1.4 - age) * 3)
    },
    { seed: 9, ...options },
  )

/** Film burning: a hiss that swells and crackles. */
const burn = (options: Sound.Options): Clip =>
  Sound.custom(
    1.1,
    (age, noise) => {
      const crackle = noise() > 0.97 ? noise() * 0.8 : 0
      return (noise() * 0.18 * Math.min(1, age * 3) + crackle) * Math.min(1, (1.1 - age) * 4)
    },
    { seed: 13, ...options },
  )

/** A record's surface: hiss with dust popping in it. */
const crackle = (seconds: number, options: Sound.Options = {}): Clip =>
  Sound.custom(seconds, (_age, noise) => noise() * 0.025 + (noise() > 0.996 ? noise() * 0.5 : 0), {
    seed: 17,
    ...options,
  })

/** No signal: white noise, loud. */
const hiss = (seconds: number, options: Sound.Options): Clip =>
  Sound.custom(seconds, (age, noise) => noise() * 0.28 * Math.min(1, (seconds - age) * 20), { seed: 21, ...options })

/** A pure tone, as under the color bars. */
const tone = (seconds: number, hertz: number, options: Sound.Options): Clip =>
  Sound.custom(seconds, (age) => sine(age * hertz) * 0.16 * Math.min(1, age * 200, (seconds - age) * 200), options)

/** The beep that keyed a radio from the Moon: a quarter second at 2,525 hertz, or 2,475 to let go. */
const quindar = (hertz: number, options: Sound.Options): Clip => tone(0.25, hertz, { ...options, gain: 0.9 })

export const clips: Readonly<Record<Era, ReadonlyArray<Clip>>> = {
  horse: [
    Sound.clack({ startFrame: 9, gain: 1.1 }),
    projector(9.2, { startFrame: 22, gain: 0.5 }),
    narrator("In 1878, it took twelve cameras to film one horse.", { startFrame: 26, id: "twelve" }),
    ...Array.from({ length: 12 }, (_, index) => Sound.click({ startFrame: 64 + index * 3, gain: 0.7 })),
    Sound.whoosh({ startFrame: 100, gain: 0.5, seconds: 0.8 }),
    narrator("Today, it takes one function.", { startFrame: 168, id: "function" }),
  ],
  jam: [
    projector(3.4, { startFrame: 0, gain: 0.5 }),
    narrator("In 1896, Georges Méliès's camera jammed.", { startFrame: 4, id: "jammed" }),
    grind({ startFrame: 104, gain: 0.8 }),
    burn({ startFrame: 117, gain: 0.8 }),
    Sound.powerDown({ startFrame: 134, gain: 0.6 }),
    Sound.click({ startFrame: 149, gain: 1 }),
    projector(5, { startFrame: 150, gain: 0.5 }),
    narrator("Played back, a bus had turned into a hearse.", { startFrame: 156, id: "hearse" }),
    Speech.say("Magnifique !", {
      startFrame: 230,
      id: "magnifique",
      model: "supertonic-3",
      voice: "M2",
      language: "fr",
      caption: "Magnificent!",
      speaker: "MÉLIÈS",
      filters: Audio.radio,
    }),
    narrator("He had found the cut.", { startFrame: 256, id: "cut" }),
    Sound.snip({ startFrame: 274 }),
    Sound.snip({ startFrame: 282 }),
    Sound.snip({ startFrame: 290 }),
  ],
  moon: [
    Sound.shing({ startFrame: 0, gain: 0.8 }),
    projector(5.6, { startFrame: 6, gain: 0.35 }),
    narrator("In 1902, he shot a rocket into the Moon's eye.", { startFrame: 8, id: "rocket" }),
    Sound.whoosh({ startFrame: 20, gain: 0.7, seconds: 2.6 }),
    Sound.impact({ startFrame: 105, gain: 1 }),
    Sound.sweep({ startFrame: 112, gain: 0.35, from: 1500, to: 300, seconds: 0.6 }),
  ],
  talkie: [
    crackle(6, { startFrame: 0, gain: 0.9 }),
    narrator("In 1927, pictures learned to talk.", { startFrame: 6, id: "talk" }),
    Sound.pop({ startFrame: 96, gain: 0.5 }),
    Speech.say("Is this thing on?", {
      startFrame: 100,
      id: "film",
      model: "supertonic-3",
      voice: "M3",
      speaker: "THE FILM",
      filters: Audio.radio,
    }),
  ],
  color: [
    narrator("In 1939, they dreamed in color.", { startFrame: 2, id: "color" }),
    Sound.chime({ after: "color", gap: -4, gain: 0.7, notes: [67, 72, 76, 79, 84, 88] }),
  ],
  tv: [
    Sound.zap({ startFrame: 0, gain: 0.7 }),
    hiss(0.47, { startFrame: 8 }),
    tone(0.67, 1000, { startFrame: 22 }),
    narrator("In 1969, half a billion people watched the real Moon. On television.", { startFrame: 44, id: "moon" }),
    quindar(2525, { startFrame: 42 }),
    quindar(2475, { startFrame: 200 }),
  ],
  pixels: [
    narrator("Then computers learned to draw. One pixel at a time.", { startFrame: 4, id: "draw" }),
    Sound.zap({ startFrame: 90, gain: 0.4 }),
    Sound.kaching({ startFrame: 104, gain: 0.6 }),
    Speech.say("Player one. Ready!", {
      startFrame: 118,
      id: "arcade",
      model: "kitten-nano",
      voice: "Kiki",
      speaker: "ARCADE",
      filters: Audio.megaphone,
    }),
    Sound.zap({ startFrame: 135, gain: 0.4 }),
  ],
  demo: [narrator("Then kids in their bedrooms bent pixels with math.", { startFrame: 8, id: "math" })],
  triangles: [
    narrator("By 1995, whole films were made of triangles.", { startFrame: 8, id: "triangles" }),
    Sound.pop({ startFrame: 60, gain: 0.8 }),
  ],
  now: [
    narrator("Every frame is a function of its number.", { startFrame: 6, id: "number" }),
    narrator("Everything you just saw is TypeScript.", { startFrame: 116, id: "typescript" }),
    Sound.riser({ startFrame: 120, seconds: 2, gain: 0.6 }),
    Sound.impact({ startFrame: 180, gain: 0.9 }),
    Sound.chop({ startFrame: 195, gain: 0.9 }),
    Sound.impact({ startFrame: 210, gain: 0.9 }),
    Sound.impact({ startFrame: 225, gain: 1.1 }),
    narrator("And in Spanish, a cut is called...", { startFrame: 243, id: "called" }),
  ],
  corte: [
    Speech.say("¡Corte!", {
      startFrame: 0,
      id: "corte",
      model: "supertonic-3",
      voice: "M1",
      language: "es",
      filters: Audio.hall,
      gain: 1.3,
    }),
    ...[0, 1, 2, 3].map((index) => Sound.chop({ startFrame: 7 + index * 4, gain: 0.6 })),
    Sound.impact({ startFrame: 23, gain: 1.2 }),
    Sound.click({ startFrame: 168 }),
    projector(2, { startFrame: 240, gain: 0.45 }),
    Sound.powerDown({ startFrame: 262, gain: 0.5 }),
  ],
}
