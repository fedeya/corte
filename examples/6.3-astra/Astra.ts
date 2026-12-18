import { Assets, Film, Sound, Video } from "corte-video"
import { Effect, Schema } from "effect"
import { regular, size } from "./art.ts"
import { cosmos } from "./Cosmos.ts"
import { race } from "./Race.ts"
import { intro, piano, robotics, persistent, handoff } from "./Interface.ts"
import { apps, debug } from "./Apps.ts"

// A 76-second launch film in fourteen shots, at 1080p and 60 fps, made independently: a red coupe
// on wet pavement, a robot's hands at a piano and in a workshop, a photo editor, and an orbital
// sunrise. It renders silent; the folder's README says how to add a mix of your own.
//
// Frame numbers are in the 60 fps edit. All shots use the same cue sheet,
// even when rendered in isolation. Endpoints are exclusive.
type Draw = (h: Video.H, t: number) => Video.Content
const shot = (name: string, start: number, end: number, draw: Draw) => {
  const view = Video.view({
    name,
    reads: { time: Video.Time },
    view: (h) =>
      h.group
        .geometry({ ...size, align: "center" })
        .style({ clip: "box", fill: "#f9fcfb", transform: { scale: 1.5 } })
        .children(draw(h, start / 60 + h.reads.time.age)),
  })
  return Film.shot(view, { length: `${end - start} frames` })
}

// --input '{"post":false}' isolates the custom camera passes. The rest of
// the scene, including the road reflector and the windshield, stays in place.
export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 60 },
    props: Schema.Struct({
      post: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
      score: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    }),
    defaultFont: regular,
    timeline: ({ post, score }) =>
      Effect.gen(function* () {
        if (score) {
          yield* Sound.play(Assets.sound("Score", new URL("./out/score.m4a", import.meta.url), { role: "music" }))
        }
        const workshop: Draw = (h, t) => robotics(h, t, post)
        yield* shot("Astra", 0, 337, (h, t) => intro(h, t, post))
        yield* shot("Prompt", 337, 528, (h, t) => race(h, t, "pitch", post))
        yield* shot("Tunnel", 528, 585, (h, t) => race(h, t, "chase", post))
        yield* shot("Cockpit", 585, 667, (h, t) => race(h, t, "cockpit", post))
        yield* shot("Overtake", 667, 736, (h, t) => race(h, t, "chase", post))
        yield* shot("Track", 736, 808, (h, t) => (t < 760 / 60 ? race(h, t, "macro", post) : handoff(h, t, post)))
        yield* shot("Wrist", 808, 1345, (h, t) => piano(h, t, post))
        yield* shot("Grip", 1345, 1533, workshop)
        yield* shot("Pressure", 1533, 1799, workshop)
        yield* shot("Workshop", 1799, 2094, workshop)
        yield* shot("Applications", 2094, 2666, apps)
        yield* shot("Review", 2666, 3201, debug)
        yield* shot("Persistent", 3201, 3796, (h, t) => persistent(h, t, post))
        yield* shot("Orbit", 3796, 4578, (h, t) => cosmos(h, t, { post }))
      }),
  }),
)
