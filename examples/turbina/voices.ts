import { Speech } from "corte"
import { moo, voiceWav } from "./music.ts"
import type { ShotName } from "./score.ts"

// Who says what, and when, in each shot's own frames. The narrator is a British nature
// documentary; the fox is from round here.

const narrator = (
  text: string,
  startFrame: number,
  options: { readonly id?: string; readonly speed?: number; readonly gain?: number } = {},
) =>
  Speech.say(text, {
    startFrame,
    model: "kokoro",
    voice: "bm_george",
    speed: options.speed ?? 0.92,
    speaker: "NARRATOR",
    ...(options.id === undefined ? {} : { id: options.id }),
    // Well over the score: corte listen measured the narrator buried under the acid at the first gain.
    gain: options.gain ?? 2.2,
  })

/** Spot says something, once. */
const mu = (startFrame: number): ReturnType<typeof Speech.say> => ({
  source: { kind: "wav", bytes: voiceWav(1.2, () => moo(1.2, 1.15)) },
  role: "voice",
  startFrame,
  gain: 0.45,
  caption: "Mu.",
  speaker: "SPOT",
})

export const lines: Partial<Record<ShotName, ReadonlyArray<ReturnType<typeof Speech.say>>>> = {
  pampa: [
    narrator("The pampas of Argentina.", 22),
    narrator("Flat as a table, and about as exciting.", 92),
    narrator("Fifty-four million cows live here.", 200),
  ],
  spot: [
    narrator("This is Spot.", 30),
    narrator("Spot is made of five thousand, eight hundred and fifty-six triangles.", 138),
    narrator("She does not know this.", 312),
  ],
  cubo: [
    narrator("Every morning, Spot eats the same grass.", 12),
    narrator("But this morning, somebody forgot to load a texture.", 120),
    narrator("Spot.", 292, { speed: 0.85, gain: 2 }),
    narrator("Don't.", 322, { speed: 0.85, gain: 2 }),
  ],
  efecto: [narrator("Ah.", 48, { speed: 0.8 }), narrator("Oh, no.", 112, { speed: 0.85 })],
  bit: [narrator("Spot is now seeing in one bit.", 24)],
  manada: [narrator("The herd has noticed.", 40)],
  tele: [narrator("Spot has found herself on television.", 22)],
  fractal: [narrator("She has seen the inside of her own spots.", 30)],
  turbina: [narrator("The windmill.", 4), narrator("It is a turbine now.", 40, { speed: 1 })],
  bajon: [
    Speech.say("¿Todo bien, vaca?", {
      startFrame: 244,
      language: "es",
      voice: "M2",
      speaker: "FOX",
      gain: 2,
      caption: "¿Todo bien, vaca?\nYou good, cow?",
    }),
    mu(302),
    narrator("Spot has returned.", 345),
    narrator("Five thousand, eight hundred and fifty-six triangles.", 408),
    narrator("Mostly.", 516, { speed: 0.85 }),
  ],
  fin: [narrator("Fox.", 16, { speed: 0.85 }), narrator("Don't.", 52, { speed: 0.85 })],
}
