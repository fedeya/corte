import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture, fps = 24) => {
  const Shot = Video.view({
    name: "Density",
    reads: { time: Video.Time },
    view: (v) => v.space(scene(v.reads.time.age)),
  })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
const settings = { radius: 0.75, cellSize: 0.125, particleVolume: 0.25 }
const draw = (field: Space.Grid<3, 1>) =>
  world.children(
    h.mesh(Space.isosurface(field, { level: 0.5, inside: "above" })).material({ color: "#FF0000", unlit: true }),
  )
const points = Space.list([0, 0, 0], { size: 3 })
const Drops = Space.compute("Drops", {
  params: Schema.Struct({ separation: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: ({ separation }) => ({ low: [-separation, 0, 0], high: [separation, 0, 0] }) },
    velocity: { size: 3 },
  },
  wgsl: Space.wgsl`output.position = vec3f(select(-params.separation, params.separation, input.index == 0u), 0, 0);`,
})
it("keeps bounds through a list and includes a zero layer on both sides", () => {
  const { position, velocity } = Drops.with({ separation: 1, count: 2 })
  const field = Space.density(Space.list(position, { size: 3 }), settings)
  expect(field).toMatchObject({
    cells: [31, 15, 15],
    low: [-1.875, -0.875, -0.875],
    high: [1.875, 0.875, 0.875],
    at: "corners",
    size: 1,
  })
  // @ts-expect-error A GPU column needs declared bounds.
  expect(Space.density(Space.list(velocity, { size: 3 }), settings).issue).toContain("Drops.velocity")
  // @ts-expect-error Positions need three components.
  expect(Space.density(Space.list([0]), settings).issue).toContain("xyz")
  expect(Space.density(Space.list([], { size: 3 }), settings)).toMatchObject({
    cells: [2, 2, 2],
    low: [0, 0, 0],
    high: [0.125, 0.125, 0.125],
    values: new Float32Array(8),
  })
})
it.effect("reports bad inputs and excessive grids during inspection", () =>
  Effect.gen(function* () {
    for (const [field, issue] of [
      [Space.density(points, { ...settings, radius: 0 }), "radius"],
      [Space.density(points, { ...settings, particleVolume: Number.NaN }), "particleVolume"],
      [Space.density(points, { ...settings, cellSize: -1 }), "cellSize"],
      [Space.density(Space.list([1, 2], { size: 3 }), settings), "list"],
      [Space.density(Space.list([1e9, 2, 0], { size: 3 }), settings), "precision"],
      [Space.density(points, { ...settings, cellSize: 0.001 }), "bytes"],
    ] as const) {
      const film = yield* prepare(() => draw(field))
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(failure.message).toContain("Space.density")
      expect(failure.message).toContain(issue)
    }
  }).pipe(Effect.provide(services)),
)
it.effect.skipIf(!spaceReady)("reconstructs GPU positions and replays a split after a join", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const { position } = Drops.with({ count: 2, separation: age < 0.5 ? 1 : 0.25 })
      return draw(Space.density(Space.list(position, { size: 3 }), settings))
    })
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.computes ?? [])).toMatchObject([
      { program: "Drops", count: 2 },
      {
        program: "Space.density",
        count: 31 * 15 * 15,
        params: settings,
        lists: [{ name: "positions", count: 2, from: "Drops.position" }],
      },
    ])
    const { look } = yield* skiaOver(film.assets)
    for (const frame of [0, 16, 0]) {
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(frame)))
      expect(image.at(48, 48)).toEqual(frame === 0 ? [0, 0, 0] : [255, 0, 0])
      expect(image.at(24, 48)).toEqual(frame === 0 ? [255, 0, 0] : [0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

const fieldInput = Space.input.grid("field", { dimensions: 3 })
const Compare = Space.compute("Compare", {
  attributes: { reference: { size: 1 } },
  outputs: { error: { size: 1, bounds: { low: [0], high: [0] } } },
  wgsl: Space.wgsl`
    let i = input.index;
    let dims = ${fieldInput.cells}();
    let cell = vec3u(i % dims.x, i / dims.x % dims.y, i / (dims.x * dims.y));
    output.error = abs(${fieldInput.load}(cell) - attributes.reference);`,
})

it.effect.skipIf(!spaceReady)(
  "matches a direct Poly6 sum at every corner, including overlaps, bin boundaries and the empty list",
  () =>
    Effect.gen(function* () {
      for (const raw of [[], [-1, 0, 0, -1, 0, 0, -0.99, -0.1, 0.4, 0, 0, 0, 1, 0.25, 0.5, 1.01, -0.25, 0]]) {
        const positions = new Float32Array(raw)
        const field = Space.density(Space.list(positions, { size: 3 }), settings)
        const [nx = 0, ny = 0, nz = 0] = field.cells
        const [x = 0, y = 0, z = 0] = field.low
        const { radius, cellSize, particleVolume } = settings
        const reference = Float32Array.from({ length: nx * ny * nz }, (_, index) => {
          const a = x + (index % nx) * cellSize
          const b = y + (Math.floor(index / nx) % ny) * cellSize
          const c = z + Math.floor(index / (nx * ny)) * cellSize
          let sum = 0
          for (let j = 0; j < positions.length; j += 3) {
            const distance = Math.hypot(
              a - (positions[j] ?? 0),
              b - (positions[j + 1] ?? 0),
              c - (positions[j + 2] ?? 0),
            )
            sum += Math.max(0, radius ** 2 - distance ** 2) ** 3
          }
          return (sum * particleVolume * 315) / (64 * Math.PI * radius ** 9)
        })
        const volume = reference.reduce((a, b) => a + b, 0) * cellSize ** 3
        expect(volume).toBeCloseTo((positions.length / 3) * particleVolume, 3)
        const { error } = Compare.with({ field, reference })
        const film = yield* prepare(() =>
          world.children(
            h.points.geometry({ positions: new Float32Array(reference.length * 3), opacities: error, diameter: 0.01 }),
          ),
        )
        const { look } = yield* skiaOver(film.assets)
        const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
        expect(image.at(48, 48)).toEqual([0, 0, 0])
      }
    }).pipe(Effect.provide(services)),
)

const Drift = Space.simulation("Drift", {
  state: { position: { size: 3, bounds: { low: [-1, 0, 0], high: [1, 0, 0] } }, velocity: { size: 3 } },
  init: Space.wgsl`output.position = vec3f(-1,0,0); output.velocity = vec3f(2,0,0);`,
  update: Space.wgsl`output = state; output.position += input.deltaTime * state.velocity;`,
})
it.effect.skipIf(!spaceReady)("samples the same moving particle at 24 and 60 fps, including between steps", () =>
  Effect.gen(function* () {
    for (const fps of [24, 60]) {
      const film = yield* Film.prepare(
        Film.make({
          video: { width: 96, height: 96, fps },
          defaultFont: Inter,
          timeline: () =>
            Effect.gen(function* () {
              const run = yield* Drift.simulate({ count: 1, length: "1 second", rate: 3 })
              const Shot = Video.view({
                name: "Drift",
                reads: { time: Video.Time },
                view: (v) => {
                  const state = Space.sample(run, v.reads.time)
                  // @ts-expect-error velocity has no declared bounds
                  const unbounded = Space.density(Space.list(state.velocity, { size: 3 }), settings)
                  expect(unbounded.issue).toContain("Drift.velocity")
                  const field = Space.density(Space.list(state.position, { size: 3 }), settings)
                  return v.space(draw(field))
                },
              })
              yield* Film.shot(Shot, { length: "1 second" })
            }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      for (const index of [fps / 2, 0, fps / 2]) {
        const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))
        expect(image.at(48, 48)).toEqual(index === 0 ? [0, 0, 0] : [255, 0, 0])
      }
    }
  }).pipe(Effect.provide(services)),
)
