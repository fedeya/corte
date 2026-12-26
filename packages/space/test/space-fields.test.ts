import { expect, expectTypeOf, it } from "@effect/vitest"
import { Array as Arr, Effect, flow, pipe, Schema } from "effect"
import { Film, Movie, Space } from "corte-video"
import { services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { checkSamples, draw, prepare } from "./field-check.ts"

const F = Space.field
const origin = [0, 0, 0] as const
const ball = F.ball({ position: origin, radius: 1 })
const band = F.plane({ position: origin, normal: [0, 3, 0], radius: 0.5, strength: -0.75 })
const box = { cellSize: 0.125, low: [-2, -1, -1], high: [2, 1, 1] } as const

it("composes once, snapshots inputs and samples the rotated support at either resolution", () => {
  const position: [number, number, number] = [1, 0, 0]
  const lobes = [{ position, radii: [1, 0.5, 0.25], rotation: [0, 0, 90] }] as const
  const group = pipe(lobes, Arr.map(F.ellipsoid), F.sumAll)
  expectTypeOf(group).toEqualTypeOf<Space.FiniteField>()
  position[0] = 10
  expect(F.toGrid(group, { cellSize: 0.25 })).toMatchObject({
    low: [0.25, -1.25, -0.5],
    high: [1.75, 1.25, 0.5],
    cells: [7, 11, 5],
  })
  const surface = pipe(
    group,
    F.sum(ball),
    F.toGrid({ cellSize: 0.125 }),
    Space.isosurface({ level: 0.3, inside: "above" }),
  )
  expect(surface).toMatchObject({ field: { cells: [23, 19, 19] }, level: 0.3, inside: "above" })
  const parts = new Set([ball])
  const sum = F.sumAll(parts)
  parts.clear()
  expect(F.toGrid(sum, { cellSize: 0.25 }).cells).toEqual([11, 11, 11])
  expect(F.toGrid(F.sumAll(parts), { cellSize: 0.25 }).values).toEqual(new Float32Array(8))
})

it("infers the input of a reusable sum from the sampling bounds in flow", () => {
  const skin = flow(F.toGrid({ cellSize: 0.25 }), Space.isosurface({ level: 0.3, inside: "above" }))
  const liquid = flow(F.sum(ball), skin)
  expectTypeOf(liquid).toEqualTypeOf<(field: Space.FiniteField) => Space.Isosurface>()
  expect(liquid(ball)).toMatchObject({ field: { cells: [11, 11, 11] }, level: 0.3 })
  // @ts-expect-error Automatic bounds rule out a plane as the incoming field.
  expect(liquid(band).field.issue).toContain("plane")
  // @ts-expect-error A plane in the fixed operand also needs a box.
  flow(F.sum(band), skin)

  const add = F.sum(ball)
  expectTypeOf(add(ball)).toEqualTypeOf<Space.FiniteField>()
  expectTypeOf(add(band)).toEqualTypeOf<Space.Field>()
  expect(pipe(band, add, F.toGrid(box)).issue).toBeUndefined()
  const bounded = flow(F.sum(ball), F.toGrid(box))
  expectTypeOf(bounded).toEqualTypeOf<(field: Space.Field) => Space.SampledGrid>()
  expect(bounded(band).issue).toBeUndefined()
})

it("requires a complete box for planes even in nested sums and restricts grids to scalar 3D", () => {
  const mixed = pipe(ball, F.sum(F.sumAll([ball, band])))
  expectTypeOf(mixed).toEqualTypeOf<Space.Field>()
  // @ts-expect-error A plane has infinite extent.
  expect(F.toGrid(mixed, { cellSize: 0.1 }).issue).toContain("plane")
  // @ts-expect-error A plane requires a domain in a pipe, too.
  expect(pipe(mixed, F.toGrid({ cellSize: 0.1 })).issue).toContain("low and high")
  // @ts-expect-error Both corners are required.
  expect(F.toGrid(ball, { cellSize: 0.1, low: origin }).issue).toContain("low and high")
  // @ts-expect-error A 2D texture is not a volume.
  expect(F.toGrid(Space.grid([1], { cells: [1, 1], low: [0, 0], high: [1, 1] }), box).issue).toContain("3D")
  const vectors = Space.grid([1, 2], { cells: [1, 1, 1], size: 2, low: origin, high: [1, 1, 1] })
  // @ts-expect-error A vector grid needs conversion to scalar values first.
  expect(F.toGrid(F.sum(ball, vectors), box).issue).toContain("scalar")
})

it.effect("explains invalid fields before rendering", () =>
  Effect.gen(function* () {
    for (const [field, issue] of [
      [F.toGrid(F.sum(ball, F.ball({ position: origin, radius: 0 })), box), "source[1]"],
      [F.toGrid(F.plane({ position: origin, radius: 1, normal: origin }), box), "normal"],
      [F.toGrid(F.ellipsoid({ position: origin, radii: [1, 2, 3], rotation: [0, 0, Number.NaN] }), box), "rotation"],
      [F.toGrid(F.ball({ position: origin, radius: 1, strength: Infinity }), box), "strength"],
      [F.toGrid(ball, { ...box, cellSize: 0.3 }), "whole number"],
      [F.toGrid(ball, { cellSize: 0.001 }), "bytes"],
      [F.toGrid(ball, { cellSize: 0 }), "cellSize"],
    ] as const) {
      const film = yield* prepare(() => draw(field))
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(failure.message).toContain("Space.field.toGrid")
      expect(failure.message).toContain(issue)
    }
  }).pipe(Effect.provide(services)),
)

const verify = (field: Space.SampledGrid, value: (x: number, y: number, z: number) => number) => {
  const [nx, ny, nz] = field.cells
  const [x, y, z] = field.low
  const h = field.cellSize
  return checkSamples(
    field,
    Float32Array.from({ length: nx * ny * nz }, (_, i) =>
      value(x + (i % nx) * h, y + (Math.floor(i / nx) % ny) * h, z + Math.floor(i / (nx * ny)) * h),
    ),
  )
}
const profile = (d2: number) => Math.max(0, 1 - d2) ** 4

it.effect.skipIf(!spaceReady)("matches a signed sum at every corner across tiles, including an empty crop", () =>
  Effect.gen(function* () {
    const lobe = F.ellipsoid({ position: [0.5, 0, 0], radii: [0.75, 0.25, 0.5], rotation: [90, 90, 90], strength: 2 })
    const field = F.toGrid(F.sumAll([F.sum(ball, lobe), band]), box)
    yield* verify(
      field,
      (x, y, z) =>
        profile(x * x + y * y + z * z) +
        2 * profile((z / 0.75) ** 2 + (y / 0.25) ** 2 + ((x - 0.5) / 0.5) ** 2) -
        0.75 * profile((y / 0.5) ** 2),
    )
    yield* verify(F.toGrid(F.sumAll([]), box), () => 0)
    yield* verify(F.toGrid(F.ball({ position: [5, 0, 0], radius: 1 }), box), () => 0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "interpolates grids inside their boxes, extends by zero and preserves addition order",
  () =>
    Effect.gen(function* () {
      const ramp = Space.grid([0, 1, 0, 1, 0, 1, 0, 1], {
        cells: [2, 2, 2],
        low: origin,
        high: [1, 1, 1],
        at: "corners",
      })
      const constant = (x: number) => Space.grid([x], { cells: [1, 1, 1], low: [-1, -1, -1], high: [1, 1, 1] })
      const mixed = F.sumAll([constant(1e8), ball, constant(-1e8), ramp, constant(-2)])
      yield* verify(
        F.toGrid(mixed, box),
        (x, y, z) => (x >= 0 && x <= 1 && y >= 0 && z >= 0 ? x : 0) - (Math.abs(x) <= 1 ? 2 : 0),
      )
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("distinguishes centers from corners in the same box", () =>
  Effect.gen(function* () {
    const layout = { cells: [5, 5, 5], low: origin, high: [1, 1, 1] } as const
    const values = Float32Array.from({ length: 125 }, (_, i) => i % 5)
    const a = Space.grid(values, { ...layout, at: "corners" })
    const b = Space.grid(values, { ...layout, at: "centers" })
    const result = F.toGrid(F.sum(a, b), { ...layout, cellSize: 0.25 })
    yield* verify(result, (x) => 4 * x + Math.min(4, Math.max(0, 5 * x - 0.5)))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("uses the original GPU density grid as both an input and a sampling box", () =>
  Effect.gen(function* () {
    const fluid = Space.density(Space.list([0, 0, 0], { size: 3 }), { radius: 1, cellSize: 0.125, particleVolume: 0.5 })
    const field = pipe(fluid, F.sum(band), F.toGrid(fluid))
    expect(field).toMatchObject({ cells: fluid.cells, low: fluid.low, high: fluid.high, cellSize: fluid.cellSize })
    yield* verify(
      field,
      (x, y, z) =>
        (315 / (128 * Math.PI)) * Math.max(0, 1 - x * x - y * y - z * z) ** 3 - 0.75 * profile((y / 0.5) ** 2),
    )
    const film = yield* prepare((age) => draw(age < 0.5 ? field : F.toGrid(ball, fluid)))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.computes ?? [])).toMatchObject([
      { program: "Space.density" },
      {
        program: "Space.field.toGrid",
        params: { planes: 1, negative: 1, gridCount: 1, cellSize: fluid.cellSize, cells: fluid.cells },
      },
    ])
    const { look } = yield* skiaOver(film.assets)
    for (const frame of [0, 16, 0]) {
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(frame)))
      expect(image.at(48, 48)).toEqual(frame === 0 ? [0, 0, 0] : [255, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("cancels a sampled field far from the origin on its own and on a wider lattice", () =>
  Effect.gen(function* () {
    const shape = { position: [10_000, 0, 0], radius: 0.5 } as const
    const input = F.toGrid(F.ball(shape), { cellSize: 0.04 })
    const pair = F.sum(input, F.ball({ ...shape, strength: -1 }))
    yield* verify(F.toGrid(pair, input), () => 0)
    yield* verify(F.toGrid(pair, { cellSize: 0.04 }), () => 0)
  }).pipe(Effect.provide(services)),
)

it("preserves explicit component counts in stored grid options", () => {
  const layout = { cells: [2, 2, 2], low: origin, high: [1, 1, 1], size: 3 } as const
  const shape = { dimensions: 3, size: 3 } as const
  const wind = Space.grid(new Float32Array(24), layout)
  const input = Space.input.grid("wind", shape)
  const frames = Space.input.grids("frames", shape)
  expectTypeOf(wind.size).toEqualTypeOf<3>()
  expectTypeOf(input.size).toEqualTypeOf<3>()
  expectTypeOf(frames.size).toEqualTypeOf<3>()
  // @ts-expect-error A stored vector layout cannot supply a scalar field.
  expect(F.toGrid(wind, box).issue).toContain("scalar")
  const program = Space.compute("Wind", {
    outputs: { speed: { size: 1 } },
    wgsl: Space.wgsl`output.speed = length(${input.load}(vec3u(0)) + ${frames.load}(0u, vec3u(0)));`,
  })
  const one = Schema.Struct({ size: Schema.optionalKey(Schema.Literal(1)) }).make({ size: 1 })
  const scalar = Space.grid(new Float32Array(8), { cells: layout.cells, low: origin, high: layout.high, ...one })
  const scalarShape = { dimensions: 3, ...one } as const
  expectTypeOf(scalar.size).toEqualTypeOf<1>()
  expectTypeOf(Space.input.grid("heat", scalarShape).size).toEqualTypeOf<1>()
  expectTypeOf(Space.input.grids("temperatures", scalarShape).size).toEqualTypeOf<1>()
  program.with({ count: 1, wind, frames: Space.grids([wind]) })
  // @ts-expect-error The vector input requires three components.
  program.with({ count: 1, wind: scalar, frames: Space.grids([wind]) })
  // @ts-expect-error Each grid in the collection must have three components.
  program.with({ count: 1, wind, frames: Space.grids([scalar]) })
})

it.effect.skipIf(!spaceReady)("reads shifted decimal grids on their inclusive boundary", () =>
  Effect.gen(function* () {
    const bounds = { low: [-0.1, -0.1, -0.1], high: [0.1, 0.1, 0.1] } as const
    const corners = Space.grid(
      Float32Array.from({ length: 27 }, (_, i) => i + 1),
      { ...bounds, cells: [3, 3, 3], at: "corners" },
    )
    const centers = Space.grid([100], { ...bounds, cells: [1, 1, 1] })
    // Moving one face in by one f32 step excludes the first plane.
    const inset = Space.grid([1000], { ...bounds, low: [-0.099999994, -0.1, -0.1], cells: [1, 1, 1] })
    const field = F.toGrid(F.sumAll([corners, centers, inset]), { cellSize: 0.1, low: [-1, -1, -1], high: [1, 1, 1] })
    const reference = new Float32Array(21 ** 3)
    for (let z = 0; z < 3; z++) {
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
          reference[x + 9 + 21 * (y + 9 + 21 * (z + 9))] = 1 + x + 3 * y + 9 * z + 100 + (x === 0 ? 0 : 1000)
        }
      }
    }
    yield* checkSamples(field, reference)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("includes zero in a shifted crop with asymmetric decimal endpoints", () =>
  Effect.gen(function* () {
    const grid = Space.grid(new Float32Array(8).fill(1), {
      cells: [2, 2, 2],
      low: origin,
      high: [0.1, 0.1, 0.1],
      at: "corners",
    })
    const field = F.toGrid(grid, { cellSize: 0.1, low: [-1.8, 0, 0], high: [0.6, 0.1, 0.1] })
    yield* checkSamples(
      field,
      Float32Array.from({ length: 100 }, (_, i) => (i % 25 === 18 || i % 25 === 19 ? 1 : 0)),
    )
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("includes decimal grid boundaries with automatic bounds", () =>
  Effect.gen(function* () {
    const grid = Space.grid([1], { cells: [1, 1, 1], low: origin, high: [0.9, 0.9, 0.9] })
    const field = F.toGrid(grid, { cellSize: 0.1 })
    expect(field.cells).toEqual([12, 12, 12])
    yield* verify(field, (x, y, z) => ([x, y, z].every((v) => v > -0.05 && v < 0.95) ? 1 : 0))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("evaluates thin planes at the same zero as grids", () =>
  Effect.gen(function* () {
    const plane = F.plane({ position: origin, normal: [1, 0, 0], radius: 1e-8 })
    const field = F.toGrid(plane, { cellSize: 0.1, low: [-1.8, 0, 0], high: [0.6, 0.1, 0.1] })
    yield* checkSamples(
      field,
      Float32Array.from({ length: 100 }, (_, i) => (i % 25 === 18 ? 1 : 0)),
    )
  }).pipe(Effect.provide(services)),
)

it("rejects fractional intervals in long sampling boxes", () => {
  expect(F.toGrid(ball, { low: origin, high: [1_000_000.2, 1, 1], cellSize: 1 }).issue).toContain("whole number")
})

it.effect.skipIf(!spaceReady)("binds an ordered index only when a block can skip a source", () =>
  Effect.gen(function* () {
    const constant = (x: number) => Space.grid([x], { cells: [1, 1, 1], low: box.low, high: box.high })
    const broad = F.sumAll([constant(1e8), constant(1), constant(-1e8), constant(2)])
    for (const indexed of [false, true]) {
      const field = F.toGrid(indexed ? F.sum(broad, ball) : broad, box)
      const film = yield* prepare(() => draw(field))
      const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const lists = layout.flatMap((item) => item.computes ?? []).flatMap((run) => run.lists ?? [])
      for (const name of ["indices", "offsets"]) {
        expect(lists.some((list) => list.name === name)).toBe(indexed)
      }
      yield* verify(field, (x, y, z) => 2 + (indexed ? profile(x * x + y * y + z * z) : 0))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps oblique planes independent of radius and tangential translation", () =>
  Effect.gen(function* () {
    const thin = F.plane({ position: origin, normal: [1, 5, 0], radius: 1e-8 })
    yield* verify(F.toGrid(thin, { cellSize: 1, low: [0, -1, 0], high: [5, 0, 1] }), (x, y) =>
      x + 5 * y === 0 ? 1 : 0,
    )
    for (const shift of [0, 1]) {
      const far = F.plane({ position: [1e9 + shift, -1e9, 0], normal: [1, 1, 0], radius: 1 })
      yield* verify(F.toGrid(far, { cellSize: 1, low: origin, high: [1, 1, 1] }), (x, y) =>
        profile((x + y - shift) ** 2 / 2),
      )
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("skips empty spans without renumbering later sources", () =>
  Effect.gen(function* () {
    const away = F.ball({ position: [100, 0, 0], radius: 10 })
    yield* verify(F.toGrid(F.sum(away, ball), box), (x, y, z) => profile(x * x + y * y + z * z))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a decimal plane fixed when the defining point slides outside the crop", () =>
  Effect.gen(function* () {
    const plane = F.plane({ position: [0.9, 10, 0], normal: [1, 0, 0], radius: 1e-8 })
    const field = F.toGrid(plane, { cellSize: 0.1, low: origin, high: [1, 1, 1] })
    yield* verify(field, (x) => (Math.fround(x) === Math.fround(0.9) ? 1 : 0))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("retains the plane intercept when large tangential terms cancel", () =>
  Effect.gen(function* () {
    const plane = F.plane({ position: [1e18, 1, -1e18], normal: [1, 1, 1], radius: 0.1 })
    const field = F.toGrid(plane, { cellSize: 1, low: origin, high: [1, 1, 1] })
    yield* verify(field, (x, y, z) => (x + y + z === 1 ? 1 : 0))
  }).pipe(Effect.provide(services)),
)
