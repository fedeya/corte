import { expect, it } from "@effect/vitest"
import { Effect, Predicate, Schema } from "effect"
import { Film, Space, Video } from "corte-video"
import * as Native from "../../runtime/src/native.ts"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// Making a pipeline compiles the scene's shaders for the GPU: half a second for a film's shader on
// an M-series Mac. A film's shader can be drawn solid or clear, through glass, into fog, on both
// sides or mirrored, with several samples a pixel or one; the renderer makes each of those the
// first time a frame draws that way, not all of them when the shader is added.

const Counters = Schema.Struct({ pipelines: Schema.Finite })
type ReadCounters = () => object
const isReadCounters = (value: unknown): value is ReadCounters => Predicate.isFunction(value)
const Addon = Schema.Struct({ spaceCounters: Schema.declare(isReadCounters) })
const made = Effect.gen(function* () {
  const { exports } = yield* Native.open
  const { spaceCounters } = yield* Schema.decodeUnknownEffect(Addon)(exports)
  return (yield* Schema.decodeUnknownEffect(Counters)(spaceCounters())).pipelines
})

const h = Space.tags
const video = { width: 32, height: 32, fps: 24 }
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }

const world = h.world.camera(camera)

const draw = Effect.fnUntraced(function* (picture: Space.Picture) {
  const Shot = Video.view({ name: "Pipelines", view: (v) => v.space(picture) })
  const film = yield* Film.prepare(
    Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Shot, { length: "1 second" }) }),
  )
  yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
})

/** How many pipelines drawing `picture` made. */
const making = (picture: Space.Picture) =>
  Effect.gen(function* () {
    const before = yield* made
    yield* draw(picture)
    return (yield* made) - before
  })

it.effect.skipIf(!spaceReady)("makes a film shader's pipelines as frames first draw with them", () =>
  Effect.gen(function* () {
    // The renderer's own pipelines for a solid box, made before the film's shader is added.
    yield* draw(world.children(h.box))
    const Tint = Space.shader("Tint", {
      params: Schema.Struct({ amount: Schema.Finite }),
      surface: Space.wgsl`surface.color = surface.color * params.amount;`,
    })
    const tinted = world.children(h.box.material(Tint.with({ amount: 0.5 })))
    // One for the solid, one-sided, antialiased way it's drawn, and none of the others.
    expect(yield* making(tinted)).toBe(1)
    // Drawn the same way again, by a film prepared again, it makes nothing: the film gets the
    // program the first one made, and its pipelines.
    expect(yield* making(tinted)).toBe(0)
    // Clear, it makes the way clear things are drawn, once.
    const clear = world.children(h.box.material({ opacity: 0.5 }).material(Tint.with({ amount: 0.5 })))
    expect(yield* making(clear)).toBeGreaterThan(0)
    expect(yield* making(clear)).toBe(0)
  }).pipe(Effect.provide(services)),
)
