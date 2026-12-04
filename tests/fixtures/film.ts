import { Effect } from "effect"
import { Composition, Film, Sound, Video } from "corte"
import { assets } from "../../examples/hello-video/settings.ts"

// A film for the CLI's tests: a cut between two frames, a fade centred on it, and a sound on it.

const Red = Video.view({ name: "Red", view: (h) => h.rect.geometry({ x: 0, y: 0, width: 40, height: 20 }) })
const Blue = Video.view({ name: "Blue", view: (h) => h.rect.geometry({ x: 0, y: 0, width: 40, height: 20 }) })
const tick = Sound.synth("tick", { length: "50 millis", render: () => 0.5 })

const film = Film.composition({
  video: { width: 40, height: 20, fps: 10 },
  assets,
  timeline: () =>
    Effect.gen(function* () {
      yield* Film.shot(Red, Effect.sleep("1.05 seconds"))
      yield* Film.shot(
        Blue,
        Effect.gen(function* () {
          yield* Sound.play(tick)
          // Stopped as it starts, between two frames: it plays nothing, so it isn't heard.
          const silenced = yield* Sound.play(tick)
          yield* silenced.stop
          // Wholly past the film's end: warned of, and not heard.
          yield* Sound.play(tick, { offset: "2 seconds" })
          yield* Effect.sleep("0.3 seconds")
        }),
        { enter: { kind: "fade", over: "0.4 seconds" } },
      )
    }),
})

export default Composition.entry(film)
