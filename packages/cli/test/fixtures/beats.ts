import { Effect } from "effect"
import { Film, Mix, Sound, Speech, Video } from "corte-video"
import { defaultFont } from "../../../../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../../../../tests/fixtures/wav.ts"

// A film for the timeline's dialogue gaps: a beat with an echo, two lines said over each
// other, a beat under a music bed, and a pause too short to hold a frame. Every take is a tenth of a
// second, at 10 fps a frame.

const Black = Video.view({
  name: "Black",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#000000" }),
})
const bell = Sound.synth("bell", { length: "0.1 seconds", render: (age) => 0.25 * Math.sin(2 * Math.PI * 440 * age) })
const interview = Sound.synth("Interview", { length: "0.1 seconds", role: "dialogue", render: () => 0.1 })
const bed = Sound.synth("bed", { length: "0.5 seconds", role: "music", render: () => 0.1 })

class Ana extends Speech.Voice<Ana>()("fixture/Ana", { speaker: "ANA" }) {}
class Beto extends Speech.Voice<Beto>()("fixture/Beto", { speaker: "BETO" }) {}
const take = stereoPcm16(24_000, 2400).bytes
const speak = { speak: (lines: ReadonlyArray<unknown>) => Effect.succeed(lines.map(() => take)) }

const film = Film.make({
  video: { width: 40, height: 20, fps: 10 },
  defaultFont,
  timeline: () =>
    Film.shot(
      Black,
      Effect.gen(function* () {
        // The bell ends at 0.1 s. Its echo is audible from 0.3 to 0.4 s.
        yield* Sound.play(bell, { filters: [Mix.echo({ delay: "0.3 seconds", decay: 0.5 })] })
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
        yield* Effect.sleep("0.25 seconds")
        yield* Sound.play(interview)
        yield* Effect.sleep("0.2 seconds")
      }),
    ),
})

export default film.pipe(Film.provide(Ana.toLayer(speak)), Film.provide(Beto.toLayer(speak)), Film.entry)
