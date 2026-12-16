import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Film, Movie, Space } from "corte-video"
import { services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { draw } from "./step-film.ts"

const box = { cells: [8, 6, 7], low: [-4, -6, -1], high: [4, 6, 2.5], kernel: "quadratic" } as const
const zero = { low: [0, 0, 0], high: [0, 0, 0] } as const
const reference = Space.input.list("reference", { size: 4 })
const Normalize = Space.compute("Normalize", {
  attributes: { mass: { size: 1 }, momentum: { size: 3 } },
  outputs: { velocity: { size: 3 }, error: { size: 1, bounds: { low: [0], high: [0] } } },
  wgsl: Space.wgsl`
    let actual = vec4f(attributes.mass, attributes.momentum);
    let expected = ${reference.load}(input.index);
    output.error = select(0.0, 1.0, any(abs(actual - expected) > vec4f(0.0001)));
    if (attributes.mass > 0.0) { output.velocity = attributes.momentum / attributes.mass; }`,
})
const Flow = Space.simulation("Flow", {
  attributes: { point: { size: 3 }, mass: { size: 1 }, speed: { size: 3 } },
  state: { position: { size: 3, bounds: zero } },
  init: Space.wgsl``,
  update: ({ attributes }) => {
    const links = Space.transfer(attributes.point, box)
    const cells = links.toGrid({
      mass: attributes.mass,
      momentum: { size: 3, value: Space.wgsl`${attributes.mass} * ${attributes.speed}` },
    })
    const velocity = Normalize.with(cells).velocity
    const extra = links.toGrid({ weighted: { size: 3, value: Space.wgsl`${links.offset} * ${attributes.mass}` } })
    const result = links.toParticles({
      speed: velocity,
      first: { size: 3, value: Space.wgsl`${links.offset} / ${links.cellSize}` },
      residual: { size: 3, value: Space.wgsl`${extra.weighted} - ${cells.mass} * ${links.offset}` },
    })
    return {
      position: Space.wgsl`select(vec3f(0.0),vec3f(1.0),
      abs(${result.speed} - vec3f(2.0,-1.0,0.5)) + abs(${result.first}) + abs(${result.residual}) > vec3f(0.0001))`,
    }
  },
})

// The independent reference scatters directly, evaluating the centered
// quadratic basis as a function of distance in cell widths.
const basis = (d: number) => (d < 0.5 ? 0.75 - d * d : d < 1.5 ? 0.5 * (1.5 - d) ** 2 : 0)
const fixture = () => {
  const values = new Float64Array(8 * 6 * 7 * 4)
  const point: Array<number> = [],
    mass: Array<number> = [],
    speed: Array<number> = []
  // Each isolated pair has a mass-weighted mean speed of [2, -1, 0.5].
  for (const [x, y, z] of [
    [-3, -4, -0.5],
    [2.75, 3.75, 1.875],
    [0.125, -1, 0.25],
  ] as const) {
    point.push(x, y, z, x, y, z)
    mass.push(1, 3)
    speed.push(-1, 2, 2, 3, -2, 0)
    for (let i = 0; i < 8 * 6 * 7; i++) {
      const dx = Math.abs((i % 8) + 0.5 - (x + 4))
      const dy = Math.abs((Math.floor(i / 8) % 6) + 0.5 - (y + 6) / 2)
      const dz = Math.abs(Math.floor(i / 48) + 0.5 - (z + 1) * 2)
      const weight = basis(dx) * basis(dy) * basis(dz)
      for (const [k, value] of [4, 8, -4, 2].entries()) {
        const at = i * 4 + k
        values[at] = (values[at] ?? 0) + value * weight
      }
    }
  }
  return {
    point,
    mass,
    speed,
    reference: Space.list(Array.from(values), { size: 4 }),
    rate: 8,
    length: "1 second",
  } as const
}

it.effect("shares a single cell index across deposits", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(draw(Flow.simulate(fixture())))
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(3))
    const calls = layout.flatMap((item) => item.computes ?? [])[0]?.simulation?.graph?.calls
    expect(calls?.filter((c) => c.program === "Index transfer particles")).toHaveLength(1)
    expect(calls?.filter((c) => c.program === "Space.transfer.toGrid").map((c) => c.count)).toEqual([336, 336])
    expect(calls?.at(-1)?.count).toBe(6)
    expect(calls?.at(-1)?.transfer).toEqual({ ...box, direction: "toParticles", cellSize: [1, 2, 0.5] })
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "matches every cell of a CPU scatter and preserves constant velocity on an anisotropic grid",
  () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(draw(Flow.simulate(fixture())))
      const { look } = yield* skiaOver(prepared.assets)
      for (const index of [18, 3, 8, 18]) {
        const image = yield* prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
        expect(image.inkColumns().length).toBeGreaterThan(0)
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports the first particle leaving the supported domain and allows earlier seeks", () =>
  Effect.gen(function* () {
    const values = fixture()
    values.point[8] = 2.1
    const prepared = yield* Film.prepare(draw(Flow.simulate(values)))
    const { look } = yield* skiaOver(prepared.assets)
    const frame = (index: number) => prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
    const exit = yield* Effect.exit(frame(12))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
      "at step 1, particle 2, Space.transfer.toGrid needs one cell of margin on z",
    )
    yield* frame(0)
  }).pipe(Effect.provide(services)),
)

const unit = { size: 1, value: Space.wgsl`1.0` } as const
const shape = { state: { position: { size: 3, bounds: zero } }, init: Space.wgsl`` } as const

it("rejects invalid layouts, mixed grids of equal size and offsets from different pairs", () => {
  for (const invalid of [
    { ...box, cells: [2, 3, 4] as const },
    { ...box, high: box.low },
    { ...box, cells: [512, 512, 512] as const },
  ]) {
    expect(() =>
      Space.simulation("Invalid", {
        ...shape,
        update: ({ state }) => {
          Space.transfer(state.position, invalid)
          return state
        },
      }),
    ).toThrow(/three cells|increasing bounds/)
  }
  expect(() =>
    Space.simulation("WrongGrid", {
      ...shape,
      update: ({ state }) => {
        const a = Space.transfer(state.position, box)
        const b = Space.transfer(state.position, { ...box, cells: [6, 8, 7] })
        b.toParticles(a.toGrid({ mass: unit }))
        return state
      },
    }),
  ).toThrow(/same cells and bounds/)
  expect(() =>
    Space.simulation("WrongPair", {
      ...shape,
      update: ({ state }) => {
        const a = Space.transfer(state.position, box)
        const b = Space.transfer(state.position, box)
        b.toGrid({ delta: { size: 3, value: Space.wgsl`${a.offset}` } })
        return state
      },
    }),
  ).toThrow(/offset of this transfer/)
})

it.effect.skipIf(!spaceReady)("reconstructs a linear field on 100,000 moving particles with a 64³ grid", () =>
  Effect.gen(function* () {
    const grid = { cells: [64, 64, 64], low: [0, 0, 0], high: [64, 64, 64], kernel: "quadratic" } as const
    const Centers = Space.compute("Centers", {
      attributes: { mass: { size: 1 } },
      outputs: { center: { size: 3 } },
      wgsl: Space.wgsl`
      if (attributes.mass > 0.0) {
        let i = input.index;
        output.center = vec3f(f32(i % 64u), f32(i / 64u % 64u), f32(i / 4096u)) + vec3f(0.5);
      }`,
    })
    const Moving = Space.simulation("Moving", {
      state: { ...shape.state, point: { size: 3 } },
      init: Space.wgsl`
      let i = input.index;
      output.point = vec3f(f32(i % 50u), f32(i / 50u % 50u), f32(i / 2500u)) + vec3f(2.125, 3.5, 4.75);`,
      update: ({ state, deltaTime }) => {
        const links = Space.transfer(state.point, grid)
        const cells = Centers.with(links.toGrid({ mass: unit }))
        const { center } = links.toParticles(cells)
        return {
          point: Space.wgsl`${state.point} + vec3f(${deltaTime} * 4.0)`,
          position: Space.wgsl`select(vec3f(0.0),vec3f(1.0),abs(${center} - ${state.point}) > vec3f(0.0001))`,
        }
      },
    })
    const prepared = yield* Film.prepare(draw(Moving.simulate({ count: 100_000, rate: 4, length: "1 second" })))
    const { look } = yield* skiaOver(prepared.assets)
    const image = yield* prepared.sceneAt(Film.FrameIndex.make(18)).pipe(Effect.flatMap(look))
    expect(image.inkColumns().length).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

const typeChecks = () => {
  const source = Space.input.list("source", { size: 3 })
  const mass = Space.input.list("weights")
  const Points = Space.compute("Points", {
    outputs: { point: { size: 3 } },
    wgsl: Space.wgsl`output.point = ${source.load}(input.index);`,
  })
  const Inputs = Space.simulation("Inputs", {
    ...shape,
    update: ({ state, count }) => {
      const points = Points.with({ count })
      const a = Space.transfer(points.point, box)
      const cells = a.toGrid({ m: { size: 1, value: Space.wgsl`${mass.load}(0u)` }, momentum: state.position })
      // @ts-expect-error sample a grid column, not a particle column
      a.toParticles({ point: state.position })
      // @ts-expect-error attribute rows must all refer to the same population
      Normalize.with({ mass: cells.m, momentum: state.position })
      // @ts-expect-error grid rows cannot be deposited as particles
      a.toGrid({ momentum: cells.momentum })
      // @ts-expect-error grid and particle rows cannot be mixed inside an expression
      a.toGrid({ m: { size: 1, value: Space.wgsl`${cells.m} + 1.0` } })
      // @ts-expect-error positions are three-component particle columns
      Space.transfer(cells.momentum, box)
      return { position: a.toParticles({ point: cells.momentum }).point }
    },
  })
  const run = { count: 3, rate: 2, length: "1 second" } as const
  const points = Space.list([1, 1, 1], { size: 3 })
  const weights = Space.list([1])
  void Inputs.simulate({ ...run, source: points, weights })
  // @ts-expect-error position producer inputs must survive both directions
  void Inputs.simulate({ ...run, weights })
  // @ts-expect-error transfer expressions must keep external reads
  void Inputs.simulate({ ...run, source: points })
  Space.simulation("Leak", {
    ...shape,
    // @ts-expect-error a cell column cannot become the new particle state
    update: ({ state }) => Space.transfer(state.position, box).toGrid(state),
  })
}
void typeChecks

it.effect.skipIf(!spaceReady)("transfers between different populations with signed offsets in scene units", () =>
  Effect.gen(function* () {
    // One fixed emitter at a cell center, observers one cell above it on Y.
    // The overlap in X and Z is (1/8)^2 + (3/4)^2 + (1/8)^2 = 19/32.
    // On Y only one of the two overlapping centers has nonzero offset
    // in each direction. Its weight is (1/8)(3/4), and the cell is 2 units tall.
    const Emitter = Space.compute("Emitter", {
      outputs: { point: { size: 3 } },
      wgsl: Space.wgsl`output.point = vec3f(0.5, 1.0, 0.25);`,
    })
    const Field = Space.simulation("Field", {
      state: { ...shape.state, point: { size: 3 } },
      init: Space.wgsl`output.point = vec3f(0.5, 3.0, 0.25);`,
      update: ({ state, elements, deltaTime }) => {
        const source = Space.transfer(Emitter.with({ count: elements(1) }).point, box)
        const target = Space.transfer(state.point, box)
        const grid = source.toGrid({
          mass: unit,
          up: { size: 1, value: Space.wgsl`${source.offset}.y * ${deltaTime}` },
        })
        const { up, down } = target.toParticles({
          up: grid.up,
          down: { size: 1, value: Space.wgsl`${grid.mass} * ${target.offset}.y` },
        })
        return {
          point: state.point,
          position: Space.wgsl`
          vec3f(${up} * 8.0 - 2166.0 / 32768.0, ${down} + 2166.0 / 32768.0, 0.0)`,
        }
      },
    })
    const prepared = yield* Film.prepare(draw(Field.simulate({ count: 257, rate: 8, length: "1 second" })))
    const { look } = yield* skiaOver(prepared.assets)
    const image = yield* prepared.sceneAt(Film.FrameIndex.make(6)).pipe(Effect.flatMap(look))
    expect(image.inkColumns().length).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)
