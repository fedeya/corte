import { Composition, Film, Speech, Video } from "corte"
import { Effect } from "effect"

// Clac's laugh, said: a deep voice saying "heh", once, three times, then all of it, a pause between.
// scripts/band.ts renders it, cuts the three apart, takes each lower and slower, and puts it in a
// hall: the laugh that grows through the reel.
//
//   bun run corte render examples/rollo/scripts/Laugh.ts --output <laugh.mp4>

class Clac extends Speech.Voice<Clac>()("rollo/ClacLaughs") {}

/** The three laughs, from a snicker to the whole thing. */
export const laughs = ["Heh.", "Heh. Heh. Heh.", "Heh. Heh. Heh. Heh heh heh heh."] as const

const Dark = Video.view({
  name: "Dark",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 64, height: 64 }).style({ fill: "#000000" }),
})

export default Film.composition({
  video: { width: 64, height: 64, fps: 24 },
  assets: {},
  timeline: () =>
    Film.shot(
      Dark,
      Effect.gen(function* () {
        for (const laugh of laughs) {
          yield* Clac.say(laugh)
          yield* Effect.sleep("1.2 seconds")
        }
      }),
    ),
}).pipe(
  Composition.provide([Clac.toLayer(Speech.model("kokoro", { voice: "am_onyx", speed: 0.8 }))]),
  Composition.entry,
)
