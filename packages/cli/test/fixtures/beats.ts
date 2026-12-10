import { Effect } from "effect"
import { Composition, Film, Sound, Speech, Video } from "corte-video"
import { assets } from "../../../../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../../../../tests/fixtures/wav.ts"

// A film for the timeline's silences: a held beat with nothing under it, two lines said over each
// other, a beat under a music bed, and a pause too short to hold a frame. Every take is a tenth of a
// second, at 10 fps a frame.

const Black = Video.view({
  name: "Black",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#000000" }),
})
const bed = Sound.synth("bed", { length: "0.5 seconds", role: "music", render: () => 0.1 })

class Ana extends Speech.Voice<Ana>()("fixture/Ana", { speaker: "ANA" }) {}
class Beto extends Speech.Voice<Beto>()("fixture/Beto", { speaker: "BETO" }) {}
const take = stereoPcm16(24_000, 2400).bytes
const speak = { speak: (lines: ReadonlyArray<unknown>) => Effect.succeed(lines.map(() => take)) }

const film = Film.composition({
  video: { width: 40, height: 20, fps: 10 },
  assets,
  timeline: () =>
    Film.shot(
      Black,
      Effect.gen(function* () {
        // 0–0.1 s, then half a second with nothing under it.
        yield* Ana.say("One.")
        yield* Effect.sleep("0.5 seconds")
        // 0.6–0.7 s and 0.65–0.75 s: one stretch of talk.
        yield* Ana.say("Two.", { wait: false })
        yield* Effect.sleep("0.05 seconds")
        yield* Beto.say("Over.")
        // From 0.75 s, a beat under the bed, which starts at 0.9 s.
        yield* Effect.sleep("0.15 seconds")
        yield* Sound.play(bed)
        yield* Effect.sleep("0.3 seconds")
        // 1.2–1.3 s, then a pause shorter than a frame.
        yield* Ana.say("Three.")
        yield* Effect.sleep("0.05 seconds")
        yield* Beto.say("Four.")
        yield* Effect.sleep("0.2 seconds")
      }),
    ),
})

export default film.pipe(
  Composition.provide(Ana.toLayer(speak)),
  Composition.provide(Beto.toLayer(speak)),
  Composition.entry,
)
