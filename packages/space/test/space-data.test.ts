import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const film = (scene: Effect.Effect<(age: number) => Space.Picture>) =>
  Film.make({
    video: { width: 96, height: 96, fps: 24 },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        const draw = yield* scene
        const Shot = Video.view({
          name: "Data",
          reads: { time: Video.Time },
          view: (v) => v.space(draw(v.reads.time.age)),
        })
        yield* Film.shot(Shot, { length: "1 second" })
      }),
  })
const look = (made: ReturnType<typeof film>, index = 0) =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(made)
    const { look } = yield* skiaOver(prepared.assets)
    return yield* prepared.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
  })
const failure = (made: ReturnType<typeof film>, index = 0) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(look(made, index))
    return Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "drawn"
  })

// Two cells across the plane, 0 on the left and 1 on the right: a read between them blends them.
const heatInput = Space.input.grid("heat", { dimensions: 2 })
const paletteInput = Space.input.list("palette", { size: 3 })
const Field = Space.shader("Field", {
  surface: Space.wgsl`let entries = f32(${paletteInput.count}()) / 3.0;
    surface.color = vec3f(${heatInput.sample}(input.worldPosition.xy), ${paletteInput.load}(1u).y, entries * f32(${heatInput.cells}().x) / 2.0);`,
})
const heat = Space.grid([0, 1], { cells: [2, 1], low: [-2, -2], high: [2, 2] })
const palette = Space.list([0, 0, 0, 0, 1, 0, 0, 0, 0], { size: 3 })

it.effect.skipIf(!spaceReady)("reads a grid between its cells and a list by index in a material", () =>
  Effect.gen(function* () {
    const made = film(
      Effect.succeed(() =>
        world.children(
          h.plane.geometry({ width: 4, height: 4 }).material({ unlit: true }).material(Field.with({ heat, palette })),
        ),
      ),
    )
    const { at } = yield* look(made)
    // Each number holds at its cell's middle, x = -1 and x = 1, and past it toward the edge:
    // pixel 23's middle is just left of x = -1, so it reads 0. Halfway between the middles is half.
    expect(at(23, 48)).toEqual([0, 255, 255])
    expect(at(72, 48)).toEqual([255, 255, 255])
    expect(at(48, 48)[0]).toBeGreaterThan(170)
    expect(at(48, 48)[0]).toBeLessThan(200)
    const prepared = yield* Film.prepare(made)
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.shaders ?? [])).toMatchObject([
      {
        name: "Field",
        data: {
          heat: { kind: "grid", cells: [2, 1], low: [-2, -2], high: [2, 2], edge: "clamp" },
          palette: { kind: "list", count: 3 },
        },
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose material reads past a list's end, naming the list", () =>
  Effect.gen(function* () {
    const Past = Space.shader("Past", {
      surface: Space.wgsl`surface.color = ${paletteInput.load}(${paletteInput.count}());`,
    })
    const said = yield* failure(
      film(Effect.succeed(() => world.children(h.plane.material({ unlit: true }).material(Past.with({ palette }))))),
    )
    expect(said).toMatch(/Past: \d+ reads of palette went past its end/)
  }).pipe(Effect.provide(services)),
)

// A row of three cells over 0 to 3, read past its edges as its input says.
const edges = (edge: Space.Edge) => {
  const row = Space.input.grid("row", { dimensions: 1, edge })
  return Space.shader(`Edges${edge}`, {
    surface: Space.wgsl`surface.color = vec3f(${row.sample}(input.worldPosition.x + 4.0));`,
  })
}

it.effect.skipIf(!spaceReady)("holds, repeats or zeroes a grid past its edges", () =>
  Effect.gen(function* () {
    const shade = (edge: Space.Edge) =>
      Effect.map(
        look(
          film(
            Effect.succeed(() =>
              world.children(
                h.plane
                  .geometry({ width: 4, height: 4 })
                  .material({ unlit: true })
                  .material(edges(edge).with({ row: Space.grid([1, 0, 0.5], { cells: [3], low: [0], high: [3] }) })),
              ),
            ),
          ),
        ),
        ({ at }) => at(84, 48)[0],
      )
    // At x = 1.5 the plane reads the row at 5.5: the middle of a cell two past the last.
    expect(yield* shade("clamp")).toBeGreaterThan(170)
    expect(yield* shade("zero")).toBe(0)
    // Repeated, 5.5 is 2.5 into the row: the last cell's middle, a half.
    expect(yield* shade("repeat")).toBeGreaterThan(170)
  }).pipe(Effect.provide(services)),
)

// Two numbers across the plane, 0 and 1: at the cells' centers or on the box's corners.
const rampInput = Space.input.grid("ramp", { dimensions: 1 })
const Ramp = Space.shader("Ramp", {
  surface: Space.wgsl`surface.color = vec3f(${rampInput.sample}(input.worldPosition.x));`,
})

it.effect.skipIf(!spaceReady)("puts a grid's numbers at its cells' centers or on its lattice's corners", () =>
  Effect.gen(function* () {
    const shade = (at: Space.At) =>
      look(
        film(
          Effect.succeed(() =>
            world.children(
              h.plane
                .geometry({ width: 4, height: 4 })
                .material({ unlit: true })
                .material(Ramp.with({ ramp: Space.grid([0, 1], { cells: [2], low: [-2], high: [2], at }) })),
            ),
          ),
        ),
      )
    // Centered, the numbers sit at x = -1 and 1 and hold past them.
    const centers = yield* shade("centers")
    expect(centers.at(23, 48)[0]).toBe(0)
    expect(centers.at(72, 48)[0]).toBe(255)
    // On corners they sit at -2 and 2: x = -1 is a quarter of the way, x = 1 three quarters.
    const corners = yield* shade("corners")
    expect(corners.at(23, 48)[0]).toBeGreaterThan(110)
    expect(corners.at(23, 48)[0]).toBeLessThan(160)
    expect(corners.at(72, 48)[0]).toBeGreaterThan(200)
    expect(corners.at(72, 48)[0]).toBeLessThan(240)
    // Corners need two numbers an axis, one at each end.
    expect(Space.grid([1], { cells: [1], low: [0], high: [1], at: "corners" }).issue).toContain(
      "numbers on corners need two or more on each axis",
    )
  }).pipe(Effect.provide(services)),
)

// A run writes where the points go, and another reads them as a list after it ran.
const Spread = Space.compute("Spread", {
  outputs: { x: { size: 1 } },
  wgsl: Space.wgsl`output.x = f32(input.index) * 2.0 - 1.0;`,
})
const xsInput = Space.input.list("xs", { size: 1 })
const Place = Space.compute("Place", {
  outputs: { position: { size: 3, bounds: { low: [-1, 0, 0], high: [1, 0, 0] } } },
  wgsl: Space.wgsl`output.position = vec3f(${xsInput.load}(input.index), 0.0, 0.0);`,
})

it.effect.skipIf(!spaceReady)("reads another run's output as a list after that run wrote it", () =>
  Effect.gen(function* () {
    const { at } = yield* look(
      film(
        Effect.succeed(() => {
          const xs = Space.list(Spread.with({ count: 2 }).x)
          const placed = Place.with({ xs, count: 2 })
          return world.children(
            h.points.geometry({ positions: placed.position, diameter: 0.6 }).material({ unlit: true }),
          )
        }),
      ),
    )
    expect(at(24, 48)[0]).toBeGreaterThan(200)
    expect(at(72, 48)[0]).toBeGreaterThan(200)
    expect(at(48, 48)[0]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose run reads past a list's end, naming the list", () =>
  Effect.gen(function* () {
    const said = yield* failure(
      film(
        Effect.succeed(() => {
          const placed = Place.with({ xs: Space.list([-1, 1]), count: 3 })
          return world.children(h.points.geometry({ positions: placed.position, diameter: 0.6 }))
        }),
      ),
    )
    expect(said).toContain("Place: 1 reads of xs went past its end")
  }).pipe(Effect.provide(services)),
)

// Drops start where a list says and fall at the speed a grid gives their height.
const startsInput = Space.input.list("starts")
const speedInput = Space.input.grid("speed", { dimensions: 1 })
const state = { position: { size: 3, bounds: { low: [-2, -2, 0], high: [2, 2, 0] } } } as const
const init = Space.wgsl`output.position = vec3f(${startsInput.load}(input.index), 1.5, 0.0);`
const Drops = Space.simulation("Drops", {
  state,
  init,
  update: Space.wgsl`output.position = state.position - vec3f(0.0, ${speedInput.sample}(state.position.y) * input.deltaTime, 0.0);
    output.position = clamp(output.position, vec3f(-2.0, -2.0, 0.0), vec3f(2.0, 2.0, 0.0));`,
})
const run = { count: 2, rate: 24, length: "1 second" } as const
const starts = Space.list([-1, 1])
const falling = Drops.simulate({ starts, speed: Space.grid([1, 1], { cells: [2], low: [-2], high: [2] }), ...run })
const drops = (simulation: typeof falling) =>
  film(
    Effect.gen(function* () {
      const ran = yield* simulation
      return (age: number) =>
        world.children(
          h.points
            .geometry({
              positions: Space.sample(ran, Video.makeNow({ age, fps: 24, length: "1 second" })).position,
              diameter: 0.6,
            })
            .material({ unlit: true }),
        )
    }),
  )

it.effect.skipIf(!spaceReady)("steps a simulation that reads a list and a grid it holds for its whole run", () =>
  Effect.gen(function* () {
    // 23 steps in, at one unit a second, each drop fell from 1.5 to about 0.54: 13 pixels above the middle.
    const { at } = yield* look(drops(falling), 23)
    expect(at(24, 35)[0]).toBeGreaterThan(200)
    expect(at(72, 35)[0]).toBeGreaterThan(200)
    expect(at(24, 12)[0]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails the frames from the step a simulation read past its last element", () =>
  Effect.gen(function* () {
    const Neighbour = Space.simulation("Neighbour", {
      state,
      init,
      update: Space.wgsl`output.position = stateAt(input.index + select(0u, 1u, input.step > 10u)).position;`,
    })
    const neighbour = Neighbour.simulate({ starts, ...run })
    // Before step 11 nothing reads past the end; from it, the last drop reads a third that isn't there.
    expect(yield* failure(drops(neighbour), 5)).toBe("drawn")
    expect(yield* failure(drops(neighbour), 20)).toContain("Neighbour: at step 11")
  }).pipe(Effect.provide(services)),
)

// Two boxes side by side, each one cell over its own half, zero outside it: a shader sums them.
const postsInput = Space.input.grids("posts", { dimensions: 1, edge: "zero" })
const Posts = Space.shader("Posts", {
  surface: Space.wgsl`var total = 0.0;
    for (var i = 0u; i < ${postsInput.count}(); i++) {
      total += ${postsInput.sample}(i, input.worldPosition.x);
    }
    var first = 0.0;
    if (${postsInput.count}() > 0u) { first = ${postsInput.load}(0u, 0u) + ${postsInput.load}(0u, 1u); }
    surface.color = vec3f(total, f32(${postsInput.count}()) / 2.0, first * 0.5);`,
})
const post = (value: number, low: number) => Space.grid([value], { cells: [1], low: [low], high: [low + 2] })

it.effect.skipIf(!spaceReady)("reads each of many grids over a box of its own, and counts them", () =>
  Effect.gen(function* () {
    const posts = Space.grids([post(1, -2), post(0.5, 0)])
    const made = film(
      Effect.succeed(() =>
        world.children(
          h.plane.geometry({ width: 4, height: 4 }).material({ unlit: true }).material(Posts.with({ posts })),
        ),
      ),
    )
    const { at } = yield* look(made)
    // x = -1 is the left box's middle and a cell past the right one: 1 and 0.
    // The boxes' zeros start a cell past them, so a pixel off the middle reads a little less.
    expect(at(24, 48)[0]).toBeGreaterThan(245)
    expect(at(24, 48)[1]).toBe(255)
    // Cell 0 stores 1. Cell 1 is outside the box, so edge "zero" gives 0.
    expect(at(24, 48)[2]).toBeGreaterThan(170)
    expect(at(24, 48)[2]).toBeLessThan(200)
    expect(at(72, 48)[0]).toBeGreaterThan(170)
    expect(at(72, 48)[0]).toBeLessThan(200)
    expect(at(72, 48)[1]).toBe(255)
    const prepared = yield* Film.prepare(made)
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.shaders ?? [])).toMatchObject([
      { name: "Posts", data: { posts: { kind: "grids" } } },
    ])
    // No grids at all is a count of 0.
    const none = yield* look(
      film(
        Effect.succeed(() =>
          world.children(h.plane.material({ unlit: true }).material(Posts.with({ posts: Space.grids([]) }))),
        ),
      ),
    )
    expect(none.at(48, 48)).toEqual([0, 0, 0])
    // Grids of two shapes are refused, saying which.
    const mixed = Space.grids<1 | 2, 1>([
      post(1, 0),
      Space.grid([0, 0, 0, 0], { cells: [2, 2], low: [0, 0], high: [1, 1] }),
    ])
    expect(mixed.issue).toContain("Space.grids: give grids of one shape")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose material reads a grid past the last, naming the grids", () =>
  Effect.gen(function* () {
    for (const surface of [
      Space.wgsl`surface.color = vec3f(${postsInput.sample}(${postsInput.count}(), 0.0));`,
      Space.wgsl`surface.color = vec3f(${postsInput.load}(${postsInput.count}(), 0u));`,
    ]) {
      const Past = Space.shader("PastGrid", { surface })
      const said = yield* failure(
        film(
          Effect.succeed(() =>
            world.children(h.plane.material({ unlit: true }).material(Past.with({ posts: Space.grids([post(1, 0)]) }))),
          ),
        ),
      )
      expect(said).toMatch(/PastGrid: \d+ reads of posts went past its end/)
    }
  }).pipe(Effect.provide(services)),
)

const feedInput = Space.input.pass("feed", "color")
const pictureInput = Space.input.picture("photo", { read: "color" })
const mainInput = Space.input.layer("hero")
export const checkData = (heldFor: Space.Grid<1, 1>) => {
  const field = Space.grid([0, 1], { cells: [2], low: [0], high: [1] })
  // @ts-expect-error A grid of one dimension is no grid of two.
  Field.with({ heat: field, palette })
  // @ts-expect-error A list of three floats an entry is no list of one.
  Place.with({ xs: palette, count: 2 })
  // @ts-expect-error The values a program reads are given.
  Field.with({ heat })
  const outputs = { v: { size: 1 } } as const
  // @ts-expect-error A compute run reads numbers: a picture is drawn after it runs.
  Space.compute("Look", { outputs, wgsl: Space.wgsl`output.v = ${pictureInput.sample}(vec2f(0.0)).r;` })
  // @ts-expect-error A compute program runs before any camera draws.
  Space.compute("Seen", { outputs, wgsl: Space.wgsl`output.v = ${feedInput.sample}(vec2f(0.0)).r;` })
  Space.simulation("Sees", {
    state: outputs,
    // @ts-expect-error A simulation steps before any camera draws.
    init: Space.wgsl`output.v = ${feedInput.sample}(vec2f(0.0)).r;`,
    update: Space.wgsl``,
  })
  Space.shader("Lifted", {
    vertex: {
      maxDisplacement: () => 1,
      // @ts-expect-error A vertex block can't count a read past a list's end.
      wgsl: Space.wgsl`vertex.position.y += ${startsInput.load}(0u);`,
    },
  })
  Space.shader("LiftFromGrids", {
    vertex: {
      maxDisplacement: () => 1,
      // @ts-expect-error A vertex block cannot count an invalid grid index.
      wgsl: Space.wgsl`vertex.position.y += ${postsInput.load}(0u, 0u);`,
    },
  })
  // @ts-expect-error A cutout runs in shadows too, before any camera draws.
  Space.shader("Cut", { cutout: Space.wgsl`if (${feedInput.sample}(input.screenUV).a < 0.5) { discard; }` })
  // @ts-expect-error A material can't read the main camera it's drawn in.
  Space.shader("Masked", { surface: Space.wgsl`surface.color *= ${mainInput.sample}(input.screenUV);` })
  const countList = Space.input.list("count")
  const Counted = Space.compute("Counted", { outputs, wgsl: Space.wgsl`output.v = ${countList.load}(0u);` })
  // @ts-expect-error "count" is a run's own: an input can't take it.
  Counted.with({ count: Space.list([1]) })
  // A simulation's parameter may follow the moment; an input may not.
  // @ts-expect-error An input is held for the whole run.
  return Drops.simulate({ starts: () => starts, speed: heldFor, ...run })
}
