import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// A shutter's samples are worlds like any other: each thing in them is decoded once, where it's
// placed, and the samples together are checked only for what they must share. Decoding the
// things again with the whole world made a tube on a long curve cost hundreds of milliseconds a
// frame: the tube's vertex bound measured the curve again for each sample and each kind of tube.

const helix = Space.curve(
  Array.from({ length: 240 }, (_, i): Space.Vec3 => [Math.cos(i / 4), i / 240, Math.sin(i / 4)]),
)

/** One frame's description, warmed, at its best of five runs, in milliseconds. */
const inspect = (samples: number | undefined) =>
  Effect.gen(function* () {
    const World = Space.view({
      name: "Spring",
      reads: { time: Video.Time },
      view: (g) =>
        g.world
          .camera({ position: [3, 2, 3], projection: { kind: "perspective", fov: 40 } })
          .children(
            g.group
              .rotation([0, g.reads.time.age * 30, 0])
              .children(
                g.tube
                  .geometry({ curve: helix, radius: 0.02 })
                  .material({ color: "#C9CACB", metalness: 1, roughness: 0.3 }),
              ),
          ),
    })
    const Shot = Video.view({
      name: "Shot",
      view: (v) =>
        samples === undefined ? v.space(World(v, {})) : v.space(World(v, {})).shutter({ samples, open: 1 }),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 64, height: 64, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    // Warm, then the best of five: what one frame's description costs.
    yield* Movie.inspect(film, Film.FrameIndex.make(12))
    let best = Infinity
    for (let run = 0; run < 5; run++) {
      const start = performance.now()
      yield* Movie.inspect(film, Film.FrameIndex.make(12))
      best = Math.min(best, performance.now() - start)
    }
    return best
  })

describe("a shutter's worlds", () => {
  it.effect("cost about one world each, decoding each thing once a sample", () =>
    Effect.gen(function* () {
      const single = yield* inspect(undefined)
      const shutter = yield* inspect(4)
      // Four samples, four worlds' work: about four times one, and not the twenty-five times it
      // was when the samples' things were decoded again together.
      expect(shutter).toBeLessThan(8 * single)
    }).pipe(Effect.provide(services)),
  )
})

// The source that draws the shutter is handed the samples the compiler decoded, as a single world
// is: decoding them again, every thing of every sample, cost more than drawing them.

const crowd = (samples: number | undefined) =>
  Effect.gen(function* () {
    const World = Space.view({
      name: "Crowd",
      reads: { time: Video.Time },
      view: (g) =>
        g.world.camera({ position: [0, 0, 30], projection: { kind: "perspective", fov: 40 } }).children(
          g.group.rotation([0, 0, g.reads.time.age * 30]).children(
            Array.from({ length: 400 }, (_, i) =>
              g.box
                .geometry({ width: 0.3, height: 0.3, depth: 0.3 })
                .position([(i % 20) - 10, Math.floor(i / 20) - 10, 0])
                .material({ color: "#C9CACB", roughness: 0.3 }),
            ),
          ),
        ),
    })
    const Shot = Video.view({
      name: "Shot",
      view: (v) =>
        samples === undefined ? v.space(World(v, {})) : v.space(World(v, {})).shutter({ samples, open: 1 }),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 32, height: 32, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { canvas } = yield* skiaOver(film.assets)
    const scene = yield* film.sceneAt(Film.FrameIndex.make(12))
    // Warm, then the best of five: what drawing one frame's description costs.
    yield* canvas.rgba(scene)
    let best = Infinity
    for (let run = 0; run < 5; run++) {
      const start = performance.now()
      yield* canvas.rgba(scene)
      best = Math.min(best, performance.now() - start)
    }
    return best
  }).pipe(Effect.scoped)

describe("a shutter's drawing", () => {
  it.effect.skipIf(!spaceReady)("binds the samples the compiler decoded, without decoding them again", () =>
    Effect.gen(function* () {
      const single = yield* crowd(undefined)
      const shutter = yield* crowd(4)
      expect(shutter).toBeLessThan(8 * single)
    }).pipe(Effect.provide(services)),
  )
})
