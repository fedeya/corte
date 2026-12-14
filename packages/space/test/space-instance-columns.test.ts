import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// Copies of h.instances placed from columns, on the GPU, against the same copies placed by rows.

const h = Space.tags
const camera: Space.Camera = { position: [3, 4, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 40 } }
const world = h.world
  .camera(camera)
  .environment({ background: "black", light: { direction: [-1, 2, 1], ambient: 0.1, shadow: { softness: 0.02 } } })
const prepare = (scene: (age: number) => Space.Picture) => {
  const Shot = Video.view({ name: "Grove", reads: { time: Video.Time }, view: (v) => v.space(scene(v.reads.time.age)) })
  return Film.prepare(
    Film.make({
      video: { width: 128, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
const draw = (scene: (age: number) => Space.Picture, frame = 0) =>
  Effect.gen(function* () {
    const film = yield* prepare(scene)
    const { look } = yield* skiaOver(film.assets)
    return yield* look(yield* film.sceneAt(Film.FrameIndex.make(frame)))
  })

/** The largest difference of any channel, and how many channels differ at all. */
const compare = (a: Uint8Array | ReadonlyArray<number>, b: Uint8Array | ReadonlyArray<number>) => {
  let largest = 0
  let differ = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs((a[i] ?? 0) - (b[i] ?? 0))
    largest = Math.max(largest, d)
    if (d > 0) differ++
  }
  return { largest, differ }
}

// Twelve copies on a 4 × 3 grid, each turned, sized and tinted its own way.
const grid = Array.from({ length: 12 }, (_, i) => ({
  position: [(i % 4) - 1.5, 0, Math.floor(i / 4) - 1] as const,
  rotation: [i * 7, i * 31, i * 5] as const,
  scale: 0.25 + 0.05 * (i % 3),
  tint: [1, 0.4 + 0.05 * i, 0.2] as const,
}))
const columns = {
  position: Float32Array.from(grid.flatMap(({ position }) => position)),
  rotation: Float32Array.from(grid.flatMap(({ rotation }) => rotation)),
  scale: Float32Array.from(grid.map(({ scale }) => scale)),
  tint: Float32Array.from(grid.flatMap(({ tint }) => tint)),
}
const hex = (channel: number) =>
  Math.round(255 * (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055))
    .toString(16)
    .padStart(2, "0")
const rows: ReadonlyArray<Space.Instance> = grid.map(({ position, rotation, scale, tint }) => ({
  position,
  rotation,
  scale,
  tint: "#" + tint.map(hex).join(""),
}))
const ground = h.plane.rotation([-90, 0, 0]).scale(6).material({ color: "#808080" })
const tree = [
  h.cylinder.position([0, 0.5, 0]).scale([0.2, 1, 0.2]).material({ color: "#FFFFFF" }),
  h.sphere.position([0, 1.2, 0]).scale(0.6).material({ color: "#FFFFFF", roughness: 0.6 }),
] as const

it.effect.skipIf(!spaceReady)("places copies from columns where rows would, with their light and shadows", () =>
  Effect.gen(function* () {
    // Tints are exact in rows only to a step of 1/255 in sRGB: give the columns those same steps.
    const tints = Float32Array.from(
      grid.flatMap(({ tint }) =>
        tint.map((channel) => {
          const encoded = Number.parseInt(hex(channel), 16) / 255
          return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
        }),
      ),
    )
    const byRows = yield* draw(() => world.children(ground, h.instances.placements(rows).children(...tree)))
    const byColumns = yield* draw(() =>
      world.children(ground, h.instances.placements({ ...columns, tint: tints }).children(...tree)),
    )
    const { largest, differ } = compare(byColumns.pixels, byRows.pixels)
    // The GPU composes in single precision what the CPU composes in double: a channel or two off.
    expect(largest).toBeLessThanOrEqual(2)
    expect(differ).toBeLessThan(byRows.pixels.length / 200)
    // Something was drawn, lit and shaded, not a blank frame that would match a blank frame.
    expect(new Set(Array.from(byColumns.pixels)).size).toBeGreaterThan(50)
  }).pipe(Effect.provide(services)),
)

// The same grid worked out on the GPU from each copy's index.
const Grove = Space.compute("Grove", {
  params: Schema.Struct({ time: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-1.5, 0, -1], high: [1.5, 0, 1] } },
    rotation: { size: 3 },
    scale: { size: 1, bounds: { low: [0.25], high: [0.35] } },
    tint: { size: 3 },
  },
  wgsl: `
    let i = f32(input.index);
    output.position = vec3f(f32(input.index % 4u) - 1.5, 0.0, f32(input.index / 4u) - 1.0);
    output.rotation = vec3f(i * 7.0, i * 31.0 + params.time * 90.0, i * 5.0);
    output.scale = 0.25 + 0.05 * f32(input.index % 3u);
    output.tint = vec3f(1.0, 0.4 + 0.05 * i, 0.2);`,
})

it.effect.skipIf(!spaceReady)("places computed copies as the same copies from arrays", () =>
  Effect.gen(function* () {
    const fromArrays = yield* draw(() => world.children(ground, h.instances.placements(columns).children(...tree)))
    const fromRun = yield* draw(() => {
      const grove = Grove.with({ time: 0 }, { count: 12 })
      return world.children(ground, h.instances.placements(grove).children(...tree))
    })
    const { largest } = compare(fromRun.pixels, fromArrays.pixels)
    expect(largest).toBeLessThanOrEqual(1)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws moving computed copies the same in sequence, out of order and again", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const grove = Grove.with({ time: age }, { count: 12 })
      return world.children(
        ground,
        h.instances.placements({ position: grove.position, rotation: grove.rotation }).children(...tree),
      )
    })
    const { look } = yield* skiaOver(film.assets)
    const at = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
    const order = [0, 5, 11, 17, 23]
    const sequential = []
    for (const i of order) sequential.push((yield* at(i)).pixels)
    for (const i of [17, 0, 23, 5, 11, 17]) expect((yield* at(i)).pixels).toEqual(sequential[order.indexOf(i)])
    expect(sequential[0]).not.toEqual(sequential[1])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("places copies within each copy of an outer batch, mirrored or not", () =>
  Effect.gen(function* () {
    const outer: ReadonlyArray<Space.Instance> = [
      { position: [-0.8, 0, 0], scale: 0.5 },
      { position: [0.8, 0, 0], scale: [-0.5, 0.5, 0.5] },
    ]
    const asColumns = yield* draw(() =>
      world.children(
        ground,
        h.instances
          .placements(outer)
          .children(
            h.instances
              .placements({ position: columns.position, rotation: columns.rotation, scale: columns.scale })
              .children(...tree),
          ),
      ),
    )
    const plain = yield* draw(() =>
      world.children(
        ground,
        h.instances
          .placements(outer)
          .children(
            h.instances
              .placements(grid.map(({ position, rotation, scale }) => ({ position, rotation, scale })))
              .children(...tree),
          ),
      ),
    )
    expect(compare(asColumns.pixels, plain.pixels).largest).toBeLessThanOrEqual(2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("gives each copy's shader its own row of instance attributes", () =>
  Effect.gen(function* () {
    const Glow = Space.shader("CopyGlow", {
      params: Schema.Struct({}),
      attributes: { glow: { step: "instance", size: 3 } },
      surface: "surface.emission = attributes.glow;",
    })
    const glow = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
    const flat = h.world
      .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
      .environment({ background: "black" })
    const image = yield* draw(() =>
      flat.children(
        h.instances
          .placements({ position: new Float32Array([-1.5, 0, 0, 0, 0, 0, 1.5, 0, 0]) })
          .children(h.box.scale(0.8).material({ color: "black", unlit: true }).material(Glow.with({}, { glow }))),
      ),
    )
    // 24 pixels a unit: the copies' middles at 28, 64 and 100 across.
    expect(image.at(28, 48)).toEqual([255, 0, 0])
    expect(image.at(64, 48)).toEqual([0, 255, 0])
    expect(image.at(100, 48)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("places more copies than one buffer of rows holds, each with its own row", () =>
  Effect.gen(function* () {
    // A million copies, more than the 932,067 rows one buffer takes: every copy hidden at scale 0
    // but the first, at the left, and the last, at the right, each glowing its own color.
    const count = 1_000_000
    const positions = new Float32Array(count * 3)
    const scales = new Float32Array(count)
    const glow = new Float32Array(count * 3)
    positions.set([-1.5, 0, 0], 0)
    positions.set([1.5, 0, 0], (count - 1) * 3)
    scales[0] = 1
    scales[count - 1] = 1
    glow.set([0, 1, 0], 0)
    glow.set([1, 0, 0], (count - 1) * 3)
    const Glow = Space.shader("ManyGlow", {
      params: Schema.Struct({}),
      attributes: { glow: { step: "instance", size: 3 } },
      surface: "surface.emission = attributes.glow;",
    })
    const flat = h.world
      .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
      .environment({ background: "black" })
    const image = yield* draw(() =>
      flat.children(
        h.instances
          .placements({ position: positions, scale: scales })
          .children(h.box.scale(0.8).material({ color: "black", unlit: true }).material(Glow.with({}, { glow }))),
      ),
    )
    expect(image.at(28, 48)).toEqual([0, 255, 0])
    expect(image.at(100, 48)).toEqual([255, 0, 0])
    expect(image.at(64, 48)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws nothing for no copies, between frames that have some", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const grove = Grove.with({ time: 0 }, { count: age === 0.5 ? 0 : 12 })
      return world.children(h.instances.placements({ position: grove.position }).children(...tree))
    })
    const { look } = yield* skiaOver(film.assets)
    const at = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
    const before = yield* at(0)
    const empty = yield* at(12)
    expect(new Set(Array.from(empty.pixels)).size).toBeLessThanOrEqual(2)
    expect((yield* at(18)).pixels).toEqual(before.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect("inspects copies placed from columns: how many, and where each column comes from", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const grove = Grove.with({ time: age }, { count: 12 })
      return world.children(
        h.instances
          .placements({ position: grove.position, rotation: grove.rotation, tint: columns.tint })
          .children(...tree),
      )
    })
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.spatialBatches ?? [])).toEqual([
      {
        at: "things[0]",
        copies: 12,
        placed: {
          position: "Grove.position",
          rotation: "Grove.rotation",
          tint: "array",
          low: [-1.5, 0, -1],
          high: [1.5, 0, 1],
        },
      },
    ])
    expect(layout.flatMap((item) => item.computes ?? []).map(({ program, count }) => [program, count])).toEqual([
      ["Grove", 12],
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("refuses copies from columns that don't fit, naming the view and what to change", () =>
  Effect.gen(function* () {
    const Loose = Space.compute("LooseCopies", {
      params: Schema.Struct({}),
      outputs: { position: { size: 3 }, scale: { size: 1 } },
      wgsl: "output.position = vec3f(0.0); output.scale = 1.0;",
    })
    const grove = Grove.with({ time: 0 }, { count: 12 })
    const box = h.box.material({ color: "white" })
    const wrong: ReadonlyArray<readonly [() => Space.Picture, string]> = [
      [
        () => world.children(h.instances.placements({ position: Loose.with({}, { count: 2 }).position }).children(box)),
        "LooseCopies.position places the copies on the GPU: declare outputs.position.bounds",
      ],
      [
        () =>
          world.children(
            h.instances
              .placements({ position: grove.position, scale: Loose.with({}, { count: 12 }).scale })
              .children(box),
          ),
        "LooseCopies.scale sizes the copies on the GPU: declare outputs.scale.bounds",
      ],
      [
        () =>
          world.children(h.instances.placements({ position: grove.position, tint: new Float32Array(9) }).children(box)),
        "tint holds 9 numbers for 12 copies",
      ],
      [
        () =>
          world.children(
            h.instances.placements({ position: new Float32Array(6), scale: new Float32Array([1, -1]) }).children(box),
          ),
        "scale[1] is -1: a scale is 0 or more",
      ],
      [
        () =>
          world.children(
            h.instances
              .placements({ position: grove.position })
              .children(h.pointLight.position([0, 1, 0]).style({ color: "white", range: 2 })),
          ),
        "A lamp among copies placed on the GPU from columns",
      ],
    ]
    for (const [scene, message] of wrong) {
      const film = yield* prepare(() => scene())
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(String(failure.message)).toContain(message)
      expect(JSON.stringify(failure)).toContain('"view":"Grove')
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("allows a target on the batch but refuses targets that depend on each GPU copy", () =>
  Effect.gen(function* () {
    const target: Space.Vec3 = [10, 0, 0]
    const batch = h.instances.placements({ position: columns.position })
    const box = h.box.scale([0.1, 0.1, 0.5]).material({ color: "white" })
    const byColumns = yield* draw(() => world.children(batch.target(target).children(box)))
    const byRows = yield* draw(() =>
      world.children(
        h.instances
          .target(target)
          .placements(grid.map(({ position }) => ({ position })))
          .children(box),
      ),
    )
    expect(compare(byColumns.pixels, byRows.pixels).largest).toBeLessThanOrEqual(2)

    const cases = [
      [box.target(target), ".things[0].target"],
      [h.group.target(target).children(box), ".things[0].target"],
      [h.instances.placements([{}, { target }]).children(box), ".placements[1].target"],
      [
        h.instances.variants({ one: box.target(target) }).placements([{ variant: "one" }]),
        ".variants[0].things[0].target",
      ],
    ] as const
    for (const [child, path] of cases) {
      const failure = yield* Effect.flip(draw(() => world.children(batch.children(child))))
      expect(String(failure.message) + JSON.stringify(failure)).toContain(path + " needs each copy's world position")
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("refuses what needs each copy's place on the CPU, saying what to change", () =>
  Effect.gen(function* () {
    const grove = () => Grove.with({ time: 0 }, { count: 12 }).position
    const wrong: ReadonlyArray<readonly [() => Space.Picture, string]> = [
      [
        () =>
          world.children(
            h.instances.placements({ position: grove() }).children(h.box.material({ color: "white", opacity: 0.5 })),
          ),
        "copies placed on the GPU can't be sorted back to front",
      ],
      [
        () =>
          world.children(h.instances.placements({ position: grove() }).children(h.sprite.material({ color: "white" }))),
        "is h.sprite, which faces the camera from where each copy is",
      ],
      [
        () =>
          world.children(
            h.instances
              .placements({ position: grove() })
              .reflections("surroundings")
              .children(h.sphere.material({ metalness: 1, roughness: 0 })),
          ),
        "sees what's round each copy",
      ],
      [
        () =>
          world.children(
            h.instances
              .placements({ position: grove() })
              .children(h.instances.placements({ position: new Float32Array(3) }).children(h.box)),
          ),
        "places copies on the GPU within copies placed on the GPU",
      ],
    ]
    for (const [scene, message] of wrong) {
      const failure = yield* Effect.flip(draw(scene))
      expect(String(failure.message) + JSON.stringify(failure)).toContain(message)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose computed copies have a negative scale, saying how many", () =>
  Effect.gen(function* () {
    const Flip = Space.compute("Flip", {
      params: Schema.Struct({}),
      outputs: {
        position: { size: 3, bounds: { low: [-2, 0, 0], high: [2, 0, 0] } },
        scale: { size: 3, bounds: { low: [-1, -1, -1], high: [1, 1, 1] } },
      },
      wgsl: `
        output.position = vec3f(f32(input.index) - 1.0, 0.0, 0.0);
        output.scale = vec3f(select(1.0, -1.0, input.index == 0u), 1.0, 1.0);`,
    })
    const failure = yield* Effect.flip(
      draw(() => {
        const flip = Flip.with({}, { count: 3 })
        return world.children(h.instances.placements({ position: flip.position, scale: flip.scale }).children(h.box))
      }),
    )
    expect(String(failure.message) + JSON.stringify(failure)).toContain("1 of 3 copies have a scale below 0")
  }).pipe(Effect.provide(services)),
)

it("refuses at the type level columns of the wrong size, and columns for named variants", () => {
  const grove = Grove.with({ time: 0 }, { count: 12 })
  const box = h.box
  // @ts-expect-error a position takes three numbers a copy, and a scale gives one
  h.instances.placements({ position: grove.scale }).children(box)
  // @ts-expect-error a tint takes three numbers a copy
  h.instances.placements({ position: grove.position, tint: grove.scale }).children(box)
  // @ts-expect-error every copy from columns is the same children: variants take rows
  h.instances.variants({ open: box, closed: box }).placements({ position: grove.position })
  // @ts-expect-error a position is required
  h.instances.placements({ rotation: grove.rotation }).children(box)
  // @ts-expect-error a key that isn't a column of a copy, as a misspelled one, is refused
  h.instances.placements({ position: grove.position, rotaton: grove.rotation }).children(box)
  const Bend = Space.compute("BendCopies", {
    params: Schema.Struct({}),
    outputs: { position: { size: 3, bounds: { low: [0, 0, 0], high: [0, 0, 0] } }, bend: { size: 1 } },
    wgsl: "output.position = vec3f(0.0); output.bend = 0.0;",
  })
  // @ts-expect-error a run with an output that isn't a column of a copy can't be given whole
  h.instances.placements(Bend.with({}, { count: 2 })).children(box)
  // A run whose outputs are named as a row's fields is given whole.
  h.instances.placements(grove).children(box)
  // A scale is one number a copy, or three.
  h.instances.placements({ position: grove.position, scale: grove.scale }).children(box)
  h.instances.placements({ position: grove.position, scale: grove.position }).children(box)
  expect(grove.position.size).toBe(3)
})

// The same grid as a simulation's state, tipping over a quarter turn a second from where it starts.
const Turning = Space.simulation("TurningCopies", {
  params: Schema.Struct({}),
  state: { position: { size: 3, bounds: { low: [-1.5, 0, -1], high: [1.5, 0, 1] } }, rotation: { size: 3 } },
  init: `
    output.position = vec3f(f32(input.index % 4u) - 1.5, 0.0, f32(input.index / 4u) - 1.0);
    output.rotation = vec3f(0.0, 0.0, 0.0);`,
  update: `output.rotation = state.rotation + vec3f(0.0, 0.0, 90.0 * input.seconds);`,
})
const turning = Film.make({
  video: { width: 128, height: 96, fps: 24 },
  defaultFont: Inter,
  timeline: () =>
    Effect.gen(function* () {
      const run = yield* Turning.simulate({}, { count: 12, rate: 48, length: "1 second" })
      const Copies = Space.view({
        name: "Copies",
        reads: { time: Video.Time },
        view: (v) => {
          const state = Space.sample(run, v.reads.time)
          return world.children(
            ground,
            h.instances.placements({ position: state.position, rotation: state.rotation }).children(...tree),
          )
        },
      })
      yield* Film.shot(Video.view({ name: "Shot", view: (v) => v.space(Copies(v, {})) }), { length: "1 second" })
    }),
})

it.effect.skipIf(!spaceReady)("places copies from a simulation's state as the GPU steps it, with no row a copy", () =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(turning)
    const { look } = yield* skiaOver(film.assets)
    const at = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
    // At its start the state is where init put it: the same copies as the grid's arrays.
    const fromArrays = yield* draw(() =>
      world.children(ground, h.instances.placements({ position: columns.position }).children(...tree)),
    )
    const first = yield* at(0)
    expect(compare(first.pixels, fromArrays.pixels).largest).toBeLessThanOrEqual(1)
    // The copies turn as the steps go, and a frame is the same drawn after others or again.
    const later = yield* at(12)
    expect(later.pixels).not.toEqual(first.pixels)
    expect((yield* at(0)).pixels).toEqual(first.pixels)
    expect((yield* at(12)).pixels).toEqual(later.pixels)
    // The world holds the copies' columns, not a row a copy: two template parts and the ground.
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(12))
    expect(layout.flatMap((item) => item.spatialBatches ?? [])).toEqual([
      {
        at: "things[1]",
        copies: 12,
        placed: {
          position: "TurningCopies.position",
          rotation: "TurningCopies.rotation",
          low: [-1.5, 0, -1],
          high: [1.5, 0, 1],
        },
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("names a simulation's state when a field that places copies has no bounds", () =>
  Effect.gen(function* () {
    const Loose = Space.simulation("LooseState", {
      params: Schema.Struct({}),
      state: { position: { size: 3 } },
      init: "output.position = vec3f(0.0);",
      update: "output.position = state.position;",
    })
    const film = Film.make({
      video: { width: 16, height: 16, fps: 24 },
      defaultFont: Inter,
      timeline: () =>
        Effect.gen(function* () {
          const run = yield* Loose.simulate({}, { count: 2, rate: 24, length: "1 second" })
          const Copies = Space.view({
            name: "Loose",
            reads: { time: Video.Time },
            view: (v) =>
              world.children(
                h.instances.placements({ position: Space.sample(run, v.reads.time).position }).children(h.box),
              ),
          })
          yield* Film.shot(Video.view({ name: "Shot", view: (v) => v.space(Copies(v, {})) }), { length: "1 second" })
        }),
    })
    const prepared = yield* Film.prepare(film)
    const failure = yield* Effect.flip(prepared.sceneAt(Film.FrameIndex.make(0)))
    expect(failure.message).toContain("declare state.position.bounds in its Space.simulation")
  }).pipe(Effect.provide(services)),
)

// A tree near, a blue box far: each copy's level by how tall the picture is where it stands.
const leveled = () =>
  h.detail.levels([
    { pictureHeight: 18, children: tree },
    { children: h.box.position([0, 0.5, 0]).material({ color: "#0000FF", unlit: true }) },
  ])
const untinted = grid.map(({ position, rotation, scale }) => ({ position, rotation, scale }))

it.effect.skipIf(!spaceReady)("chooses each copy's level on the GPU as rows choose it on the CPU", () =>
  Effect.gen(function* () {
    const { position, rotation, scale } = columns
    // Ten levels, each a box a shade bluer, nested in a group, and levels inside a level: as many
    // as a film writes, as rows take them.
    const shade = (i: number) =>
      h.box.position([0, 0.5, 0]).material({ color: `#0000${(0x60 + i * 0x10).toString(16)}`, unlit: true })
    const shades = () =>
      h.detail.levels([
        ...Array.from({ length: 9 }, (_, i) => ({ pictureHeight: 10 + i * 2, children: shade(i) })),
        { children: shade(9) },
      ])
    const nested = () => h.detail.levels([{ pictureHeight: 30, children: leveled() }, { children: shades() }])
    for (const inner of [leveled, () => h.group.position([0, 0.1, 0]).children(leveled()), nested]) {
      const byRows = yield* draw(() => world.children(ground, h.instances.placements(untinted).children(inner())))
      const byColumns = yield* draw(() =>
        world.children(ground, h.instances.placements({ position, rotation, scale }).children(inner())),
      )
      const { largest, differ } = compare(byColumns.pixels, byRows.pixels)
      expect(largest).toBeLessThanOrEqual(2)
      expect(differ).toBeLessThan(byRows.pixels.length / 200)
      // Both levels were drawn: the far copies' blue boxes and the near ones' lit trees.
      let boxes = 0
      let trees = 0
      for (let i = 0; i < byColumns.pixels.length; i += 4) {
        const [r = 0, g = 0, b = 0] = [byColumns.pixels[i], byColumns.pixels[i + 1], byColumns.pixels[i + 2]]
        if (b > 200 && r < 40 && g < 40) boxes++
        else if (r > 150 && g > 150 && b > 150) trees++
      }
      expect(boxes).toBeGreaterThan(20)
      expect(trees).toBeGreaterThan(20)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("counts each copy's level from the arrays the film holds, as rows count", () =>
  Effect.gen(function* () {
    const { position, rotation, scale } = columns
    const inspect = (copies: ReturnType<typeof h.instances.placements>) =>
      Effect.gen(function* () {
        const film = yield* prepare(() => world.children(copies.children(leveled())))
        const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
        return layout.flatMap((node) => node.details ?? [])
      })
    const byRows = yield* inspect(h.instances.placements(untinted))
    const byColumns = yield* inspect(h.instances.placements({ position, rotation, scale }))
    const [detail] = byColumns
    const [row] = byRows
    if (detail?.chosen !== "counted" || row?.chosen !== "counted") {
      return yield* Effect.die("Expected copies counted one by one")
    }
    // The same levels, and the same heights but for the columns' single precision.
    expect(detail.views.map(({ drawn, none }) => ({ drawn, none }))).toEqual(
      row.views.map(({ drawn, none }) => ({ drawn, none })),
    )
    expect(detail.views[0]?.pictureHeight?.least).toBeCloseTo(row.views[0]?.pictureHeight?.least ?? 0, 5)
    // Near copies chose the tree, far ones the box.
    expect(detail.views[0]?.drawn.every((count) => count > 0)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("tells which levels copies the GPU places may draw, within the bounds their run declares", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() => {
      const grove = Grove.with({ time: 0 }, { count: 12 })
      return world.children(h.instances.placements({ position: grove.position }).children(leveled()))
    })
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const [detail] = layout.flatMap((node) => node.details ?? [])
    if (detail?.chosen !== "within bounds") return yield* Effect.die("Expected levels chosen within bounds")
    expect(detail.copies).toBe(12)
    // Unscaled copies in the grid's box: at each corner the picture is 2 · depth · tan 20° tall, the
    // depth along the camera's line from its eye to the origin; all under 18, so the tree alone.
    const eye = [3, 4, 6] as const
    const length = Math.hypot(...eye)
    const depth = (x: number, z: number) => -((x - eye[0]) * eye[0] - eye[1] * eye[1] + (z - eye[2]) * eye[2]) / length
    const tall = [-1.5, 1.5].flatMap((x) => [-1, 1].map((z) => 2 * depth(x, z) * Math.tan((20 * Math.PI) / 180)))
    expect(detail.views).toEqual([
      {
        possible: [0],
        none: false,
        pictureHeight: { least: expect.closeTo(Math.min(...tall), 6), most: expect.closeTo(Math.max(...tall), 6) },
      },
    ])
    // Bounds round the camera's eye: a copy may stand right by it, its picture as short as can be.
    const around = yield* prepare(() => {
      const grove = Grove.with({ time: 0 }, { count: 12 })
      return world.children(
        h.group.position([3, 4, 6]).children(h.instances.placements({ position: grove.position }).children(leveled())),
      )
    })
    const [near] = (yield* Movie.inspect(around, Film.FrameIndex.make(0))).layout.flatMap((node) => node.details ?? [])
    if (near?.chosen !== "within bounds") return yield* Effect.die("Expected levels chosen within bounds")
    expect(near.views[0]?.pictureHeight?.least).toBe(0)
    expect(near.views[0]?.possible[0]).toBe(0)
    // Scaled by the run, a copy may shrink to nothing: every level from the nearest on may draw.
    const scaled = yield* prepare(() => {
      const grove = Grove.with({ time: 0 }, { count: 12 })
      return world.children(
        h.instances.placements({ position: grove.position, scale: grove.scale }).children(leveled()),
      )
    })
    const [shrinking] = (yield* Movie.inspect(scaled, Film.FrameIndex.make(0))).layout.flatMap(
      (node) => node.details ?? [],
    )
    if (shrinking?.chosen !== "within bounds") return yield* Effect.die("Expected levels chosen within bounds")
    expect(shrinking.views[0]?.possible).toEqual([0, 1])
    expect(shrinking.views[0]?.pictureHeight?.most).toBeUndefined()
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lets a pass choose each copy's level from its own camera, as rows do", () =>
  Effect.gen(function* () {
    const show = Space.shader("Show", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    const fine = h.sphere.scale(0.8).material({ color: "#FF0000", unlit: true })
    const coarse = h.box.scale(0.8).material({ color: "#0000FF", unlit: true })
    const spots = [-1.2, 0, 1.2]
    const Monitor = (placed: "rows" | "columns") =>
      Space.view({
        name: "Monitor",
        view: (h) => {
          // The pass sees the copies through a picture 12 tall, 15 in their units: each chooses its
          // box, where the camera, 6 away, sees them through one about 5 tall and draws their balls.
          const wide = Space.pass("Wide", {
            camera: { position: [0, 0, 50], projection: { kind: "orthographic", height: 12 } },
          })
          const levels = h.detail.levels([{ pictureHeight: 10, children: fine }, { children: coarse }])
          const copies =
            placed === "rows"
              ? h.instances.placements(spots.map((x) => ({ position: [x, 0, 0] as const }))).children(levels)
              : h.instances
                  .placements({ position: Float32Array.from(spots.flatMap((x) => [x, 0, 0])) })
                  .children(levels)
          return h.world
            .camera({ position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } })
            .environment({ background: "black" })
            .children(
              copies,
              h.plane
                .geometry({ width: 0.8, height: 0.8 })
                // In front of the middle copy: it shows the pass's picture where the copy is.
                .position([0, 0, 2])
                .material({ unlit: true })
                .material(show.with({}, { feed: wide.color })),
            )
        },
      })
    const look = (placed: "rows" | "columns") =>
      Effect.gen(function* () {
        const Part = Monitor(placed)
        const Shot = Video.view({ name: "Shot", view: (v) => v.space(Part(v, {})) })
        const film = yield* Film.prepare(
          Film.make({
            video: { width: 96, height: 96, fps: 24 },
            defaultFont: Inter,
            timeline: () => Film.shot(Shot, { length: "1 second" }),
          }),
        )
        const { look } = yield* skiaOver(film.assets)
        return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      })
    const byRows = yield* look("rows")
    const byColumns = yield* look("columns")
    expect(compare(byColumns.pixels, byRows.pixels).largest).toBeLessThanOrEqual(2)
    // The camera drew the red balls; the screen shows the blue boxes the pass chose.
    const colors = (pixels: Uint8Array) => {
      let reds = 0
      let blues = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if ((pixels[i] ?? 0) > 200 && (pixels[i + 2] ?? 0) < 50) reds++
        if ((pixels[i + 2] ?? 0) > 200 && (pixels[i] ?? 0) < 50) blues++
      }
      return { reds, blues }
    }
    const seen = colors(byColumns.pixels)
    expect(seen.reds).toBeGreaterThan(100)
    expect(seen.blues).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws copies from columns inside a level only in the views that chose it", () =>
  Effect.gen(function* () {
    const flat = (color: string) => h.box.scale(0.6).material({ color, unlit: true })
    const scene = (height: number) => () =>
      h.world
        .camera({ position: [0, 0, 10], target: [0, 0, 0], projection: { kind: "orthographic", height } })
        .environment({ background: "black" })
        .children(
          h.detail.levels([
            {
              pictureHeight: 8,
              children: h.instances.placements({ position: columns.position }).children(flat("red")),
            },
            { children: h.instances.placements({ position: columns.position }).children(flat("blue")) },
          ]),
        )
    const near = yield* draw(scene(4))
    const far = yield* draw(scene(16))
    // Each view draws every copy of the level it chose, and none of the other's.
    const colors = (pixels: Uint8Array) => {
      let reds = 0
      let blues = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if ((pixels[i] ?? 0) > 200 && (pixels[i + 2] ?? 0) < 50) reds++
        if ((pixels[i + 2] ?? 0) > 200 && (pixels[i] ?? 0) < 50) blues++
      }
      return { reds, blues }
    }
    expect(colors(near.pixels).blues).toBe(0)
    expect(colors(near.pixels).reds).toBeGreaterThan(0)
    expect(colors(far.pixels).reds).toBe(0)
    expect(colors(far.pixels).blues).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)
