import { Effect, Option } from "effect"
import { Composition, Cut, Film, Sound, Tempo, Video } from "corte-video"
import { assets } from "../../../../examples/hello-video/settings.ts"

// A film for `corte rhythm`, at 120 BPM, 30 fps, a beat every 15 frames: a box that flashes on
// every beat over a kick; a gray card held two bars in silence; half a second of black that cuts
// out off the beat; a box sliding over kicks; and the same slide again, a cut the picture hardly
// shows.

const width = 320
const height = 180

const kick = Sound.synth("kick", {
  length: "0.25 seconds",
  render: (age) =>
    0.8 * Math.sin(2 * Math.PI * (50 * age + (120 * (1 - Math.exp(-age * 30))) / 30)) * Math.exp(-age * 16),
})

/** A white box that lights on each beat and dies away before the next. */
const Pulse = Video.view({
  name: "Pulse",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const light = Option.match(Cut.beat(h.reads.cut, h.reads.time.at), {
      onNone: () => 0,
      onSome: ({ phase }) => (1 - phase) ** 6,
    })
    return h.group
      .style({ fill: "#101018" })
      .children(
        h.rect
          .geometry({ align: "center", width: 120, height: 120 })
          .style({ fill: "#FFFFFF", opacity: 0.1 + 0.9 * light }),
      )
  },
})

const Hold = Video.view({ name: "Hold", view: (h) => h.group.style({ fill: "#808080" }) })
const Dark = Video.view({ name: "Dark", view: (h) => h.group.style({ fill: "#000000" }) })

/** A box sliding across at 60 pixels a second, from `from` where the shot starts. */
const slide = (name: string, from: number) =>
  Video.view({
    name,
    reads: { time: Video.Time },
    view: (h) =>
      h.group
        .style({ fill: "#203040" })
        .children(
          h.rect
            .geometry({ at: { x: from + 2 * Video.frame(h.reads.time), y: 60 }, width: 60, height: 60 })
            .style({ fill: "#E8543A" }),
        ),
  })
const Slide = slide("Slide", 20)
// Where the slide left off, 42 frames on: the cut into it hardly shows.
const Again = slide("Again", 20 + 2 * 42)

const kicks = Effect.forkScoped(Effect.forever(Effect.andThen(Sound.play(kick), Tempo.next("beat"))))

const timeline = Effect.gen(function* () {
  yield* Film.shot(Pulse, kicks, { length: yield* Tempo.bars(1) })
  yield* Film.shot(Hold, { length: yield* Tempo.bars(2) })
  // Half a second and a tenth: the cut out of it lands 3 frames after the beat.
  yield* Film.shot(Dark, { length: "0.6 seconds" })
  yield* Film.shot(Slide, kicks, { length: "1.4 seconds" })
  yield* Film.shot(Again, kicks, { length: "1 second" })
})

export default Film.composition({ video: { width, height, fps: 30 }, assets, timeline: () => timeline }).pipe(
  Composition.provide(Tempo.layer({ bpm: 120 })),
  Composition.entry,
)
