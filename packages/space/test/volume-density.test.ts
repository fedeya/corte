import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space } from "corte-video"
import { services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { prepare } from "./field-check.ts"

const linear = (c: number) => ((c / 255 + 0.055) / 1.055) ** 2.4
const h = Space.tags
const crop = { low: [-1, -0.75, -0.5], high: [1, 0.75, 0.5], cellSize: 0.25 } as const
const field = (f: (x: number, y: number, z: number) => number) => {
  const values = Array.from({ length: 9 * 7 * 5 }, (_, i) =>
    f(((i % 9) - 4) / 4, ((Math.floor(i / 9) % 7) - 3) / 4, (Math.floor(i / 63) - 2) / 4),
  )
  return Space.field.toGrid(Space.grid(values, { ...crop, cells: [9, 7, 5], at: "corners" }), crop)
}
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 3 } }
const sky = { kind: "gradient", zenith: "black", horizon: "black", ground: "black" } as const
const box = h.box.geometry({ width: 2, height: 2, depth: 2 })
const ink = { color: "#4080FF", distance: 1 }
const scene = (density?: Space.SampledGrid, x = 0, smoke = false, depth = 1) =>
  h.world
    .camera(camera)
    .environment({ sky, light: smoke ? { direction: [0, 0, 1], color: "white", ambient: 0 } : false })
    .children(
      h.plane
        .geometry({ width: 5, height: 5 })
        .position([0, 0, -3])
        .material({ unlit: true, color: smoke ? "black" : "white" }),
      box
        .position([x, 0, 0])
        .scale([1, 1, depth])
        .material({
          ior: 1,
          roughness: 0,
          volume: {
            absorption: ink,
            ...(smoke && { scattering: { tint: "#8899FF", distance: 1 } }),
            ...(density && { density }),
          },
        }),
    )
const render = Effect.fnUntraced(function* (picture: Space.Picture) {
  const film = yield* prepare(() => picture)
  const { look } = yield* skiaOver(film.assets)
  return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
})

it.effect("reports the producing grid and its local bounds in frame inspection", () =>
  Effect.gen(function* () {
    const grid = field(() => 1)
    const film = yield* prepare(() => scene(grid))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      { volume: { density: { source: "Space.field.toGrid.value", cells: [9, 7, 5], low: crop.low, high: crop.high } } },
    ])
    expect(layout.flatMap((n) => n.computes ?? [])).toHaveLength(1)
    const raw = Space.grid([1], { cells: [1, 1, 1], low: crop.low, high: crop.high })
    // @ts-expect-error Space.grid needs resampling on a scalar corner lattice.
    box.material({ volume: { density: raw } })
    // @ts-expect-error density takes a scalar grid, never a numeric gain.
    box.material({ volume: { density: 3 } })
    // @ts-expect-error only absorption and scattering accept false.
    box.material({ volume: { density: false } })
    // @ts-expect-error the grid is supplied through density.
    box.material({ volume: { grid } })
    expect(Schema.is(Space.Material)({ volume: { density: raw } })).toBe(false)
    const bad = yield* prepare(() => scene(Space.field.toGrid(raw, { cellSize: 0 })))
    expect((yield* Effect.flip(Movie.inspect(bad, Film.FrameIndex.make(0)))).message).toContain("volume.density")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("integrates only the grid box, in world lengths, as a non-square grid moves", () =>
  Effect.gen(function* () {
    // A triangle in z, peak 2, base 1. Integral 1. The outer half of the mesh is vacuum.
    const grid = field((x, _, z) => (1 + x) * (2 - 4 * Math.abs(z)))
    const film = yield* prepare((age) => scene(grid, age))
    const { look } = yield* skiaOver(film.assets)
    for (const frame of [12, 0, 12]) {
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(frame)))
      const center = 48 + (frame * 32) / 24
      for (const offset of [-16, 0, 16]) {
        const x = (offset + 0.5) / 32
        const red = image.at(center + offset, 48)[0] ?? 0
        expect(Math.abs(linear(red) - linear(64) ** (1 + x))).toBeLessThan(0.005)
      }
      expect(image.at(center, 20)).toEqual([255, 255, 255])
    }
    const twice = yield* render(
      scene(
        field(() => 1),
        0,
        false,
        2,
      ),
    )
    expect(Math.abs(linear(twice.at(48, 48)[1] ?? 0) - linear(128) ** 2)).toBeLessThan(0.005)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("matches uniform ink and smoke and leaves empty particles clear", () =>
  Effect.gen(function* () {
    const uniform = Space.field.toGrid(Space.grid([1], { cells: [1, 1, 1], low: [-1, -1, -1], high: [1, 1, 1] }), {
      cellSize: 0.25,
      low: [-1, -1, -1],
      high: [1, 1, 1],
    })
    for (const smoke of [false, true]) {
      const full = yield* render(scene(undefined, 0, smoke))
      const identical = yield* render(scene(uniform, 0, smoke))
      expect(identical.pixels).toEqual(full.pixels)
      const sampled = yield* render(
        scene(
          field(() => 2),
          0,
          smoke,
        ),
      )
      expect(sampled.at(48, 48)).toEqual(full.at(48, 48))
      if (smoke) expect(full.at(48, 48)[0]).toBeGreaterThan(20)
    }
    const particles = (positions: Array<number>) =>
      Space.density(Space.list(positions, { size: 3 }), { cellSize: 0.05, radius: 0.4, particleVolume: 0.1 })
    const plume = yield* render(scene(particles([0, 0, 0]), 0, true))
    expect(plume.at(48, 48)[0]).toBeGreaterThan(20)
    expect(plume.at(25, 48)).toEqual([0, 0, 0])
    expect((yield* render(scene(particles([])))).at(48, 48)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("checks even negative corners outside the rays drawn", () =>
  Effect.gen(function* () {
    const grid = field((x, y, z) => (x === 1 && y === 0.75 && z === 0.5 ? -0.001 : 1))
    const failure = yield* Effect.flip(render(scene(grid)))
    expect(failure.message).toContain("volume.density from Space.field.toGrid.value: 1 of 315")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("integrates a cubic along the body diagonal of a single cell", () =>
  Effect.gen(function* () {
    const bounds = { low: [-0.5, -0.5, -0.5], high: [0.5, 0.5, 0.5] } as const
    // Only the last corner is nonzero. Along the diagonal the density is
    // 8t^3, so its integral is twice the length of the diagonal.
    const density = Space.field.toGrid(
      Space.grid([0, 0, 0, 0, 0, 0, 0, 8], { ...bounds, cells: [2, 2, 2], at: "corners" }),
      { ...bounds, cellSize: 1 },
    )
    const picture = h.world
      .camera({ position: [3, 3, 3], projection: { kind: "orthographic", height: 0.02 } })
      .environment({ sky, light: false })
      .children(
        h.plane.geometry({ width: 12, height: 12 }).position([0, 0, -3]).material({ unlit: true, color: "white" }),
        box.material({ ior: 1, roughness: 0, volume: { absorption: { ...ink, distance: 2 * Math.sqrt(3) }, density } }),
      )
    const image = yield* render(picture)
    expect(Math.abs(linear(image.at(48, 48)[1] ?? 0) - linear(128))).toBeLessThan(0.005)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("skips air gaps and stops the integral at an opaque surface", () =>
  Effect.gen(function* () {
    const slab = Space.box({ width: 2, height: 2, depth: 0.25 })
    const pair = Space.combine([
      { mesh: slab, position: [0, 0, -0.375] },
      { mesh: slab, position: [0, 0, 0.375] },
    ])
    const density = field((_, __, z) => 2 + 4 * z)
    // Integrals over [0.25,0.5] and [-0.5,-0.25] are 7/8 and 1/8.
    for (const [bed, distance] of [
      [0, 7 / 8],
      [-2, 1],
    ] as const) {
      const image = yield* render(
        h.world
          .camera(camera)
          .environment({ sky, light: false })
          .children(
            h.plane.geometry({ width: 5, height: 5 }).position([0, 0, bed]).material({ unlit: true, color: "white" }),
            h.mesh(pair).material({ ior: 1, roughness: 0, volume: { absorption: { ...ink, distance }, density } }),
          ),
      )
      expect(Math.abs(linear(image.at(48, 48)[1] ?? 0) - linear(128))).toBeLessThan(0.005)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("rejects a non-finite density generated by finite inputs", () =>
  Effect.gen(function* () {
    const ball = Space.field.ball({ position: [0, 0, 0], radius: 0.2, strength: 3e38 })
    const grid = Space.field.toGrid(Space.field.sum(ball, ball), crop)
    const failure = yield* Effect.flip(render(scene(grid)))
    expect(failure.message).toContain("volume.density from Space.field.toGrid.value: 1 of 315")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a combined part's grid local through rotation and a named material edit", () =>
  Effect.gen(function* () {
    const mesh = Space.combine([
      {
        name: "ink",
        mesh: Space.box({ width: 1, height: 1, depth: 1 }),
        position: [0.5, 0, 0],
        rotation: [0, 90, 0],
        material: { ior: 1, roughness: 0, volume: { absorption: ink, density: field((_, __, z) => 1 + 2 * z) } },
      },
    ])
    const image = yield* render(
      h.world
        .camera(camera)
        .environment({ sky, light: false })
        .children(
          h.plane.geometry({ width: 5, height: 5 }).position([0, 0, -2]).material({ unlit: true, color: "white" }),
          h.mesh(mesh).materials({ ink: { volume: { absorption: { ...ink, distance: 2 } } } }),
        ),
    )
    for (const offset of [-8, 8]) {
      const z = (offset + 0.5) / 32
      expect(Math.abs(linear(image.at(64 + offset, 48)[1] ?? 0) - linear(128) ** ((1 + 2 * z) / 2))).toBeLessThan(0.005)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("inherits the grid separately from scattering tint and channel switches", () =>
  Effect.gen(function* () {
    const mesh = Space.combine([
      {
        name: "cloud",
        mesh: Space.box({ width: 2, height: 2, depth: 2 }),
        material: {
          volume: {
            absorption: ink,
            scattering: { distance: 1, tint: "#4080FF", forward: 0.5 },
            density: field(() => 1),
          },
        },
      },
    ])
    const pane = h
      .mesh(mesh)
      .material({
        volume: {
          density: Space.density(Space.list([], { size: 3 }), { radius: 1, cellSize: 0.25, particleVolume: 1 }),
          absorption: false,
        },
      })
      .material({ volume: { density: undefined } })
      .materials({ cloud: { volume: { scattering: { distance: 2 } } } })
    const film = yield* prepare(() =>
      h.world.camera(camera).children(pane, pane.materials({ cloud: { volume: { scattering: false } } })),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const inherited = { density: { source: "Space.field.toGrid.value", cells: [9, 7, 5] }, absorption: false }
    expect(layout.flatMap((n) => n.optics ?? []).map((o) => o.volume)).toMatchObject([
      { ...inherited, scattering: { distance: 2, tint: "#4080FF", forward: 0.5 } },
      { ...inherited, scattering: false },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("starts density at the covered entry when the pixel center misses the box", () =>
  Effect.gen(function* () {
    const bounds = { low: [-1, -1, -1], high: [1, 1, 1] } as const
    const density = Space.field.toGrid(Space.grid([1], { ...bounds, cells: [1, 1, 1] }), { ...bounds, cellSize: 0.25 })
    const shot = h.world.camera(camera).environment({ sky, light: false, antialias: true })
    const wall = h.plane
      .geometry({ width: 5, height: 5 })
      .position([0, 0, -3])
      .material({ unlit: true, color: "white" })
    // Right edge one third into pixel 80, to the left of its center.
    const pane = box.position([1 / 96, 0, 0]).material({ ior: 1, roughness: 0, volume: { absorption: ink } })
    const plain = yield* render(shot.children(wall, pane))
    const grid = yield* render(shot.children(wall, pane.material({ volume: { density } })))
    expect(plain.at(80, 48)[0]).toBeLessThan(255)
    expect(grid.at(80, 48)).toEqual(plain.at(80, 48))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("dims fog in a gap only by the grid in the nearer shell", () =>
  Effect.gen(function* () {
    const slab = Space.box({ width: 1.2, height: 1.2, depth: 0.4 })
    const pair = Space.combine([
      { mesh: slab, position: [0, 0, 2] },
      { mesh: slab, position: [0, 0, -9] },
    ])
    const shot = h.world
      .camera(camera)
      .environment({ sky, light: false, antialias: true, fog: { color: "black", near: 5, far: 25, scatter: {} } })
    const beam = h.spotLight
      .position([-14, 0, -4])
      .target({ world: [10, 0, -4] })
      .style({ color: "#FFE7B8", intensity: 6, range: 40, angle: 14, softness: 0.4, shadow: false })
    const wall = h.plane
      .geometry({ width: 80, height: 80 })
      .position([0, 0, -10])
      .material({ unlit: true, color: "black" })
    const pane = h
      .mesh(pair)
      .material({ ior: 1, roughness: 0, volume: { absorption: { color: "#808080", distance: 0.4 } } })
    const bounds = { low: [-1, -1, -10], high: [1, 1, 3] } as const
    const density = Space.field.toGrid(
      Space.grid([8, 8, 8, 8, 0, 0, 0, 0], { ...bounds, cells: [2, 2, 2], at: "corners" }),
      { ...bounds, cellSize: 0.25 },
    )
    // The linear ramp averages 8/13 over the first slab. The second slab
    // holds much more material, but its attenuation cannot affect this beam.
    const reference = yield* render(
      shot.children(
        beam,
        wall,
        pane.material({ volume: { absorption: { color: "#808080", distance: (0.4 * 13) / 8 } } }),
      ),
    )
    const image = yield* render(shot.children(beam, wall, pane.material({ volume: { density } })))
    expect(reference.at(48, 48)[0]).toBeGreaterThan(65)
    expect(image.at(48, 48)).toEqual(reference.at(48, 48))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps refraction and stops density at a hidden subpixel contact", () =>
  Effect.gen(function* () {
    const ior = 1.35
    const slope = Math.tan(Math.PI / 3 - Math.asin(Math.sin(Math.PI / 3) / ior))
    const x = 0.5 / 32
    const bounds = { low: [-2, -2, -2], high: [2, 2, 2] } as const
    const density = Space.field.toGrid(Space.grid([2], { ...bounds, cells: [1, 1, 1] }), { ...bounds, cellSize: 0.25 })
    const sheet = h.plane.geometry({ width: 2, height: 2 }).position([x, 0, 0]).rotation([0, 60, 0])
    const card = h.plane
      .geometry({ width: 0.01, height: 1 })
      .position([x - slope, 0, -1])
      .material({ unlit: true, color: "white" })
    const cover = h.plane
      .geometry({ width: 0.15, height: 1 })
      .position([x - slope, 0, -0.5])
      .material({ unlit: true, color: "black" })
    const shot = h.world.camera(camera).environment({ sky, light: false, antialias: false })
    const pane = sheet.material({ ior, roughness: 0, volume: {} })
    const clear = yield* render(shot.children(card, cover, pane))
    const absorption = { ...ink, distance: 2 * Math.hypot(1, slope) }
    const image = yield* render(shot.children(card, cover, pane.material({ volume: { absorption, density } })))
    // Divide out the Fresnel loss at the oblique entry. Density two over
    // this path absorbs exactly one distance of ink before the white card.
    const white = clear.at(48, 48)[1] ?? 0
    expect(white).toBeGreaterThan(235)
    expect(Math.abs(linear(image.at(48, 48)[1] ?? 0) / linear(white) - linear(128))).toBeLessThan(0.005)
  }).pipe(Effect.provide(services)),
)
