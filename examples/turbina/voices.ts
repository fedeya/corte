import { Effect } from "effect"
import { Film, Moment, Speech } from "corte"
import { moo, voiceWav } from "./music.ts"
import { frames, type ShotName } from "./score.ts"

// Who says what, and when, in each shot's own frames. The narrator is a British nature
// documentary; the fox is from round here; Spot says one thing, synthesized like the rest of her.

export class Narrator extends Speech.Voice<Narrator>()("turbina/Narrator", { speaker: "NARRATOR" }) {}
export class Fox extends Speech.Voice<Fox>()("turbina/Fox", { speaker: "FOX" }) {}
export class Cow extends Speech.Voice<Cow>()("turbina/Cow", { speaker: "SPOT" }) {}

/** Who plays each voice: Kokoro, Supertonic in Spanish, and Spot's own moo for whatever she says. */
export const cast = [
  Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 })),
  Fox.toLayer(Speech.model("supertonic-3", { voice: "M2", language: "es" })),
  Cow.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => voiceWav(1.2, () => moo(1.2, 1.15)))) }),
] as const

/** Waits until `frame` of the shot that started at `start`. */
const until = (start: Moment.Moment, frame: number) => Film.until(Moment.add(start, frames(frame)))

/** What a shot says, from `start`, its first frame. */
type Script = (start: Moment.Moment) => Effect.Effect<void, never, Film.Timeline | Narrator | Fox | Cow>

/**
 * The narrator's lines in a shot, each at a frame of it, or once he's done with the one before: one
 * voice says one line at a time. Well over the score: corte listen measured him buried under the
 * acid at the first gain.
 */
const say =
  (
    ...lines: ReadonlyArray<readonly [frame: number, text: string, options?: { speed?: number; gain?: number }]>
  ): Script =>
  (start) =>
    Effect.gen(function* () {
      let free = start
      for (const [frame, text, options] of lines) {
        yield* Film.until(Moment.max(Moment.add(start, frames(frame)), free))
        const said = yield* Narrator.say(text, { wait: false, speed: options?.speed, gain: options?.gain ?? 2.2 })
        free = said.end
      }
    })

export const script: Readonly<Record<ShotName, Script>> = {
  avance: () => Effect.void,
  pampa: say(
    [22, "The pampas of Argentina."],
    [92, "Flat as a table, and about as exciting."],
    [200, "Fifty-four million cows live here."],
  ),
  spot: say(
    [30, "This is Spot."],
    [138, "Spot is made of five thousand, eight hundred and fifty-six triangles."],
    [312, "She does not know this."],
  ),
  cubo: say(
    [12, "Every morning, Spot eats the same grass."],
    [120, "But this morning, somebody forgot to load a texture."],
    [292, "Spot.", { speed: 0.85, gain: 2 }],
    [322, "Don't.", { speed: 0.85, gain: 2 }],
  ),
  efecto: say([48, "Ah.", { speed: 0.8 }], [112, "Oh, no.", { speed: 0.85 }]),
  bit: say([24, "Spot is now seeing in one bit."]),
  manada: say([40, "The herd has noticed."]),
  muuu: () => Effect.void,
  tele: say([22, "Spot has found herself on television."]),
  fractal: say([30, "She has seen the inside of her own spots."]),
  turbina: say([4, "The windmill."], [40, "It is a turbine now.", { speed: 1 }]),
  bajon: Effect.fnUntraced(function* (start) {
    yield* until(start, 244)
    yield* Fox.say("¿Todo bien, vaca?", { wait: false, gain: 2, caption: "¿Todo bien, vaca?\nYou good, cow?" })
    yield* until(start, 302)
    yield* Cow.say("Mu.", { wait: false, gain: 0.45 })
    yield* say(
      [345, "Spot has returned."],
      [408, "Five thousand, eight hundred and fifty-six triangles."],
      [516, "Mostly.", { speed: 0.85 }],
    )(start)
  }),
  fin: say([16, "Fox.", { speed: 0.85 }], [52, "Don't.", { speed: 0.85 }]),
}
