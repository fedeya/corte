import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { prepare } from "./field-check.ts"
import { imported, square } from "../../../tests/fixtures/gltf.ts"
import { model } from "../../../tests/fixtures/gltf-surfaces.ts"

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
    const film = yield* prepare(() => scene(grid))
    const frame = Film.FrameIndex.make(0)
    const { layout } = yield* Movie.inspect(film, frame)
    expect(layout.flatMap((n) => n.optics ?? [])[0]?.volume?.density?.cells).toEqual(grid.cells)
    const { look } = yield* skiaOver(film.assets)
    const failure = yield* Effect.flip(look(yield* film.sceneAt(frame)))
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

it.effect.skipIf(!spaceReady)("keeps the named frame even when a part starts without a grid", () =>
  Effect.gen(function* () {
    const density = field((_, __, z) => 1 + 2 * z)
    const material = { ior: 1, roughness: 0, volume: { absorption: ink } }
    const part = {
      name: "ink",
      mesh: Space.box({ width: 1, height: 1, depth: 1 }),
      position: [0.5, 0, 0],
      scale: [1.25, 0.75, 1.5],
      rotation: [0, 90, 0],
      material,
    } as const
    const direct = Space.combine([{ ...part, material: { ...material, volume: { absorption: ink, density } } }])
    const bare = Space.combine([part])
    const base = h.mesh(bare)
    const edit = { ink: { volume: { density } } }
    const whole = base.material({ volume: { density } })
    const reset = { ink: { volume: { density: undefined } } }
    const nested = (mesh: Space.Mesh) => h.mesh(Space.combine([{ mesh, position: [-0.25, 0, 0] }]))
    const variants = [
      h.mesh(direct),
      base.materials(edit),
      whole.materials(edit),
      whole.materials(edit).materials(reset),
      nested(bare).materials(edit),
      nested(direct)
        .materials({ ink: { volume: { density: field(() => 0) } } })
        .materials(reset),
    ]
    const shot = h.world.camera(camera).environment({ sky, light: false })
    const wall = h.plane
      .geometry({ width: 5, height: 5 })
      .position([0, 0, -2])
      .material({ unlit: true, color: "white" })
    const film = yield* prepare((age) => shot.children(wall, variants[Math.round(age * 24)]))
    const { look } = yield* skiaOver(film.assets)
    const inspect = (frame: Film.FrameIndex) =>
      Effect.map(Movie.inspect(film, frame), ({ layout }) => layout.flatMap((n) => n.optics ?? []))
    const draw = (frame: Film.FrameIndex) => Effect.flatMap(film.sceneAt(frame), look)
    const first = Film.FrameIndex.make(0)
    const optics = yield* inspect(first)
    const grid = optics[0]?.volume?.density
    expect(grid?.frame).toBe("part")
    // The local z axis turns into x and local x into -z.
    const expected = [0, 0, 1.5, 0.5, 0, 0.75, 0, 0, -1.25, 0, 0, 0]
    for (const [i, value] of expected.entries()) expect(grid?.toObject[i]).toBeCloseTo(value, 6)
    const directImage = yield* draw(first)
    for (const index of [2, 1, 3, 5, 4, 1]) {
      const frame = Film.FrameIndex.make(index)
      const image = yield* draw(frame)
      const actual = yield* inspect(frame)
      const grid = actual[0]?.volume?.density
      if (index === 3) {
        expect(grid).toMatchObject({ frame: "object", toObject: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] })
        // The combined mesh samples along z. Its integral is one.
        expect(image.at(72, 48)[1]).toBe(128)
      } else if (index >= 4) {
        expect(grid?.frame).toBe("part")
        expect(grid?.toObject[3]).toBe(0.25)
        for (const x of [56, 64, 72]) expect(image.at(x - 8, 48)).toEqual(directImage.at(x, 48))
      } else {
        expect(actual).toEqual(optics)
        expect(image.pixels).toEqual(directImage.pixels)
      }
    }
    expect(directImage.at(72, 48)[1]).toBeLessThan(90)
  }).pipe(Effect.provide(services)),
)

it.effect("round-trips plain materials as film props and binds density in the view", () =>
  Effect.gen(function* () {
    const paint: Space.Material = { ior: 1, volume: { absorption: ink, scattering: false } }
    const json: Schema.Json = paint
    const codec = Schema.toCodecJson(Space.Material)
    const encoded = JSON.stringify(yield* Schema.encodeEffect(codec)(paint))
    expect(yield* Schema.decodeUnknownEffect(codec)(JSON.parse(encoded))).toEqual(json)
    const density = field(() => 1)
    const captured = { cells: density.cells, low: density.low, high: density.high, values: "whatever" }
    // @ts-expect-error A film cannot supply a captured column in a world.
    const fake: Space.Thing = { mesh: "box", material: { volume: { density: captured } } }
    expect(Schema.is(Space.Thing)(fake)).toBe(false)
    // @ts-expect-error A binding belongs to the compiler.
    const forged: Space.Thing = { mesh: "box", material: { volumeGrid: captured } }
    expect(Schema.is(Space.Thing)(forged)).toBe(false)
    const live = { ...paint, volume: { ...paint.volume, density } } satisfies Space.Paint
    // @ts-expect-error Never silently drop a grid from recorded props.
    expect(Schema.encodeExit(codec)(live)._tag).toBe("Failure")
    const Shot = Video.view({
      name: "Ink",
      props: Schema.Struct({ paint: Space.Material }),
      view: (v) =>
        v.space(h.world.camera(camera).children(box.material(v.props.paint).material({ volume: { density } }))),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, Effect.succeed({ paint }), { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      { ior: 1, volume: { absorption: ink, scattering: false, density: { cells: density.cells } } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("samples both raw layouts at corners and clips the field to the mesh", () =>
  Effect.gen(function* () {
    const bounds = { low: [-2, -2, -2], high: [2, 2, 2] } as const
    for (const at of ["centers", "corners"] as const) {
      const raw: Space.Grid<3, 1> = Space.grid([0, 2, 0, 2, 0, 2, 0, 2], { ...bounds, cells: [2, 2, 2], at })
      // @ts-expect-error Neither layout of a generic grid promises a sampled lattice.
      box.material({ volume: { density: raw } })
      const density = Space.field.toGrid(raw, { ...bounds, cellSize: 0.5 })
      const image = yield* render(scene(density))
      // Only two of the grid's four units along z are inside the mesh.
      const x = 16.5 / 32
      const scale = at === "centers" ? 1 : 0.5
      expect(Math.abs(linear(image.at(64, 48)[1] ?? 0) - linear(128) ** (2 * (1 + scale * x)))).toBeLessThan(0.004)
      expect(image.at(84, 48)).toEqual([255, 255, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the supplying part's frame when a parent renames it for several copies", () =>
  Effect.gen(function* () {
    const density = field(() => 1)
    const material = { volume: { absorption: ink, density } }
    const inner = Space.combine([{ mesh: Space.box(), position: [1, 0, 0], material }])
    const outer = Space.combine([{ name: "shell", mesh: inner, scale: 2, position: [0, 3, 0] }])
    const inherited = h.mesh(outer).position([7, 0, 0])
    const edited = inherited.materials({ shell: { volume: { density } } })
    const film = yield* prepare(() =>
      h.world
        .camera(camera)
        .children(
          h.instances.placements([{ position: [-4, 0, 0] }, { position: [4, 0, 0] }]).children(inherited, edited),
        ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      { copies: 2, volume: { density: { frame: "part", toObject: [2, 0, 0, 2, 0, 2, 0, 3, 0, 0, 2, 0] } } },
      { copies: 2, volume: { density: { frame: "part", toObject: [2, 0, 0, 0, 0, 2, 0, 3, 0, 0, 2, 0] } } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("reports the glTF node, rest pose, edited pose and model fit before object placement", () =>
  Effect.gen(function* () {
    const mesh = yield* model((doc) => [doc.createMaterial("Ink")], { mirrored: true })
    const scene = mesh.scene
    const name = scene?.nodes[0]?.name
    if (!scene || name === undefined) return yield* Effect.die("Missing rigid glTF node")
    const fit = [2, 0, 0, 0, 0, 2, 0, 1, 0, 0, 2, 0]
    const pane = h.mesh({ ...mesh, scene: { ...scene, fit } }).position([9, 0, 0])
    const volume = { absorption: ink, density: field((x) => 1 + x) }
    const whole = pane.material({ volume })
    const named = pane.materials({ Ink: { volume } })
    const moved = named.nodes({ [name]: { position: [0.5, 0, 0] } })
    const film = yield* prepare(() => h.world.camera(camera).children(whole, named, moved))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const fields = layout.flatMap((n) => n.optics ?? []).map((o) => o.volume?.density)
    expect(fields[0]).toEqual(fields[1])
    expect(fields[0]).toMatchObject({ frame: "node", node: name, toObject: [-2, 0, 0, 0, 0, 2, 0, 1, 0, 0, 2, 0] })
    expect(fields[2]).toMatchObject({ frame: "node", node: name, toObject: [-2, 0, 0, 1, 0, 2, 0, 1, 0, 0, 2, 0] })
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a mirrored glTF node's local axis on a named edit", () =>
  Effect.gen(function* () {
    const mesh = yield* model((doc) => [doc.createMaterial("Ink").setMetallicFactor(0)], { mirrored: true })
    const density = field((x) => 1 + x)
    const pane = h.mesh(mesh).material({ ior: 1, roughness: 0, transmission: 1, volume: { absorption: ink } })
    const shot = h.world.camera(camera).environment({ sky, light: false })
    const wall = h.plane
      .geometry({ width: 5, height: 5 })
      .position([0, 0, -2])
      .material({ unlit: true, color: "white" })
    const direct = yield* render(shot.children(wall, pane.material({ volume: { density } })))
    const named = yield* render(shot.children(wall, pane.materials({ Ink: { volume: { density } } })))
    expect(direct.pixels).toEqual(named.pixels)
    expect(named.at(32, 48)[1]).toBeLessThan(named.at(64, 48)[1] ?? 0)
  }).pipe(Effect.provide(services)),
)

const unit = { low: [-0.5, -0.5, -0.5], high: [0.5, 0.5, 0.5] } as const
const uniformGrid = (value: number) =>
  Space.field.toGrid(Space.grid([value], { ...unit, cells: [1, 1, 1] }), { ...unit, cellSize: 0.5 })
const absorption = { color: "#808080", distance: 1 }
const clear = { ior: 1, roughness: 0 }
const cube = Space.box({ width: 1, height: 1, depth: 1 })
const studio = h.world.camera(camera).environment({ sky, light: false, antialias: false })
const back = h.plane.geometry({ width: 5, height: 5 }).position([0, 0, -2]).material({ color: "white", unlit: true })

it.effect.skipIf(!spaceReady)("reuses boolean geometry without freezing a combined surface's computed column", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const density = uniformGrid(Math.round(age * 24))
      const mesh = Space.combine([{ mesh: cube, material: { ...clear, volume: { absorption, density } } }])
      const pane = h.mesh(mesh)
      return studio.children(back, pane.position([-0.75, 0, 0]), h.union(pane).position([0.75, 0, 0]))
    })
    const { look } = yield* skiaOver(film.assets)
    for (const index of [2, 0, 1, 2]) {
      const frame = Film.FrameIndex.make(index)
      const image = yield* look(yield* film.sceneAt(frame))
      expect(image.at(24, 48)[0]).toBe([255, 128, 61][index])
      expect(image.at(72, 48)).toEqual(image.at(24, 48))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps an operand's grid on its triangles through each boolean and nested edits", () =>
  Effect.gen(function* () {
    const density = uniformGrid(1)
    const pane = h
      .mesh(cube)
      .position([0.75, 0, 0])
      .material({ ...clear, volume: { absorption, density } })
    const center = h.group.position([-0.75, 0, 0])
    const direct = yield* render(studio.children(back, center.children(pane)))
    expect(direct.at(48, 48)).toEqual([128, 128, 128])
    const solids = [
      h.union(pane),
      h.subtract(pane, h.mesh(cube).position([1.5, 0, 0]).scale([1, 2, 2])),
      h.intersect(pane, h.mesh(cube).position([0.5, 0, 0]).scale([1, 2, 2])),
      h.union(
        h
          .union(h.mesh(cube).material({ volume: { absorption } }))
          .position([0.75, 0, 0])
          .material({ ...clear, volume: { density } }),
      ),
      h.union(
        h
          .mesh(Space.combine([{ mesh: cube, name: "ink", position: [0.25, 0, 0] }]))
          .position([0.5, 0, 0])
          .material({ ...clear, volume: { absorption } })
          .materials({ ink: { volume: { density } } }),
      ),
    ]
    for (const [index, solid] of solids.entries()) {
      const film = yield* prepare(() => studio.children(back, center.children(solid)))
      const { look } = yield* skiaOver(film.assets)
      const frame = Film.FrameIndex.make(0)
      const { layout } = yield* Movie.inspect(film, frame)
      const fields = layout.flatMap((n) => n.optics ?? []).flatMap((o) => o.volume?.density ?? [])
      expect(fields).toMatchObject([{ frame: "part", toObject: [1, 0, 0, 0.75, 0, 1, 0, 0, 0, 0, 1, 0] }])
      const image = yield* look(yield* film.sceneAt(frame))
      expect(image.at(48, 48)).toEqual(direct.at(48, 48))
      if (index === 1 || index === 2) expect(image.at(60, 48)).toEqual([255, 255, 255])
    }
    const outer = h.union(pane.material({ volume: { density: undefined } })).material({ volume: { density } })
    const image = yield* render(studio.children(back, center.children(outer)))
    expect(image.at(48, 48)).toEqual([255, 255, 255])
    expect(image.at(36, 48)).toEqual([128, 128, 128])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps each rigid node of a shared glTF material when cutting its operand", () =>
  Effect.gen(function* () {
    const { document, node } = square()
    const primitive = node.getMesh()?.listPrimitives()[0]
    if (!primitive) return yield* Effect.die("Missing primitive")
    primitive.getAttribute("POSITION")?.setArray(Float32Array.from(cube.positions))
    primitive.getAttribute("NORMAL")?.setArray(Float32Array.from(cube.normals))
    primitive.getIndices()?.setArray(Uint16Array.from(cube.triangles))
    primitive.setMaterial(document.createMaterial("Ink").setMetallicFactor(0))
    node.setName("Left").setTranslation([-0.75, 0, 0])
    document
      .getRoot()
      .listScenes()[0]
      ?.addChild(document.createNode("Right").setMesh(node.getMesh()).setTranslation([0.75, 0, 0]))
    const mesh = yield* imported(document)
    const pane = h
      .mesh(mesh)
      .position([0.25, 0, 0])
      .material({ ...clear, transmission: 1, volume: { absorption } })
    const paint = { volume: { density: uniformGrid(1) } }
    const whole = pane.material(paint)
    const direct = yield* render(studio.children(back, whole))
    expect(direct.at(32, 48)).toEqual([128, 128, 128])
    for (const solid of [
      h.union(whole),
      h.union(pane.materials({ Ink: paint })),
      h.union(pane).materials({ Ink: paint }),
    ]) {
      const film = yield* prepare(() => studio.children(back, solid))
      const { look } = yield* skiaOver(film.assets)
      const frame = Film.FrameIndex.make(0)
      const { layout } = yield* Movie.inspect(film, frame)
      const fields = layout.flatMap((n) => n.optics ?? []).flatMap((o) => o.volume?.density ?? [])
      expect(fields).toMatchObject([
        { frame: "node", node: "Left", toObject: [1, 0, 0, -0.5, 0, 1, 0, 0, 0, 0, 1, 0] },
        { frame: "node", node: "Right", toObject: [1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0] },
      ])
      const image = yield* look(yield* film.sceneAt(frame))
      for (const x of [32, 80]) expect(image.at(x, 48)).toEqual(direct.at(x, 48))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("attenuates an opaque panel-lit contact through sampled and uniform volumes", () =>
  Effect.gen(function* () {
    const panel = h.rectAreaLight
      .position([0, 1, 3])
      .target({ world: [0, 0, -2] })
      .style({ width: 3, height: 2, color: "white", intensity: 3, shadow: true })
    const wall = h.plane.geometry({ width: 6, height: 6 }).position([0, 0, -2]).material({ color: "white" })
    const room = studio.environment({ sky, light: false, antialias: true })
    const pane = h.mesh(cube).material({ ...clear, volume: { absorption } })
    const plain = yield* render(room.children(wall, panel))
    const even = yield* render(room.children(wall, panel, pane))
    const sampled = yield* render(room.children(wall, panel, pane.material({ volume: { density: uniformGrid(1) } })))
    const empty = yield* render(room.children(wall, panel, pane.material({ volume: { density: uniformGrid(0) } })))
    expect(plain.at(48, 48)[0]).toBeGreaterThan(40)
    expect(even.at(48, 48)[0]).toBeLessThan(plain.at(48, 48)[0] ?? 0)
    expect(sampled.at(48, 48)).toEqual(even.at(48, 48))
    expect(empty.at(48, 48)).toEqual(plain.at(48, 48))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("binds density columns before drawing a perspective view with static placements", () =>
  Effect.gen(function* () {
    const volume = { absorption, density: uniformGrid(1) }
    const shot = studio.camera({ position: [0, 0, 4], projection: { kind: "perspective", fov: 45 } })
    const named = Space.combine([{ mesh: cube, name: "ink", material: { ...clear, volume: { absorption } } }])
    for (const pane of [
      h.mesh(cube).material({ ...clear, volume }),
      h.mesh(named).materials({ ink: { volume } }),
      h.mesh(Space.combine([{ mesh: cube, material: { ...clear, volume } }])),
    ]) {
      const image = yield* render(shot.children(back, pane))
      expect(image.at(48, 48)).toEqual([128, 128, 128])
    }
  }).pipe(Effect.provide(services)),
)
