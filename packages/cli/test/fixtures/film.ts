import { Effect } from "effect"
import { Film, Mix, Sound, Speech, Transition, Video } from "corte-video"
import { defaultFont } from "../../../../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../../../../tests/fixtures/wav.ts"

// A film for the CLI's tests: a cut between two frames, a fade centred on it, a sound on it, the
// length each shot was given, a badge over the second shot, and the music faded under it.

const Red = Video.view({
  name: "Red",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#E05050" }),
})
const Blue = Video.view({
  name: "Blue",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 }).style({ fill: "#3070E0" }),
})
const Badge = Video.view({
  name: "Badge",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 4, height: 4 }).style({ fill: "#FFFFFF" }),
})
const tick = Sound.synth("tick", { length: "50 millis", render: () => 0.5 })

// A voice whose every take is a tenth of a second at 24 kHz.
class Narrator extends Speech.Voice<Narrator>()("fixture/Narrator") {}
const take = stereoPcm16(24_000, 2400).bytes

const film = Film.make({
  video: { width: 40, height: 20, fps: 10 },
  defaultFont,
  timeline: () =>
    Effect.gen(function* () {
      // At least a second, and a little longer while its program runs.
      yield* Film.shot(Red, Effect.sleep("1.05 seconds"), { length: { atLeast: "1 second" } })
      yield* Film.shot(
        Blue,
        Effect.gen(function* () {
          // Over the shot, until its cut: its Scope's.
          yield* Film.overlay(Badge, { key: "badge" })
          yield* Sound.play(tick)
          // Stopped as it starts, between two frames: it plays nothing, so it isn't heard.
          const clicks = Mix.group("Clicks", { role: "effects" })
          yield* Sound.play(tick, { through: clicks })
          yield* Mix.stop(clicks)
          // Muted, a sound and a line: placed, and not heard.
          yield* Sound.play(tick, { gain: 0 })
          yield* Narrator.say("Shh.", { gain: 0, wait: false })
          // Wholly past the film's end: warned of, and not heard.
          yield* Sound.play(tick, { offset: "2 seconds" })
          // The music down for the rest of the shot, though none plays.
          yield* Effect.sleep("0.3 seconds").pipe(Mix.fade("music", { to: 0.5, over: "0.1 seconds" }))
        }),
        { transition: Transition.fade("0.4 seconds"), length: "0.3 seconds" },
      )
    }),
})

export default film.pipe(
  Film.provide(Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => take)) })),
  Film.entry,
)
