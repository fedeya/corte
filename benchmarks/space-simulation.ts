import { BunServices } from "@effect/platform-bun"
import { Effect, Layer, Predicate, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Film, Skia, Space, Video } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import * as Native from "../packages/runtime/src/native.ts"

// Times a simulation stepped on the GPU, read the ways a render reads it: frame 500 first, alone
// (a cold seek from the start), every frame in order, frames back from the last one drawn, and
// several frames at once. Each frame's pixels are hashed: every way must give frame 500's hash.
// The renderer's counters say how many steps each way ran and how many bytes the run holds: its
// working states, its attributes and parameters, and the states it saved.
//
//   bun benchmarks/space-simulation.ts               # every size
//   bun benchmarks/space-simulation.ts 100000        # one size

const video = { width: 640, height: 360, fps: 30 }
const rate = 120
const target = 500

// Drops that fall, bounce twice off the ground and start again at the top: where each is depends
// on every step before.
const Rain = Space.simulation("Rain", {
  params: Schema.Struct({ seed: Schema.Finite }),
  state: {
    position: { size: 3, bounds: { low: [-6, 0, -3], high: [6, 7, 3] } },
    velocity: { size: 3 },
    hits: { size: 1 },
  },
  init: Space.wgsl`
    let s = u32(params.seed);
    output.position = vec3f(random(input.index, s) * 12.0 - 6.0, random(input.index, s + 1u) * 7.0, random(input.index, s + 2u) * 6.0 - 3.0);
    output.velocity = vec3f(0.0, -6.0, 0.0);`,
  update: Space.wgsl`
    var v = state.velocity + vec3f(0.3, -9.8, 0.0) * input.deltaTime;
    var p = state.position + v * input.deltaTime;
    if (p.y < 0.0) { p.y = -p.y; v = vec3f(v.x * 0.4, -v.y * 0.3, v.z * 0.4); output.hits = state.hits + 1.0; }
    if (output.hits > 1.0 || abs(p.x) > 6.0) {
      let s = u32(params.seed) + input.step * 4u;
      p = vec3f(random(input.index, s) * 12.0 - 6.0, 7.0, random(input.index, s + 1u) * 6.0 - 3.0);
      v = vec3f(0.0, -6.0, 0.0);
      output.hits = 0.0;
    }
    output.position = clamp(p, vec3f(-6.0, 0.0, -3.0), vec3f(6.0, 7.0, 3.0));
    output.velocity = v;`,
})

const film = (count: number) =>
  Film.make({
    video,
    timeline: () =>
      Effect.gen(function* () {
        const rain = yield* Rain.simulate({ seed: 3, count, rate, length: "20 seconds" })
        const Street = Space.view({
          name: "Street",
          reads: { time: Video.Time },
          view: (h) =>
            h.world
              .camera({ position: [0, 3, 11], target: [0, 3, 0], projection: { kind: "perspective", fov: 45 } })
              .environment({ background: "#05070B" })
              .children(
                h.points
                  .geometry({ positions: Space.sample(rain, h.reads.time).position, diameter: 0.02 })
                  .material({ unlit: true, color: "#A9C4E8" }),
              ),
        })
        yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Street(h, {})) }), { length: "20 seconds" })
      }),
  })

const hash = (rgba: Uint8Array) => {
  let h = 2_166_136_261
  for (let i = 0; i < rgba.length; i += 7) h = Math.imul(h ^ (rgba[i] ?? 0), 16_777_619)
  return h >>> 0
}

const Counters = Schema.Struct({ simulationSteps: Schema.Finite, simulationBytes: Schema.Finite })
/** The renderer's counters, as the addon exports them: a call that answers an object to decode. */
type ReadCounters = () => object
const isReadCounters = (value: unknown): value is ReadCounters => Predicate.isFunction(value)
const Addon = Schema.Struct({ spaceCounters: Schema.declare(isReadCounters) })
const counters = Effect.gen(function* () {
  const { exports } = yield* Native.open
  const { spaceCounters } = yield* Schema.decodeUnknownEffect(Addon)(exports)
  return yield* Schema.decodeUnknownEffect(Counters)(spaceCounters())
})

/** A film prepared in a scope of its own, and a way to time drawing its frames. */
const opened = Effect.fnUntraced(function* (count: number) {
  const prepared = yield* Film.prepare(film(count))
  const canvas = yield* (yield* Rasterizer).prepare(prepared.assets)
  const draw = Effect.fnUntraced(function* (index: number) {
    const described = yield* prepared.sceneAt(Film.FrameIndex.make(index))
    return hash(yield* canvas.rgba(described, { background: "#000000" }))
  })
  return draw
})

/** Draws `indices`, `concurrency` at a time, and says how long it took, how many steps and the hashes. */
const timed = Effect.fnUntraced(function* (
  draw: (index: number) => Effect.Effect<number, unknown, never>,
  indices: ReadonlyArray<number>,
  concurrency: number = 1,
) {
  const before = yield* counters
  const start = performance.now()
  const hashes = yield* Effect.forEach(indices, draw, { concurrency })
  const ms = performance.now() - start
  const after = yield* counters
  return { ms, steps: after.simulationSteps - before.simulationSteps, hashes, bytes: after.simulationBytes }
})

const run = Effect.fnUntraced(function* (count: number) {
  const idle = (yield* counters).simulationBytes
  // Frame 500 first: every step from the start, saving states on the way.
  const cold = yield* Effect.scoped(Effect.flatMap(opened(count), (draw) => timed(draw, [target])))
  const alone = cold.hashes[0]
  const freed = (yield* counters).simulationBytes - idle
  const ways = yield* Effect.scoped(
    Effect.gen(function* () {
      const draw = yield* opened(count)
      const ordered = yield* timed(
        draw,
        Array.from({ length: target + 1 }, (_, i) => i),
      )
      // Back from the last frame drawn, a frame at a time and a second at a time.
      const back = yield* timed(draw, [499, 498, 497, 496])
      const jumps = yield* timed(draw, [470, 440, 410, 380])
      const parallel = yield* timed(draw, [target, 499, 501, 498, 502, target], 6)
      return { ordered, back, jumps, parallel }
    }),
  )
  const mismatched = [ways.ordered.hashes[target], ways.parallel.hashes[0], ways.parallel.hashes[5]].filter(
    (h) => h !== alone,
  ).length
  return {
    count,
    stateMiB: +((count * 7 * 4) / 1024 / 1024).toFixed(2),
    coldSeekMs: +cold.ms.toFixed(1),
    coldSteps: cold.steps,
    orderedFrameMs: +(ways.ordered.ms / (target + 1)).toFixed(2),
    orderedStepsPerFrame: +(ways.ordered.steps / (target + 1)).toFixed(2),
    backFrameMs: +(ways.back.ms / 4).toFixed(2),
    backStepsPerFrame: ways.back.steps / 4,
    jumpBackMs: +(ways.jumps.ms / 4).toFixed(2),
    jumpBackSteps: ways.jumps.steps / 4,
    parallelFrameMs: +(ways.parallel.ms / 6).toFixed(2),
    parallelSteps: ways.parallel.steps,
    heldMiB: +((ways.parallel.bytes - idle) / 1024 / 1024).toFixed(1),
    heldAfterScopeMiB: +(freed / 1024 / 1024).toFixed(1),
    mismatched,
  }
})

const [only] = process.argv.slice(2)
const sizes = only === undefined ? [10_000, 100_000, 1_000_000] : [Number(only)]

const program = Effect.gen(function* () {
  for (const count of sizes) console.log(JSON.stringify(yield* run(count)))
})

const services = Layer.mergeAll(BunServices.layer, FetchHttpClient.layer)
await Effect.runPromise(program.pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))))
