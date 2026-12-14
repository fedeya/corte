import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Predicate, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import * as Native from "../../runtime/src/native.ts"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const fps = 24
const size = 64
const camera: Space.Camera = {
  position: [0, 2, 10],
  target: [0, 2, 0],
  projection: { kind: "orthographic", height: 5 },
}

// Balls dropped from different heights that bounce, losing a fifth of their speed at each bounce:
// where a ball is depends on every bounce before, so nothing can say where it is at a moment
// without stepping there.
const Bounce = Space.simulation("Bounce", {
  params: Schema.Struct({ seed: Schema.Finite, gravity: Schema.Finite }),
  state: { position: { size: 3, bounds: { low: [-2.5, 0, -1], high: [2.5, 4.5, 1] } }, velocity: { size: 3 } },
  init: Space.wgsl`
    let s = u32(params.seed);
    output.position = vec3f(f32(input.index) / f32(input.count) * 4.0 - 2.0, 1.0 + 3.0 * random(input.index, s), 0.0);
    output.velocity = vec3f(0.0, 0.0, 0.0);`,
  update: Space.wgsl`
    output.velocity = state.velocity + vec3f(0.0, -params.gravity, 0.0) * input.seconds;
    output.position = state.position + output.velocity * input.seconds;
    if (output.position.y < 0.0) {
      output.position.y = -output.position.y;
      output.velocity.y = -0.8 * output.velocity.y;
    }
    output.position = clamp(output.position, vec3f(-2.5, 0.0, -1.0), vec3f(2.5, 4.5, 1.0));`,
})

const film = (shutter: boolean, rate = 96, rotate = false) =>
  Film.make({
    video: { width: size, height: size, fps },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        const balls = yield* Bounce.simulate({ seed: 7, gravity: 9.8, count: 12, rate, length: "25 seconds" })
        const Balls = Space.view({
          name: "Balls",
          reads: { time: Video.Time },
          view: (h) => {
            const { position } = Space.sample(balls, h.reads.time)
            const firstBatch = h.reads.time.age === 1
            return h.world
              .camera(camera)
              .environment({ background: "black" })
              .children(
                h.points.geometry({ positions: position, diameter: 0.5 }).material({ unlit: true }),
                // Leave 256 distinct shapes behind on the next draw, forcing a new stage.
                rotate &&
                  Array.from({ length: firstBatch ? 256 : 1 }, (_, i) =>
                    h.box.geometry({ width: i + (firstBatch ? 1 : 257) }).position([500, 0, 0]),
                  ),
              )
          },
        })
        const Shot = Video.view({
          name: "Shot",
          view: (h) => {
            const screen = h.space(Balls(h, {}))
            return shutter ? screen.shutter({ samples: 4, open: 0.5 }) : screen
          },
        })
        yield* Film.shot(Shot, { length: "25 seconds" })
      }),
  })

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

/** Frames of a film, prepared in a scope of their own: its simulations are let go when it closes. */
const frames = (shutter: boolean, indices: ReadonlyArray<number>, concurrent = false) =>
  Effect.scoped(
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(film(shutter))
      const { look } = yield* skiaOver(prepared.assets)
      const draw = (index: number) =>
        prepared.sceneAt(Film.FrameIndex.make(index)).pipe(
          Effect.flatMap(look),
          Effect.map(({ pixels }) => Array.from(pixels)),
        )
      return yield* Effect.forEach(indices, draw, { concurrency: concurrent ? "unbounded" : 1 })
    }),
  )

it.effect("inspects where a simulation is read, its steps and the bytes of its state", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(film(false))
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(48))
    expect(layout.flatMap((item) => item.computes ?? [])).toEqual([
      {
        program: "Bounce",
        count: 12,
        params: { seed: 7, gravity: 9.8 },
        attributes: [],
        inputs: [],
        outputs: [
          { name: "position", size: 3, bytes: 144, bounds: { low: [-2.5, 0, -1], high: [2.5, 4.5, 1] } },
          { name: "velocity", size: 3, bytes: 144 },
        ],
        simulation: { rate: 96, steps: 2400, step: 192, toward: 0, stateBytes: 288 },
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("dies at the timeline with what to change in a run's options", () =>
  Effect.gen(function* () {
    const ran = yield* Effect.exit(Bounce.simulate({ seed: 1, gravity: 9.8, count: -1, rate: 30, length: "1 second" }))
    expect(Exit.isFailure(ran) && Cause.pretty(ran.cause)).toContain("Bounce.simulate: count is -1")
    const rate = yield* Effect.exit(Bounce.simulate({ seed: 1, gravity: 9.8, count: 1, rate: 0.5, length: "1 second" }))
    expect(Exit.isFailure(rate) && Cause.pretty(rate.cause)).toContain("rate of whole steps a second")
  }),
)

it.effect.skipIf(!spaceReady)("shares simulation state across geometry rotations and frees it with the source", () =>
  Effect.gen(function* () {
    const before = yield* counters
    yield* Effect.scoped(
      Effect.gen(function* () {
        const prepared = yield* Film.prepare(film(false, 96, true))
        const { look } = yield* skiaOver(prepared.assets)
        const draw = (index: number) => prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
        const initial = yield* draw(24)
        const warm = yield* counters
        yield* draw(48)
        const advanced = yield* counters
        expect(advanced.simulationSteps - warm.simulationSteps).toBe(96)
        expect(advanced.simulationBytes).toBeGreaterThan(before.simulationBytes)
        const again = yield* draw(24)
        expect(again.pixels).toEqual(initial.pixels)
        expect((yield* counters).simulationSteps).toBe(advanced.simulationSteps)
      }),
    )
    expect((yield* counters).simulationBytes).toBe(before.simulationBytes)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "draws frame 500 the same alone, after every frame before it, after a later one and in parallel",
  () =>
    Effect.gen(function* () {
      const before = yield* counters
      const [alone = []] = yield* frames(false, [500])
      const [first = []] = yield* frames(false, [0])
      // The balls moved: frame 500 isn't the first frame.
      expect(alone).not.toEqual(first)
      const sequence = yield* frames(
        false,
        Array.from({ length: 501 }, (_, index) => index),
      )
      expect(sequence[500]).toEqual(alone)
      const backward = yield* frames(false, [560, 520, 500])
      expect(backward[2]).toEqual(alone)
      const parallel = yield* frames(false, [500, 499, 501, 500, 300, 500], true)
      for (const index of [0, 3, 5]) expect(parallel[index]).toEqual(alone)
      expect(parallel[1]).toEqual(sequence[499])
      expect(parallel[2]).not.toEqual(alone)
      // Each scope let its runs go: the process holds nothing more than before.
      const after = yield* counters
      expect(after.simulationBytes).toBe(before.simulationBytes)
      expect(after.simulationSteps).toBeGreaterThan(before.simulationSteps)
    }).pipe(Effect.provide(services)),
  60_000,
)

it.effect.skipIf(!spaceReady)("draws a shutter's samples between steps the same in any order", () =>
  Effect.gen(function* () {
    const [alone = []] = yield* frames(true, [500])
    const again = yield* frames(true, [500, 500, 510, 500])
    for (const index of [0, 1, 3]) expect(again[index]).toEqual(alone)
    const shuffled = yield* frames(true, [510, 120, 500, 499, 500], true)
    expect(shuffled[2]).toEqual(alone)
    expect(shuffled[4]).toEqual(alone)
    const [still = []] = yield* frames(false, [500])
    // Four samples between steps blur the balls: not the frame without a shutter.
    expect(alone).not.toEqual(still)
  }).pipe(Effect.provide(services)),
)

// One point carried one unit a second to the right by a speed the film gives at each step: where
// it is is the sum of every speed before.
const Carry = Space.simulation("Carry", {
  params: Schema.Struct({ speed: Schema.Finite }),
  state: { position: { size: 3, bounds: { low: [-3, -1, -1], high: [3, 1, 1] } } },
  init: Space.wgsl`output.position = vec3f(-2.0, 0.0, 0.0);`,
  update: Space.wgsl`output.position = state.position + vec3f(params.speed * input.seconds, 0.0, 0.0);`,
})

it.effect.skipIf(!spaceReady)("shares steps across lengths without sharing the end or interpolating at it", () =>
  Effect.gen(function* () {
    const Hold = Space.simulation("Hold", {
      params: Schema.Struct({ speed: Schema.Finite }),
      state: { position: { size: 3, bounds: { low: [-2, -1, -1], high: [2, 1, 1] } } },
      init: Space.wgsl`output.position = vec3f(-1.0, 0.0, 0.0);`,
      update: Space.wgsl`output.position = state.position + vec3f(params.speed * input.seconds, 0.0, 0.0);`,
      between: Space.wgsl`output = before;`,
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: size, height: size, fps },
        defaultFont: Inter,
        timeline: () =>
          Effect.gen(function* () {
            const short = yield* Hold.simulate({ speed: 1, count: 1, rate: 2, length: "1 second" })
            const long = yield* Hold.simulate({ speed: 1, count: 1, rate: 2, length: "2 seconds" })
            const Dot = Space.view({
              name: "Dot",
              reads: { time: Video.Time },
              view: (h) => {
                const now = h.reads.time
                const run = now.age < 1.5 ? short : long
                return h.world
                  .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
                  .environment({ background: "black" })
                  .children(
                    h.points
                      .geometry({ positions: Space.sample(run, now).position, diameter: 0.5 })
                      .material({ unlit: true }),
                  )
              },
            })
            yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Dot(h, {})) }), { length: "3 seconds" })
          }),
      }),
    )
    const { look } = yield* skiaOver(prepared.assets)
    const center = (index: number) =>
      prepared.sceneAt(Film.FrameIndex.make(index)).pipe(
        Effect.flatMap(look),
        Effect.map((frame) => {
          const ink = frame.inkColumns()
          return ((ink[0] ?? 0) + (ink.at(-1) ?? 0)) / 2
        }),
      )
    // The short run warms the cache. A held step advances exactly at each endpoint.
    const centers = yield* Effect.forEach([23, 24, 25, 36, 47, 48, 49, 24], center)
    expect(centers.map(Math.round)).toEqual([24, 32, 32, 40, 40, 48, 48, 32])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("follows parameters that change at each step and blends between steps", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: size, height: size, fps },
        defaultFont: Inter,
        timeline: () =>
          Effect.gen(function* () {
            // Still for a second, then one unit a second: at 3 seconds it's 2 units on, at x = 0.
            const carry = yield* Carry.simulate({
              speed: (now) => (now.age < 1 ? 0 : 1),
              count: 1,
              rate: 10,
              length: "4 seconds",
            })
            const Dot = Space.view({
              name: "Dot",
              reads: { time: Video.Time },
              view: (h) =>
                h.world
                  .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
                  .environment({ background: "black" })
                  .children(
                    h.points
                      .geometry({ positions: Space.sample(carry, h.reads.time).position, diameter: 0.5 })
                      .material({ unlit: true }),
                  ),
            })
            yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Dot(h, {})) }), { length: "4 seconds" })
          }),
      }),
    )
    const { look } = yield* skiaOver(prepared.assets)
    const columns = (index: number) =>
      prepared.sceneAt(Film.FrameIndex.make(index)).pipe(
        Effect.flatMap(look),
        Effect.map((frame) => frame.inkColumns()),
      )
    const middle = (ink: ReadonlyArray<number>) => ((ink[0] ?? 0) + (ink.at(-1) ?? 0)) / 2
    // A step moves by the speed at its own moment: steps 10 to 30 at one unit a second, so at
    // 3 s the point is 2.1 units on, a tenth of a unit (1.6 pixels) right of the middle.
    expect(middle(yield* columns(72))).toBeCloseTo(size / 2 + 1.6, 0)
    expect(middle(yield* columns(12))).toBeCloseTo(middle(yield* columns(0)), 0)
    // Frame 49, at 2.04 s, falls between two steps a tenth of a second apart: blended, the point
    // has moved a little past frame 48's step and not yet to the next one.
    const pixels = (index: number) =>
      prepared.sceneAt(Film.FrameIndex.make(index)).pipe(
        Effect.flatMap(look),
        Effect.map((frame) => Array.from(frame.pixels)),
      )
    const [onStep, between, nextStep] = [yield* pixels(48), yield* pixels(49), yield* pixels(50)]
    expect(between).not.toEqual(onStep)
    expect(between).not.toEqual(nextStep)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose state blows up, naming the field and the step", () =>
  Effect.gen(function* () {
    const Blow = Space.simulation("Blow", {
      state: { position: { size: 3, bounds: { low: [-1, -1, -1], high: [1, 1, 1] } }, speed: { size: 1 } },
      init: Space.wgsl`output.speed = 1.0;`,
      // Past step 5 the speed grows a hundred billion times a step, which no float holds for long.
      update: Space.wgsl`output.speed = select(state.speed, state.speed * 1e11, input.step > 5u);`,
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: size, height: size, fps },
        defaultFont: Inter,
        timeline: () =>
          Effect.gen(function* () {
            const blow = yield* Blow.simulate({ count: 3, rate: 24, length: "1 second" })
            const View = Space.view({
              name: "Blowing",
              reads: { time: Video.Time },
              view: (h) =>
                h.world
                  .camera(camera)
                  .children(h.points.geometry({ positions: Space.sample(blow, h.reads.time).position, diameter: 0.2 })),
            })
            yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(View(h, {})) }), { length: "1 second" })
          }),
      }),
    )
    const { look } = yield* skiaOver(prepared.assets)
    const draw = (index: number) => prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
    yield* draw(2)
    const failed = yield* Effect.exit(draw(12))
    expect(Exit.isFailure(failed) && Cause.pretty(failed.cause)).toContain(
      "Blow: 3 of 3 elements hold a speed that isn't a finite number (NaN or infinity) at step 12",
    )
  }).pipe(Effect.provide(services)),
)
