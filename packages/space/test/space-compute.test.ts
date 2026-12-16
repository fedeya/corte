import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture, fps = 24) => {
  const Shot = Video.view({ name: "Swarm", reads: { time: Video.Time }, view: (v) => v.space(scene(v.reads.time.age)) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

// Two points, red at x = -1 and blue at x = 1, worked out on the GPU from their index.
const Pair = Space.compute("Pair", {
  params: Schema.Struct({ spread: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: ({ spread }) => ({ low: [-spread, 0, 0], high: [spread, 0, 0] }) },
    color: { size: 3 },
  },
  wgsl: Space.wgsl`
    let side = f32(input.index) * 2.0 - 1.0;
    output.position = vec3f(side * params.spread, 0.0, 0.0);
    output.color = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), input.index == 1u);`,
})

// A ring of points turning with time, each at an angle drawn from its index and the seed.
const Ring = Space.compute("Ring", {
  params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-1.5, -1.5, 0], high: [1.5, 1.5, 0] } },
    opacity: { size: 1, bounds: { low: [0], high: [1] } },
  },
  wgsl: Space.wgsl`
    let a = random(input.index, u32(params.seed)) * 6.2831853 + params.time;
    output.position = vec3f(cos(a) * 1.5, sin(a) * 1.5, 0.0);
    output.opacity = random(input.index, u32(params.seed) + 1u);`,
})

it.effect("inspects each run once, with what it reads, writes and promises", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() => {
      const pair = Pair.with({ spread: 1, count: 2 })
      return world.children(
        h.points.geometry({ positions: pair.position, colors: pair.color, diameter: 0.6 }),
        h.points.geometry({ positions: pair.position, diameter: 0.2 }),
      )
    })
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([
      {
        kind: "points",
        count: 2,
        low: [-1, 0, 0],
        high: [1, 0, 0],
        packed: { positions: "Pair.position", colors: "Pair.color" },
      },
      { kind: "points", count: 2, packed: { positions: "Pair.position" } },
    ])
    expect(layout.flatMap((item) => item.computes ?? [])).toEqual([
      {
        program: "Pair",
        count: 2,
        params: { spread: 1 },
        attributes: [],
        outputs: [
          { name: "position", size: 3, bytes: 24, bounds: { low: [-1, 0, 0], high: [1, 0, 0] } },
          { name: "color", size: 3, bytes: 24 },
        ],
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the sign of zero when an input buffer changes in place", () =>
  Effect.gen(function* () {
    const Signed = Space.compute("Signed", {
      attributes: { sample: { size: 1 } },
      outputs: { position: { size: 3, bounds: { low: [-1, 0, 0], high: [1, 0, 0] } } },
      wgsl: Space.wgsl`let negative = bitcast<u32>(attributes.sample) == 0x80000000u;
        output.position = vec3f(select(1.0, -1.0, negative), 0.0, 0.0);`,
    })
    const sample = new Float32Array(1)
    const film = yield* prepare((age) => {
      sample[0] = age === 0 ? -0 : 0
      const { position } = Signed.with({ sample })
      return world.children(h.points.geometry({ positions: position, diameter: 0.6 }).material({ unlit: true }))
    })
    const { look } = yield* skiaOver(film.assets)
    for (const index of [0, 12, 0]) {
      const frame = yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))
      expect(frame.at(index === 0 ? 24 : 72, 48)).toEqual([255, 255, 255])
    }
  }).pipe(Effect.provide(services)),
)

const changingCount = (age: number) => {
  const pair = Pair.with({ spread: 1, count: age === 0.5 ? 0 : 2 })
  return world.children(
    h.points.geometry({ positions: pair.position, colors: pair.color, diameter: 0.6 }).material({ unlit: true }),
  )
}

it.effect("inspects a computed cloud when its population drops to zero", () =>
  Effect.gen(function* () {
    const film = yield* prepare(changingCount)
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(12))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([{ kind: "points", count: 0 }])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws an empty computed cloud between two populated frames", () =>
  Effect.gen(function* () {
    const film = yield* prepare(changingCount)
    const { look } = yield* skiaOver(film.assets)
    const draw = (frame: number) => film.sceneAt(Film.FrameIndex.make(frame)).pipe(Effect.flatMap(look))
    const before = yield* draw(0)
    expect(before.at(24, 48)).toEqual([255, 0, 0])
    const empty = yield* draw(12)
    expect(empty.at(24, 48)).toEqual([0, 0, 0])
    expect(empty.at(72, 48)).toEqual([0, 0, 0])
    const after = yield* draw(18)
    expect(after.pixels).toEqual(before.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a computed cloud as the same cloud from arrays", () =>
  Effect.gen(function* () {
    const arrays = h.points
      .geometry({
        positions: new Float32Array([-1, 0, 0, 1, 0, 0]),
        colors: new Float32Array([1, 0, 0, 0, 0, 1]),
        diameter: 0.6,
      })
      .material({ unlit: true })
    const pair = Pair.with({ spread: 1, count: 2 })
    const computed = h.points
      .geometry({ positions: pair.position, colors: pair.color, diameter: 0.6 })
      .material({ unlit: true })
    const box = h.box.position([1, 0, 1]).scale(0.3).material({ color: "lime", unlit: true })
    const draw = (scene: Space.Picture) =>
      Effect.gen(function* () {
        const film = yield* prepare(() => scene)
        const { look } = yield* skiaOver(film.assets)
        return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      })
    const expected = yield* draw(world.children(arrays, box))
    const image = yield* draw(world.children(computed, box))
    expect(image.pixels).toEqual(expected.pixels)
    expect(image.at(24, 48)).toEqual([255, 0, 0])
    expect(image.at(72, 48)).toEqual([0, 255, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a changing computed cloud the same in sequence, out of order and again", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const ring = Ring.with({ time: age, seed: 7, count: 20_000 })
      return world.children(
        h.points
          .geometry({ positions: ring.position, opacities: ring.opacity, diameter: 0.04 })
          .material({ unlit: true }),
      )
    })
    const { look } = yield* skiaOver(film.assets)
    const draw = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
    const order = [0, 5, 11, 17, 23]
    const sequential = []
    for (const i of order) sequential.push((yield* draw(i)).pixels)
    const shuffled = [17, 0, 23, 5, 11]
    for (const i of shuffled) expect((yield* draw(i)).pixels).toEqual(sequential[order.indexOf(i)])
    expect(sequential[0]).not.toEqual(sequential[1])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("moves instanced meshes by a computed attribute and chains runs", () =>
  Effect.gen(function* () {
    // One run places copies along x; a second reads it and lifts each copy, as a shader
    // attribute moves the copy's vertices.
    const Row = Space.compute("Row", {
      outputs: { at: { size: 3, bounds: { low: [-1.5, 0, 0], high: [1.5, 0, 0] } } },
      wgsl: Space.wgsl`output.at = vec3f(f32(input.index) * 1.5 - 1.5, 0.0, 0.0);`,
    })
    const Lift = Space.compute("Lift", {
      params: Schema.Struct({ height: Schema.Finite }),
      attributes: { at: { size: 3 } },
      outputs: { offset: { size: 3, bounds: ({ height }) => ({ low: [-1.5, 0, 0], high: [1.5, height, 0] }) } },
      wgsl: Space.wgsl`output.offset = attributes.at + vec3f(0.0, params.height * f32(input.index) / 2.0, 0.0);`,
    })
    const Offset = Space.shader("Offset", {
      attributes: { offset: { step: "instance", size: 3 } },
      vertex: {
        maxDisplacement: (_, { offset }) => Math.max(...offset.map(Math.abs)),
        wgsl: Space.wgsl`vertex.position += attributes.offset;`,
      },
    })
    const row = Row.with({ count: 3 })
    const lifted = Lift.with({ height: 1, at: row.at })
    const copies = h.instances
      .placements([{}, {}, {}])
      .children(h.box.material({ color: "white", unlit: true }).material(Offset.with({ offset: lifted.offset })))
    const film = yield* prepare(() => world.children(copies))
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    // 24 pixels a unit: unit boxes moved in their own units to (-1.5, 0), (0, 0.5) and (1.5, 1).
    expect(image.at(12, 48)).toEqual([255, 255, 255])
    expect(image.at(48, 36)).toEqual([255, 255, 255])
    expect(image.at(84, 24)).toEqual([255, 255, 255])
    expect(image.at(84, 48)).toEqual([0, 0, 0])
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(
      layout.flatMap((item) => item.computes ?? []).map(({ program, attributes }) => [program, attributes]),
    ).toEqual([
      ["Row", []],
      ["Lift", [{ name: "at", from: "Row.at", bytes: 0 }]],
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reads arrays beside computed columns and uploads them only when they change", () =>
  Effect.gen(function* () {
    const Spread = Space.compute("Spread", {
      params: Schema.Struct({ scale: Schema.Finite }),
      attributes: { home: { size: 3 } },
      outputs: { position: { size: 3, bounds: ({ scale }) => ({ low: [-scale, 0, 0], high: [scale, 0, 0] }) } },
      wgsl: Space.wgsl`output.position = attributes.home * params.scale;`,
    })
    const home = new Float32Array([-1, 0, 0, 1, 0, 0])
    const colors = new Float32Array([1, 0, 0, 0, 0, 1])
    const film = yield* prepare(() => {
      const spread = Spread.with({ scale: 1, home })
      return world.children(
        h.points.geometry({ positions: spread.position, colors, diameter: 0.6 }).material({ unlit: true }),
      )
    })
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(24, 48)).toEqual([255, 0, 0])
    expect(image.at(72, 48)).toEqual([0, 0, 255])
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([
      { packed: { positions: "Spread.position", colors: "array" } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("applies the rounding allowance once when checking a standalone output", () =>
  Effect.gen(function* () {
    const Edge = Space.compute("Edge", {
      params: Schema.Struct({ offset: Schema.Finite }),
      outputs: { position: { size: 3, bounds: { low: [-1, 0, 0], high: [1, 0, 0] } } },
      wgsl: Space.wgsl`output.position = vec3f(1.0 + params.offset, 0.0, 0.0);`,
    })
    const film = yield* prepare((age) => {
      const { position } = Edge.with({ count: 1, offset: age === 0 ? 0.000005 : 0.000015 })
      return world.children(h.points.geometry({ positions: position, diameter: 0.2 }))
    })
    const { look } = yield* skiaOver(film.assets)
    yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const failure = yield* Effect.flip(look(yield* film.sceneAt(Film.FrameIndex.make(1))))
    expect(failure.message).toContain("Edge: 1 of 1 elements wrote a position outside")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fails a frame whose outputs aren't finite or leave their bounds, saying which", () =>
  Effect.gen(function* () {
    const Wild = Space.compute("Wild", {
      params: Schema.Struct({ spread: Schema.Finite, shade: Schema.Finite }),
      outputs: { position: { size: 3, bounds: { low: [-1, -1, -1], high: [1, 1, 1] } }, color: { size: 3 } },
      wgsl: Space.wgsl`
        output.position = vec3f(f32(input.index) * params.spread, 0.0, 0.0);
        output.color = vec3f(1.0 / (params.shade - 2.0));`,
    })
    const cases = [
      [1 / 3, 1, "Wild: 6 of 10 elements wrote a position outside the bounds the program declares for it"],
      [0, 2, "Wild: 10 of 10 elements wrote a color that isn't a finite number"],
      [0, 1, "10 of 10 points have a color below 0"],
    ] as const
    for (const [spread, shade, message] of cases) {
      const film = yield* prepare(() => {
        const wild = Wild.with({ spread, shade, count: 10 })
        return world.children(h.points.geometry({ positions: wild.position, colors: wild.color, diameter: 0.1 }))
      })
      const { look } = yield* skiaOver(film.assets)
      const failure = yield* Effect.flip(film.sceneAt(Film.FrameIndex.make(0)).pipe(Effect.flatMap(look)))
      expect(String(failure.message) + JSON.stringify(failure)).toContain(message)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("refuses runs and clouds that don't fit, naming the view and what to give", () =>
  Effect.gen(function* () {
    const Loose = Space.compute("Loose", {
      attributes: { home: { size: 3 } },
      outputs: { position: { size: 3 }, size: { size: 1 } },
      wgsl: Space.wgsl`output.position = attributes.home;`,
    })
    const bounded = Pair.with({ spread: 1, count: 2 })
    const wrong: ReadonlyArray<readonly [() => ReturnType<typeof h.points.geometry>, string]> = [
      [
        () => {
          const loose = Loose.with({ home: new Float32Array(6), count: 2 })
          return h.points.geometry({ positions: loose.position })
        },
        "Loose.position places the points on the GPU: declare outputs.position.bounds",
      ],
      [
        () => {
          const loose = Loose.with({ home: new Float32Array(6), count: 2 })
          return h.points.geometry({ positions: bounded.position, diameters: loose.size })
        },
        "Loose.size sizes the points on the GPU: declare outputs.size.bounds",
      ],
      [
        () => h.points.geometry({ positions: Loose.with({ home: new Float32Array(5), count: 2 }).position }),
        "attributes.home holds 5 numbers for 2 elements: give 3 an element",
      ],
      [
        () => h.points.geometry({ positions: bounded.position, colors: new Float32Array(9) }),
        "colors has 3 points and the cloud's other columns 2",
      ],
      [
        () => h.points.geometry({ positions: Pair.with({ spread: 1, count: 1.5 }).position }),
        "count is 1.5: give a whole number of elements",
      ],
    ]
    for (const [scene, message] of wrong) {
      const film = yield* prepare(() => world.children(scene()))
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(String(failure.message)).toContain(message)
      expect(JSON.stringify(failure)).toContain('"view":"Swarm')
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("names the line of a mistake in a compute block", () =>
  Effect.gen(function* () {
    const Broken = Space.compute("Broken", {
      outputs: { position: { size: 3, bounds: { low: [0, 0, 0], high: [0, 0, 0] } } },
      wgsl: Space.wgsl`let fine = 1.0;
output.position = vec3f(fine, missing, 0.0);`,
    })
    const film = yield* prepare(() =>
      world.children(h.points.geometry({ positions: Broken.with({ count: 4 }).position })),
    )
    const { look } = yield* skiaOver(film.assets)
    const failure = yield* Effect.flip(film.sceneAt(Film.FrameIndex.make(0)).pipe(Effect.flatMap(look)))
    expect(JSON.stringify(failure)).toContain("Broken compute line 2")
  }).pipe(Effect.provide(services)),
)

it("refuses at the type level an output of the wrong size and an attribute named count", () => {
  const ring = Ring.with({ time: 0, seed: 1, count: 4 })
  // @ts-expect-error a cloud's positions take three numbers an element, and opacity gives one
  h.points.geometry({ positions: ring.opacity })
  const reserved = { count: { size: 1 } } as const
  const short = { a: { size: 3, bounds: { low: [0], high: [1] } } } as const
  // @ts-expect-error count is how many elements a run has
  Space.compute("Bad", { attributes: reserved, outputs: { a: { size: 1 } }, wgsl: Space.wgsl`` })
  const Bend = Space.shader("Bend", {
    attributes: { bend: { step: "vertex", size: 3 } },
    vertex: { maxDisplacement: () => 1, wgsl: Space.wgsl`vertex.position += attributes.bend;` },
  })
  // @ts-expect-error a run computes copies, not a mesh's vertices
  Bend.with({ bend: ring.position })
  // @ts-expect-error a run without attributes says how many elements it has
  Ring.with({ time: 0, seed: 1 })
  // @ts-expect-error bounds give as many numbers as the output has components
  Space.compute("Short", { outputs: short, wgsl: Space.wgsl`` })
  expect(ring.position.size).toBe(3)
})

const feedInput = Space.input.pass("feed", "color")
it.effect.skipIf(!spaceReady)("gives a camera pass and a shadow map the columns the main view reads", () =>
  Effect.gen(function* () {
    // The same scene twice: a card slid by an instance attribute from an array, then from a run.
    const Shift = Space.compute("Shift", {
      params: Schema.Struct({ by: Schema.Finite }),
      // Bounds as tight as the array's numbers, so both fit the sun's shadow map alike.
      outputs: { shift: { size: 1, bounds: ({ by }) => ({ low: [by], high: [by] }) } },
      wgsl: Space.wgsl`output.shift = params.by;`,
    })
    const Slide = Space.shader("Slide", {
      attributes: { shift: { step: "instance", size: 1 } },
      vertex: {
        maxDisplacement: (_, { shift }) => Math.max(...shift.map(Math.abs)),
        wgsl: Space.wgsl`vertex.position.x += attributes.shift;`,
      },
    })
    const side = Space.pass("Side", { camera: { ...camera, position: [5, 0, 1] } })
    const Copy = Space.shader("CopySide", {
      surface: Space.wgsl`surface.emission = ${feedInput.sample}(input.screenUV).rgb;`,
    })
    const scene = (shift: Float32Array | Space.Computed<1>) =>
      world.environment({ light: { direction: [0, 1, 1], ambient: 0.12, shadow: { softness: 0.01 } } }).children(
        h.plane.geometry({ width: 4, height: 4 }).shadow(false),
        h.plane.position([0, 0.5, 1.25]).material({ color: "red" }).material(Slide.with({ shift })),
        h.plane
          .geometry({ width: 1, height: 1 })
          .position([-1.4, -1.4, 0.1])
          .material({ unlit: true, color: "black" })
          .material(Copy.with({ feed: side.color })),
      )
    const draw = (picture: Space.Picture, frame: number) =>
      Effect.gen(function* () {
        const film = yield* prepare(() => picture)
        const { look } = yield* skiaOver(film.assets)
        return yield* look(yield* film.sceneAt(Film.FrameIndex.make(frame)))
      })
    for (const by of [0, 0.75]) {
      const fromArray = yield* draw(scene(new Float32Array([by])), 0)
      const fromRun = yield* draw(scene(Shift.with({ by, count: 1 }).shift), 0)
      expect(fromRun.pixels).toEqual(fromArray.pixels)
    }
  }).pipe(Effect.provide(services)),
)
