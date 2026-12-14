import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import { timed } from "../src/engine/gpu.ts"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// A measure of one frame times each step of drawing its 3D on the GPU: what `corte frame --measure`
// tells as "its 3D on the GPU". Each world the frame shows is timed apart, with its own samples. A
// GPU starts a pass before the one before it ends, so each pass is timed from where the one before
// it ended: the steps add up to no more than the frame took.

const World = Space.view({
  name: "Focused",
  reads: { time: Video.Time },
  view: (g) =>
    g.world
      .camera({
        position: [0, 1, 5],
        target: [0, 0.5, 0],
        projection: { kind: "perspective", fov: 40 },
        focus: { distance: 2, blur: 0.04 },
      })
      .environment({ occlusion: { radius: 0.5 } })
      .children(
        g.box
          .geometry({ width: 1, height: 1, depth: 1 })
          .position([0, 0.5, 0])
          .rotation([0, g.reads.time.age * 90, 0]),
        g.plane.geometry({ width: 10, height: 10 }).rotation([-90, 0, 0]),
      ),
})

const Blurred = Video.view({ name: "Blurred", view: (v) => v.space(World(v, {})).shutter({ samples: 3, open: 1 }) })

const Two = Video.view({
  name: "Two",
  view: (v) =>
    v.group.children(
      v
        .space(World(v, {}))
        .shutter({ samples: 3, open: 1 })
        .geometry({ at: { x: 0, y: 0 }, width: 160, height: 180 }),
      v.space(World(v, {})).geometry({ at: { x: 160, y: 0 }, width: 160, height: 180 }),
    ),
})

/** The middle frame of `Shot`, drawn once warm, and how to draw it again. */
const drawing = (Shot: typeof Blurred | typeof Two) =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 320, height: 180, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { canvas } = yield* skiaOver(film.assets)
    const scene = yield* film.sceneAt(Film.FrameIndex.make(12))
    yield* canvas.rgba(scene)
    return { draw: canvas.rgba(scene) }
  })

// Only a GPU that writes times at the ends of passes is timed: Apple's and most others do.
const timesPasses = process.platform === "darwin"

describe("timing a frame's 3D on the GPU", () => {
  it.effect.skipIf(!spaceReady)("names each step, counts its samples, and adds up to no more than the frame", () =>
    Effect.gen(function* () {
      const { draw } = yield* drawing(Blurred)
      // On the wall's clock: a test's own stands still.
      const start = performance.now()
      const [times] = yield* timed(draw)
      const took = performance.now() - start
      if (!timesPasses && times.worlds.length === 0) return expect(times.untimed).toBe(1)
      expect(times.worlds).toHaveLength(1)
      const [world] = times.worlds
      expect(world?.samples).toBe(3)
      const named = new Map(world?.steps.map((step) => [step.step, step]))
      expect(named.get("focus")?.samples).toBe(3)
      expect(named.get("occlusion")?.samples).toBe(3)
      expect(named.get("solid things")?.samples).toBe(3)
      expect(named.get("shutter")?.samples).toBe(3)
      expect(named.get("output")?.samples).toBe(1)
      for (const step of world?.steps ?? []) expect(step.ms).toBeGreaterThanOrEqual(0)
      const total = (world?.steps ?? []).reduce((sum, step) => sum + step.ms, 0)
      expect(total).toBeLessThanOrEqual(took)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect.skipIf(!spaceReady)("times each world of a frame apart, with its own samples", () =>
    Effect.gen(function* () {
      const { draw } = yield* drawing(Two)
      const [times] = yield* timed(draw)
      if (!timesPasses && times.worlds.length === 0) return
      expect(times.worlds.map((world) => world.samples).sort((a, b) => a - b)).toEqual([1, 3])
      const still = times.worlds.find((world) => world.samples === 1)
      expect(still?.steps.every((step) => step.samples === 1)).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect.skipIf(!spaceReady)("times nothing drawn outside a measure", () =>
    Effect.gen(function* () {
      const { draw } = yield* drawing(Blurred)
      yield* draw
      const [times] = yield* timed(Effect.void)
      expect(times).toEqual({ worlds: [], untimed: 0 })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
