import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture, fps = 24) => {
  const Shot = Video.view({
    name: "Contour",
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
const box = { cells: [2, 2, 2], low: [-1, -1, -1], high: [1, 1, 1], at: "corners" } as const
const ramp = Space.grid([-1, -1, -1, -1, 1, 1, 1, 1], box)
const cut = { level: 0, inside: "below" } as const
const front = Space.isosurface(ramp, cut)
const red = { color: "#FF0000", unlit: true }

export const types = (distance: Space.DistanceField, texture: NonNullable<Space.Paint["texture"]>) => {
  const wall = Space.isosurface(distance)
  const preview = (source: Space.Mesh | Space.Isosurface) => h.mesh(source).material(red)
  preview(wall)
  preview(Space.box())
  h.mesh(wall).key("wall").material(red).shadow(true).reflections("surroundings")
  // @ts-expect-error Only a signed distance field has a known zero and interior.
  Space.isosurface(ramp)
  // @ts-expect-error Both the threshold and the inside must be chosen.
  Space.isosurface(ramp, { level: 0 })
  // @ts-expect-error A velocity field needs reducing to a scalar.
  Space.isosurface(Space.grid(new Float32Array(24), { ...box, size: 3 }), cut)
  // @ts-expect-error A sheet has no volume to contour.
  Space.isosurface(Space.grid([1, 2, 3, 4], { cells: [2, 2], low: [0, 0], high: [1, 1] }), cut)
  // @ts-expect-error GPU triangles cannot be combined on the CPU.
  Space.combine([{ mesh: wall }])
  expectTypeOf(h.mesh(wall)).not.toHaveProperty("animation")
  const paint = { ...red, texture }
  // @ts-expect-error No UV parameterization, even through a variable.
  h.mesh(wall).material(paint)
  // @ts-expect-error Drawing a GPU surface cannot turn it into a boolean operand.
  h.subtract(h.box, h.mesh(wall).material(red))
}

it("reports GPU geometry as an unhittable part", () => {
  const query = Space.hittable(h.mesh(front).key("sheet"))
  expect(Result.isFailure(query) && query.failure._tag).toBe("UnhittablePartError")
  expect(Result.isFailure(query) && query.failure.message).toContain("Space.isosurface")
})

it.effect("reports invalid grids and levels at the authoring boundary", () =>
  Effect.gen(function* () {
    for (const [grid, level, issue] of [
      [Space.grid([1], box), 0, "grid"],
      [Space.grid([0, 0, 0, 0], { ...box, cells: [2, 1, 2], at: "centers" }), 0, "two samples"],
      [ramp, Infinity, "finite level"],
    ] as const) {
      const film = yield* prepare(() => world.children(h.mesh(Space.isosurface(grid, { level, inside: "above" }))))
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(failure.message).toContain("Space.isosurface")
      expect(failure.message).toContain(issue)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("places centers and corners, flips winding and allows an empty cut", () =>
  Effect.gen(function* () {
    const centers = Space.grid(ramp.values, { ...box, at: "centers" })
    for (const [surface, width] of [
      [front, 24],
      [Space.isosurface(centers, cut), 12],
      [Space.isosurface(ramp, { level: 0, inside: "above" }), 0],
      [Space.isosurface(ramp, { ...cut, level: -1 }), 0],
    ] as const) {
      const film = yield* prepare(() => world.children(h.mesh(surface).material(red)))
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      for (let x = 0; x < 96; x++) {
        expect(image.at(x, 48)).toEqual(x >= 48 - width && x < 48 + width ? [255, 0, 0] : [0, 0, 0])
      }
    }
  }).pipe(Effect.provide(services)),
)

const Drops = Space.compute("Drops", {
  params: Schema.Struct({ separation: Schema.Finite }),
  outputs: { value: { size: 1 } },
  wgsl: Space.wgsl`
    let i = input.index;
    var p = vec3f(f32(i % 33u), f32((i / 33u) % 17u), f32(i / 561u)) / 8.0 - vec3f(2,1,1);
    p.x = abs(p.x) - params.separation;
    output.value = 1.0 - length(p);`,
})

it.effect.skipIf(!spaceReady)("joins two computed drops and separates them again when seeking backwards", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const { value } = Drops.with({ count: 33 * 17 * 17, separation: age < 0.5 ? 1 : 0.25 })
      const grid = Space.grid(value, { ...box, cells: [33, 17, 17], low: [-2, -1, -1], high: [2, 1, 1] })
      const drops = Space.isosurface(grid, { level: 0.4, inside: "above" })
      return world.children(h.mesh(drops).material(red))
    })
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([
      {
        kind: "isosurface",
        cells: [33, 17, 17],
        samples: "corners",
        source: "Drops.value",
        inside: "above",
        level: 0.4,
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

it.effect.skipIf(!spaceReady)(
  "uses the signed distance shortcut and shares depth, normal and mask in a second view",
  () =>
    Effect.gen(function* () {
      const wall = yield* Space.distanceField(h.box, { cellSize: 0.125 })
      const product = Space.layer("Product")
      const shot = Space.pass("Shot")
      const depth = Space.input.pass("depth", "depth")
      const normal = Space.input.pass("normal", "normal")
      const mask = Space.input.pass("mask", "mask")
      // Camera space has positive depth along forward. The front face points back at the eye.
      const read = Space.shader("Read", {
        surface: Space.wgsl`let uv = input.screenUV;
        let d = ${depth.sample}(uv).r;
        surface.color = vec3f(${mask.sample}(uv).r, select(0.0,1.0,abs(d-4.5)<0.01), -${normal.sample}(uv).z);`,
      })
      const film = yield* prepare(() =>
        world.children(
          h.mesh(Space.isosurface(wall)).material({ layer: product }).shadow(true),
          h.plane
            .geometry({ width: 4, height: 4 })
            .position([0, 0, 1])
            .material({ unlit: true })
            .material(read.with({ depth: shot.depth, normal: shot.normal, mask: shot.mask(product) })),
        ),
      )
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      expect(image.at(48, 48)).toEqual([255, 255, 255])
      expect(image.at(12, 48)[0]).toBe(0)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("casts a point light shadow from the extracted mesh", () =>
  Effect.gen(function* () {
    const cube = Space.isosurface(yield* Space.distanceField(h.box, { cellSize: 0.125 }))
    const film = yield* prepare((age) =>
      h.world
        .camera({ position: [2.5, 0, 4], target: [0, 0, 0.5], projection: { kind: "perspective", fov: 20 } })
        .environment({ light: false })
        .children(
          h.pointLight.position([0, 0, 4]).style({ color: "white", intensity: 3, range: 8, shadow: true }),
          h.box.material({ color: "white" }),
          h
            .mesh(cube)
            .position([0, 0, 2])
            .scale(0.7)
            .shadow(age < 0.5),
        ),
    )
    const { look } = yield* skiaOver(film.assets)
    const dark = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const lit = yield* look(yield* film.sceneAt(Film.FrameIndex.make(12)))
    expect(dark.at(48, 48)[0]).toBeLessThan(10)
    expect(lit.at(48, 48)[0]).toBeGreaterThan(100)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects two different cuts of a field without confusing the mesh slots", () =>
  Effect.gen(function* () {
    const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
    const reflected = Space.pass("Reflection", { mirror: { placements: [floor] } })
    const feed = Space.input.pass("feed", "color")
    const copy = Space.shader("Reflect", { surface: Space.wgsl`surface.color=${feed.sample}(input.screenUV).rgb;` })
    const wall = yield* Space.distanceField(h.box, { cellSize: 0.125 })
    const small = Space.isosurface(wall, { level: -0.25, inside: "below" })
    const large = Space.isosurface(wall)
    const film = yield* prepare(() =>
      h.world.camera({ ...camera, position: [0, 4, 4] }).children(
        h.mesh(small).position([-0.75, 1, 0]).material(red),
        h.mesh(large).position([0.75, 1, 0]).material({ unlit: true, color: "blue" }),
        h.plane
          .geometry({ width: 10, height: 10 })
          .placement(floor)
          .material({ unlit: true })
          .material(copy.with({ feed: reflected.color })),
      ),
    )
    const image = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    for (const y of [31, 65]) {
      expect(image.at(30, y)).toEqual([255, 0, 0])
      expect(image.at(39, y)).toEqual([0, 0, 0])
      expect(image.at(75, y)).toEqual([0, 0, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("updates indirect draw counts for copies at a chosen level of detail", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(
        h.instances
          .placements({ position: new Float32Array([-1, 0, 0, 1, 0, 0]) })
          .children(
            h.detail.levels([
              { pictureHeight: 5, children: h.mesh(front).scale(0.5).material(red) },
              { children: h.box.material({ color: "blue", unlit: true }) },
            ]),
          ),
      ),
    )
    const image = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(24, 48)).toEqual([255, 0, 0])
    expect(image.at(48, 48)).toEqual([0, 0, 0])
    expect(image.at(72, 48)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)
