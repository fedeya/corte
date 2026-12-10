import { Effect, Schema } from "effect"
import { Composition, Film, Footage, Video } from "corte-video"

// A film for the CLI's tests that plays one nest twice, side by side: the nest's shot is a view
// that returns another view, so Effect UI wraps it in a range, the same in both copies.

const Face = Video.view({
  name: "Face",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }).style({ fill: "#E0B000" }),
})
const Card = Video.view({ name: "Card", view: (h) => Face(h, {}) })
const Wall = Video.view({
  name: "Wall",
  props: Schema.Struct({ playing: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { playing } = h.props
    return h.group(
      h.video.clip(playing, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
      h.video.clip(playing, h.reads.time).geometry({ at: { x: 40, y: 0 }, width: 20, height: 20 }),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: 80, height: 20, fps: 10 },
    timeline: () =>
      Effect.gen(function* () {
        const card = yield* Film.nest("card", Film.shot(Card, Effect.sleep("1 second")), {
          size: { width: 20, height: 20 },
        })
        yield* Film.shot(
          Wall,
          Effect.gen(function* () {
            const playing = yield* Footage.play(card)
            yield* Film.until(playing.end)
            return { playing }
          }),
        )
      }),
  }),
)
