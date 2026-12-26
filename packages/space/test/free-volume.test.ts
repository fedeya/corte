import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { prepare } from "./field-check.ts"

const h = Space.tags
const grid = (value: number, x = 0) => {
  const bounds = { low: [x - 1, -1, -1], high: [x + 1, 1, 1] } as const
  return Space.field.toGrid(Space.grid([value], { ...bounds, cells: [1, 1, 1] }), { ...bounds, cellSize: 0.5 })
}
const absorption = { color: "#808080", distance: 1 }
const smoke = h.volume(grid(1)).medium({ absorption })
const white = h.plane.geometry({ width: 20, height: 20 }).position([0, 0, -3]).material({ color: "white", unlit: true })
const black = { kind: "gradient", zenith: "black", horizon: "black", ground: "black" } as const
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const studio = h.world.camera(camera).environment({ sky: black, light: false, antialias: false })
const frame = Film.FrameIndex.make(0)
const render = Effect.fnUntraced(function* (scene: Space.Picture) {
  const film = yield* prepare(() => scene)
  const { look } = yield* skiaOver(film.assets)
  return yield* look(yield* film.sceneAt(frame))
})

it.effect("puts the free grid and its optical channels in the first shutter sample", () =>
  Effect.gen(function* () {
    const field = grid(1, 2)
    const Cloud = Space.view({
      name: "Cloud",
      view: (v) =>
        v.world.camera(camera).children(
          v
            .volume(field)
            .medium({ absorption, scattering: { distance: 3, tint: "#00FF00", forward: 0.3 } })
            .medium({ scattering: { distance: 2, tint: undefined } })
            .position([1, 2, 3])
            .scale(2)
            .rotation([0, 30, 0]),
        ),
    })
    const Shot = Video.view({ name: "Smoke", view: (v) => v.space(Cloud(v, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, frame)
    const optics = layout.flatMap((node) => node.optics ?? [])
    const density = optics[0]?.volume?.density
    if (density?.boundary === "grid") expectTypeOf(density.frame).toEqualTypeOf<"object">()
    expect(optics).toMatchObject([
      {
        ior: 1,
        volume: {
          absorption,
          scattering: { distance: 2, forward: 0.3 },
          density: {
            frame: "object",
            boundary: "grid",
            cells: [5, 5, 5],
            low: [1, -1, -1],
            high: [3, 1, 1],
            toObject: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
          },
        },
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("requires an explicit medium even for clear air", () =>
  Effect.gen(function* () {
    // @ts-expect-error A grid alone cannot enter the world.
    const film = yield* prepare(() => studio.children(h.volume(grid(1))))
    expect((yield* Effect.flip(Movie.inspect(film, frame))).message).toContain("h.volume(grid).medium(medium)")
  }).pipe(Effect.provide(services)),
)

it("accepts only sampled grids and the two medium channels", () => {
  const field = grid(1)
  const start = h.volume(field)
  // @ts-expect-error Placement alone cannot complete a cloud.
  h.group(start.scale(2))
  const medium: Space.Medium = { absorption, scattering: false }
  const cloud = start.position([0, 1, 0]).medium(medium).scale(2)
  expectTypeOf(cloud).toExtend<Space.Content<never, false>>()
  expectTypeOf(cloud).not.toExtend<Space.Content<never, true>>()
  expect(studio.children(cloud, start.medium({}), h.box.material({ volume: medium }))).toBeDefined()
  const extra = { absorption, density: field }
  // @ts-expect-error A variable cannot supply a second density.
  start.medium(extra)
  const typo = { scattering: { distance: 1, forwards: 0.2 } }
  // @ts-expect-error Nested fields stay strict for variables too.
  start.medium(typo)
  const raw = Space.grid([1], { cells: [1, 1, 1], low: [0, 0, 0], high: [1, 1, 1] })
  // @ts-expect-error Convert raw grids to the sampled lattice first.
  h.volume(raw)
  // @ts-expect-error No surface optics on a free volume.
  smoke.medium({ absorption, ior: 1.2 })
  // @ts-expect-error Density comes from the builder.
  smoke.medium({ density: grid(2) })
  // @ts-expect-error A scattering distance is required.
  smoke.medium({ scattering: { tint: "red" } })
  expect(smoke.medium({ absorption: false })).toBeDefined()
})

it.effect.skipIf(!spaceReady)("keeps a displaced grid local and measures world length through scaled copies", () =>
  Effect.gen(function* () {
    const cloud = h.volume(grid(1, 2)).medium({ absorption }).position([-1, 0, 0]).scale([1, 1, 0.5])
    const image = yield* render(studio.children(white, cloud))
    expect(image.at(24, 48)).toEqual([255, 255, 255])
    expect(image.at(72, 48)).toEqual([128, 128, 128])
    const turned = yield* render(studio.children(white, cloud.rotation([0, 0, 180]).position([1, 0, 0])))
    expect(turned.at(24, 48)).toEqual([128, 128, 128])
    expect(turned.at(72, 48)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("starts density and opaque contacts at the fitted orthographic near plane", () =>
  Effect.gen(function* () {
    const eye = { position: [0, 0, 0], target: [0, 0, -1] } as const
    const projection = { kind: "orthographic", height: 4 } as const
    const fitted = studio.camera({ ...eye, projection })
    const behind = smoke.position([0, 0, 2])
    const clipped = studio.camera({ ...eye, projection: { ...projection, near: 0 } })
    // Two units transmit 61. An opaque plane or an explicit near plane leaves one unit.
    for (const [label, scene, expected] of [
      ["crossing the eye", fitted.children(white, smoke), 61],
      ["behind the eye", fitted.children(white, behind), 61],
      ["opaque hit behind the eye", fitted.children(white.position([0, 0, 2]), behind), 128],
      ["explicit near", clipped.children(white, smoke), 128],
      ["exit at the eye", fitted.children(white, smoke.position([0, 0, 1])), 61],
    ] as const) {
      expect((yield* render(scene)).at(48, 48), label).toEqual([expected, expected, expected])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("clips perspective rays as the near plane and camera enter and leave the grid", () =>
  Effect.gen(function* () {
    for (const [z, distance] of [
      [3, 2],
      [1.25, 2],
      [1.1, 1.85],
      [1, 1.75],
      [0, 0.75],
      [-0.8, 0],
      [-1.2, 0],
    ] as const) {
      const camera: Space.Camera = {
        position: [0, 0, z],
        target: [0, 0, -4],
        projection: { kind: "perspective", fov: 55, near: 0.25 },
      }
      const image = yield* render(studio.camera(camera).children(white, smoke))
      const c = (image.at(48, 48)[0] ?? 0) / 255
      expect(Math.abs(((c + 0.055) / 1.055) ** 2.4 - ((128 / 255 + 0.055) / 1.055) ** (2.4 * distance))).toBeLessThan(
        0.006,
      )
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("stops at opaque geometry before and inside the grid with and without MSAA", () =>
  Effect.gen(function* () {
    for (const antialias of [false, true]) {
      const room = studio.environment({ sky: black, light: false, antialias })
      for (const [z, expected] of [
        [2, 255],
        [0, 128],
        [-2, 61],
      ] as const) {
        const image = yield* render(room.children(white.position([0, 0, z]), smoke))
        expect(image.at(48, 48)).toEqual([expected, expected, expected])
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "leaves an empty grid invisible and scatters light from behind without a glass face",
  () =>
    Effect.gen(function* () {
      const room = studio.environment({
        sky: black,
        light: { direction: [0, 0, -1], ambient: 0, color: "white" },
        antialias: true,
      })
      const cloud = (value: number) =>
        h
          .volume(grid(value))
          .medium({ scattering: { distance: 1 } })
          .rotation([0, 23, 17])
      const stripes = h.plane
        .geometry({ width: 2, height: 3 })
        .position([0, 0, -2])
        .material({ unlit: true, color: "#5080C0" })
      const bare = yield* render(room.children(stripes))
      const empty = yield* render(room.children(stripes, cloud(0)))
      expect(empty.pixels).toEqual(bare.pixels)
      for (const clear of [h.volume(grid(1)).medium({}), cloud(1).medium({ scattering: false })]) {
        expect((yield* render(room.children(stripes, clear))).pixels).toEqual(bare.pixels)
      }
      const lit = yield* render(room.children(cloud(1)))
      expect(lit.at(48, 48)[0]).toBeGreaterThan(70)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps lamp scatter specific to world fog", () =>
  Effect.gen(function* () {
    const cloud = h.volume(grid(1)).medium({ scattering: { distance: 1 } })
    const lamp = h.pointLight.position([0, 0, 2]).style({ color: "white", intensity: 4, range: 5 })
    const lit = yield* render(studio.children(cloud, lamp))
    const muted = yield* render(studio.children(cloud, lamp.style({ scatter: 0 })))
    expect(lit.at(48, 48)[0]).toBeGreaterThan(0)
    expect(muted.pixels).toEqual(lit.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("integrates only the visible gradient while looking from inside the cloud", () =>
  Effect.gen(function* () {
    const bounds = { low: [-1, -1, -1], high: [1, 1, 1] } as const
    const source = Space.grid([0, 0, 0, 0, 2, 2, 2, 2], { ...bounds, cells: [2, 2, 2], at: "corners" })
    const density = Space.field.toGrid(source, { ...bounds, cellSize: 0.25 })
    const cloud = h.volume(density).medium({ absorption })
    const film = yield* prepare((age) => {
      const z = [2, 0, -0.5][Math.round(age * 24)] ?? 2
      return studio
        .camera({
          position: [0, 0, 0.75],
          target: [0, 0, -1],
          projection: { kind: "perspective", fov: 50, near: 0.25 },
        })
        .children(white, white.position([0, 0, z]), cloud)
    })
    const { look } = yield* skiaOver(film.assets)
    // From z = 0.5 to z = 0, -0.5 and -1 the integral of 1 + z is 5/8, 1 and 9/8.
    for (const [index, mass] of [
      [2, 1],
      [0, 9 / 8],
      [1, 5 / 8],
      [2, 1],
    ] as const) {
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))
      const c = (image.at(48, 48)[0] ?? 0) / 255
      expect(Math.abs(((c + 0.055) / 1.055) ** 2.4 - ((128 / 255 + 0.055) / 1.055) ** (2.4 * mass))).toBeLessThan(0.006)
    }
  }).pipe(Effect.provide(services)),
)
