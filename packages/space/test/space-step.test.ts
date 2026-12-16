import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const box = { low: [-2, -1, -1], high: [2, 1, 1] } as const
const Advance = Space.compute("Advance", {
  params: Schema.Struct({ dt: Schema.Finite }),
  attributes: { point: { size: 3 } },
  outputs: { point: { size: 3, bounds: ({ dt }) => ({ low: [-2, -1, -1], high: [2 + dt, 1, 1] }) } },
  wgsl: Space.wgsl`output.point = attributes.point + vec3f(params.dt,0.0,0.0);`,
})
const points = Space.input.list("points", { size: 3 })
const last = Space.declare`fn lastPoint() -> vec3f { return ${points.load}(${points.count}()-1u); }`
const Gather = Space.compute("Gather", { outputs: { value: { size: 3 } }, wgsl: Space.wgsl`output.value = ${last}();` })
const cells = Space.input.list("cells", { size: 3 })
const Correct = Space.compute("Correct", {
  attributes: { previous: { size: 3 }, predicted: { size: 3 } },
  outputs: { position: { size: 3 } },
  wgsl: Space.wgsl`
    let delta = attributes.predicted - attributes.previous;
    output.position = ${cells.load}(0u) - delta * 0.5;`,
})
const make = (iterations: number) =>
  Space.simulation("Coupled", {
    state: { position: { size: 3, bounds: box } },
    init: Space.wgsl`output.position = vec3f(select(-1.0,0.0,input.index==256u),0.0,0.0);`,
    update: ({ state, seconds }) => {
      let predicted = state.position
      for (let i = 0; i < iterations; i++) predicted = Advance.with({ point: predicted, dt: seconds }).point
      const sampled = Gather.with({ points: predicted, count: 1 })
      return Correct.with({ previous: state.position, predicted, cells: sampled.value })
    },
  })

const film = (iterations: number, recording = make(iterations).simulate({ count: 257, rate: 8, length: "1 second" })) =>
  Film.make({
    video: { width: 64, height: 64, fps: 24 },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        const run = yield* recording
        const Dots = Space.view({
          name: "Dots",
          reads: { time: Video.Time },
          view: (h) =>
            h.world
              .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
              .environment({ background: "black" })
              .children(
                h.points
                  .geometry({ positions: Space.sample(run, h.reads.time).position, diameter: 0.5 })
                  .material({ unlit: true }),
              ),
        })
        yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Dots(h, {})) }), { length: "1 second" })
      }),
  })

it.effect("shares predictions, releases temporaries after their last reader and saves just the state", () =>
  Effect.gen(function* () {
    for (const n of [2, 8]) {
      const prepared = yield* Film.prepare(film(n))
      const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(12))
      const summary = layout.flatMap((item) => item.computes ?? [])[0]?.simulation
      expect(summary).toMatchObject({ step: 4, stateBytes: 257 * 12, graph: { temporaryBytes: 257 * 24 + 12 } })
      expect(summary?.graph?.calls).toHaveLength(n + 2)
      expect(summary?.graph?.calls.slice(-2)).toEqual([
        { program: "Gather", count: 1, dependencies: [n - 1] },
        { program: "Correct", count: 257, dependencies: [n - 1, n] },
      ])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares element 256 across workgroups and seeks by whole steps", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(film(2))
    const { look } = yield* skiaOver(prepared.assets)
    for (const [index, x] of [
      [18, 44],
      [3, 34],
      [12, 40],
      [9, 38],
      [18, 44],
    ] as const) {
      const frame = yield* prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
      const ink = frame.inkColumns()
      expect(((ink[0] ?? 0) + (ink.at(-1) ?? 0) + 1) / 2).toBeCloseTo(x, 0)
    }
  }).pipe(Effect.provide(services)),
)

const wall = Space.input.distance("wall")
const Probe = Space.compute("Probe", {
  outputs: { point: { size: 3 } },
  wgsl: Space.wgsl`let hit = ${wall.sample}(vec3f(0.55,0.0,0.0));
    output.point = hit.normal * hit.distance;`,
})
const composed = Space.simulation("Probes", {
  state: { position: { size: 3, bounds: box } },
  params: Schema.Struct({ speed: Schema.Finite }),
  init: Space.wgsl``,
  update: ({ state, params, elements }) => {
    const probes = Probe.with({ count: elements(16) })
    const predicted = Advance.with({ point: state.position, dt: params.speed })
    return Correct.with({ previous: state.position, predicted: predicted.point, cells: probes.point })
  },
})

export const contracts = (field: Space.DistanceField) => {
  const base = { count: 257, rate: 60, length: "1 second", speed: 1 } as const
  void composed.simulate({ ...base, wall: { field } })
  // @ts-expect-error a distance input used transitively by a step is required
  void composed.simulate(base)
  // @ts-expect-error the graph binds cells internally
  void composed.simulate({ ...base, wall: { field }, cells: Space.list([0, 0, 0], { size: 3 }) })
  const options = { state: { position: { size: 3 } }, init: Space.wgsl`` } as const
  Space.simulation("Leaks", {
    ...options,
    // @ts-expect-error returning an extra column would leak a temporary into the next step
    update: ({ state }) => {
      const more = { ...state, scratch: state.position }
      return more
    },
  })
  // @ts-expect-error a step returns all state fields
  Space.simulation("Missing", { ...options, update: () => ({}) })
  // @ts-expect-error the graph is constructed synchronously
  Space.simulation("Async", { ...options, update: async ({ state }) => state })
  Space.simulation("Types", {
    ...options,
    update: ({ state, seconds }) => {
      // @ts-expect-error a step value is symbolic
      void (seconds * 2)
      // @ts-expect-error a step column cannot be used as an ordinary computed column
      const frame: Space.Computed<3> = state.position
      void frame
      // @ts-expect-error an attribute and a parameter have different shapes
      Advance.with({ point: state.position, dt: state.position })
      return state
    },
  })
}

it.effect.skipIf(!spaceReady)("samples distance in a fixed-size call and reads it from a different population", () =>
  Effect.gen(function* () {
    const field = yield* Space.distanceField(Space.tags.box, { cellSize: 0.05 })
    const prepared = yield* Film.prepare(
      film(
        1,
        composed.simulate({
          count: 257,
          rate: 8,
          length: "1 second",
          speed: (now) => now.age,
          wall: { field, placement: (now) => ({ position: [now.age * 0.1, 0, 0] }) },
        }),
      ),
    )
    const { look } = yield* skiaOver(prepared.assets)
    const frame = yield* prepared.sceneAt(Film.FrameIndex.make(12)).pipe(Effect.flatMap(look))
    const ink = frame.inkColumns()
    // Box's right face is at 0.55. The zero distance term leaves -speed / 2.
    expect(((ink[0] ?? 0) + (ink.at(-1) ?? 0) + 1) / 2).toBeCloseTo(28, 0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "reports intermediate list misses at the offending call and step, even between two steps",
  () =>
    Effect.gen(function* () {
      const Wrong = Space.compute("Lookup", {
        params: Schema.Struct({ step: Schema.Int.check(Schema.isGreaterThan(0)) }),
        outputs: { position: { size: 3 } },
        wgsl: Space.wgsl`output.position = ${points.load}(select(0u, 257u, params.step >= 2));`,
      })
      const bad = Space.simulation("BadIndex", {
        state: { position: { size: 3, bounds: box } },
        init: Space.wgsl``,
        update: ({ state, count, step }) => Wrong.with({ step, points: state.position, count }),
      })
      const prepared = yield* Film.prepare(film(1, bad.simulate({ count: 257, rate: 8, length: "1 second" })))
      const { look } = yield* skiaOver(prepared.assets)
      const draw = (i: number) => prepared.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
      yield* draw(3)
      const exit = yield* Effect.exit(draw(4))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
        "BadIndex: at step 2, Lookup #1 read points past its end",
      )
      yield* draw(3)
    }).pipe(Effect.provide(services)),
)

it("refuses to carry a different population or another simulation's column", () => {
  const options = { state: { position: { size: 3 } }, init: Space.wgsl`` } as const
  expect(() =>
    Space.simulation("WrongCount", {
      ...options,
      update: ({ state }) => ({ position: Gather.with({ points: state.position, count: 1 }).value }),
    }),
  ).toThrow("simulation's count")
  Space.simulation("Outer", {
    ...options,
    update: ({ state }) => {
      expect(() => Space.simulation("Other", { ...options, update: () => state })).toThrow("another simulation")
      return state
    },
  })
})

it.effect("checks a compute's parameter refinements at the step where the value changes", () =>
  Effect.gen(function* () {
    const Scale = Space.compute("Scale", {
      params: Schema.Struct({ gain: Schema.Finite.check(Schema.isGreaterThan(0)) }),
      attributes: { point: { size: 3 } },
      outputs: { position: { size: 3 } },
      wgsl: Space.wgsl`output.position=attributes.point * params.gain;`,
    })
    const Stretch = Space.simulation("Stretch", {
      state: { position: { size: 3, bounds: box } },
      params: Schema.Struct({ gain: Schema.Finite }),
      init: Space.wgsl``,
      update: ({ state, params }) => Scale.with({ point: state.position, gain: params.gain }),
    })
    const run = Stretch.simulate({ count: 1, rate: 8, length: "1 second", gain: (now) => (now.age < 0.5 ? 1 : 0) })
    const exit = yield* Effect.exit(Film.prepare(film(1, run)))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("Scale #1: step 4")
  }).pipe(Effect.provide(services)),
)
