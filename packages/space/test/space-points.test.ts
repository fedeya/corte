import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Animation, Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { cloud } from "../src/engine/points.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture, fps = 24) => {
  const Shot = Video.view({ name: "Cloud", reads: { time: Video.Time }, view: (v) => v.space(scene(v.reads.time.age)) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

const positions = new Float32Array([-1, 0, 0, 1, 0, 0])
const colors = new Float32Array([1, 0, 0, 0, 0, 1])
const pair = h.points.geometry({ positions, colors, diameter: 0.6 }).material({ unlit: true })

it("reuses the last packed sample without caching every color array for fixed positions", () => {
  const fixed = new Float32Array([0, 0, 0])
  const red = new Float32Array([1, 0, 0])
  const pack = (tint: Float32Array<ArrayBuffer>) => Result.getOrThrow(cloud({ positions: fixed, colors: tint })).buffer
  const initial = pack(red)
  expect(pack(red)).toBe(initial)
  const next = pack(new Float32Array([0, 0, 1]))
  expect(next.data[6]).toBe(1)
  const again = pack(red)
  expect(again).not.toBe(initial)
  expect(again.data).toEqual(initial.data)
  expect(initial.data[4]).toBe(1)
})

it.effect("inspects the count, bytes, rows and box of each cloud", () =>
  Effect.gen(function* () {
    const many = new Float32Array(3 * 9000).map((_, i) => (i % 3 === 0 ? i / 9000 : 0))
    const film = yield* prepare(() =>
      world.children(
        h.instances.placements([{}, {}]).children(pair),
        h.points.geometry({ positions: many, diameter: 0.01 }),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([
      {
        kind: "points",
        shape: "circle",
        count: 2,
        copies: 2,
        diameter: [0.6, 0.6],
        colored: true,
        faded: false,
        low: [-1, 0, 0],
        high: [1, 0, 0],
        bytes: 64,
      },
      { kind: "points", count: 9000, copies: 1, colored: false, diameter: [0.01, 0.01] },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("refuses arrays that don't fit, naming the view and what to give", () =>
  Effect.gen(function* () {
    const wrong = [
      [{ positions: new Float32Array(4), diameter: 1 }, "positions holds 4 numbers: give three a point"],
      [{ positions, colors: new Float32Array(3), diameter: 1 }, "colors holds 3 numbers for 2 points"],
      [{ positions, diameters: new Float32Array([1]) }, "diameters holds 1 numbers for 2 points"],
      [{ positions, opacities: new Float32Array([1, 2]), diameter: 1 }, "opacities[1] is 2"],
      [{ positions: new Float32Array([0, 0, Number.NaN]), diameter: 1 }, "positions[2] is NaN"],
      [{ positions, diameter: 0 }, "give a diameter above 0, in local units"],
    ] as const
    for (const [geometry, message] of wrong) {
      const film = yield* prepare(() => world.children(h.points.geometry(geometry)))
      const failure = yield* Effect.flip(Movie.inspect(film, Film.FrameIndex.make(0)))
      expect(String(failure.message)).toContain("h.points: ")
      expect(String(failure.message)).toContain(message)
      expect(JSON.stringify(failure)).toContain('"view":"Cloud')
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws each point in its color and size, behind nearer solids", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(pair, h.box.position([1, 0, 1]).scale(0.3).material({ color: "lime", unlit: true })),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    // Two discs 0.6 wide, 24 pixels a unit: red on the left, blue hidden under the green box.
    expect(image.at(24, 48)).toEqual([255, 0, 0])
    expect(image.at(72, 48)).toEqual([0, 255, 0])
    expect(image.at(78, 48)).toEqual([0, 0, 255])
    expect(image.at(48, 48)).toEqual([0, 0, 0])
    // A disc is round: the corner of its card is clear.
    expect(image.at(24 + 6, 48 + 6)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("places copies, scales cards with their group and draws more than one row", () =>
  Effect.gen(function* () {
    // 9,000 points take two rows; the last one sits at the far right.
    const count = 9000
    const line = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) line[i * 3] = -1.5 + (3 * i) / (count - 1)
    const strip = h.points.geometry({ positions: line, diameter: 0.1, shape: "square" }).material({ unlit: true })
    const film = yield* prepare(() =>
      world.children(
        h.instances
          .placements([
            { position: [0, 1, 0], tint: "red" },
            { position: [0, -1, 0], tint: "blue", scale: 2 },
          ])
          .children(strip),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(13, 24)).toEqual([255, 0, 0])
    expect(image.at(83, 24)).toEqual([255, 0, 0])
    expect(image.at(48, 27)).toEqual([0, 0, 0])
    // The second copy is twice as large: its cards are 0.2 tall, its line 6 wide and clipped.
    expect(image.at(1, 72)).toEqual([0, 0, 255])
    expect(image.at(48, 73)).toEqual([0, 0, 255])
    expect(image.at(48, 77)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a changing cloud the same in sequence, out of order and again", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) => {
      const count = 200
      const cloud = new Float32Array(count * 3)
      const fade = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        const a = Animation.random(7, i, 0) * Math.PI * 2 + age
        cloud.set([Math.cos(a) * 1.5, Math.sin(a) * 1.5, 0], i * 3)
        fade[i] = Animation.random(7, i, 1)
      }
      return world.children(
        h.points
          .geometry({ positions: cloud, opacities: fade, diameter: 0.12 })
          .material({ color: "white", unlit: true }),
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

it.effect.skipIf(!spaceReady)("draws particle samples as points beside streaked sprites in one film", () =>
  Effect.gen(function* () {
    const spray = Space.particles({ seed: 3, from: [0, 0, 0], velocity: [0, 2, 0], spread: 40 })
    const Spray = Video.view({
      name: "Spray",
      reads: { time: Video.Time },
      view: (v) => {
        const live = Animation.emit(v.reads.time, { during: {}, perSecond: 400, lifetime: "1 second" })
        const flights = spray(live)
        // The same samples, once as a buffer of points and once as streaked sprites.
        const positions = new Float32Array(flights.flatMap(({ position }) => position))
        return v.space(
          h.world
            .camera({ position: [0, 1, 6], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
            .environment({ background: "black" })
            .children(
              h.points
                .geometry({ positions, diameter: 0.05 })
                .position([-1, 0, 0])
                .material({ color: "red", unlit: true }),
              h.instances
                .placements(flights.map(Space.streak("20 millis")))
                .position([1, 0, 0])
                .children(
                  h.sprite.geometry({ shape: "circle", diameter: 0.05 }).material({ color: "blue", unlit: true }),
                ),
            ),
        )
      },
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Spray, { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(12))
    const shapes = layout.flatMap((item) => item.shapes ?? [])
    const cloud = shapes.find((shape) => shape.kind === "points")
    const sprites = shapes.find((shape) => shape.kind === "sprite")
    expect(cloud?.kind === "points" && cloud.count).toBeGreaterThan(100)
    expect(cloud?.kind === "points" && cloud.count).toBe(sprites?.copies)
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(12)))
    let [red, blue] = [0, 0]
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const [r = 0, , b = 0] = image.at(x, y)
        if (r > 128 && x < 48) red++
        if (b > 128 && x >= 48) blue++
      }
    }
    expect(red).toBeGreaterThan(20)
    expect(blue).toBeGreaterThan(20)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows a cloud to a second camera that reads it as a pass", () =>
  Effect.gen(function* () {
    const feed = Space.pass("Side", { camera: { ...camera, position: [5, 0, 0] } })
    const copy = Space.shader("CopyCloud", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    // Seen from the side, the two points stand one behind the other at the middle.
    const film = yield* prepare(() =>
      world.children(
        pair,
        h.plane
          .position([0, 0, 2])
          .geometry({ width: 4, height: 4 })
          .material({ unlit: true })
          .material(copy.with({}, { feed: feed.color })),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const [r = 0, , b = 0] = image.at(48, 48)
    expect(r + b).toBeGreaterThan(200)
    expect(image.at(10, 10)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("holds what its arrays held when it was made, even when a film edits one in place", () =>
  Effect.gen(function* () {
    // One array the view writes into every frame, as an R3F frame loop would.
    const shared = new Float32Array([0, 0, 0, 1, 0, 0])
    const film = yield* prepare((age) => {
      shared[0] = -1 - age
      return world.children(h.points.geometry({ positions: shared, diameter: 0.1 }))
    })
    const low = (frame: number) =>
      Movie.inspect(film, Film.FrameIndex.make(frame)).pipe(
        Effect.map(({ layout }) => layout.flatMap((item) => item.shapes ?? []).find((s) => s.kind === "points")),
        Effect.map((shape) => (shape?.kind === "points" ? shape.low[0] : undefined)),
      )
    expect(yield* low(12)).toBe(-1.5)
    expect(yield* low(0)).toBe(-1)
    expect(yield* low(12)).toBe(-1.5)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps changing colors with each captured shot and its shutter samples", () =>
  Effect.gen(function* () {
    const fixed = new Float32Array([0, 0, 0])
    const Cloud = Space.view({
      name: "ChangingColors",
      reads: { time: Video.Time },
      view: (s) =>
        world.children(
          h.instances
            .placements([{}])
            .children(
              h.points
                .geometry({
                  positions: fixed,
                  colors: new Float32Array(s.reads.time.age < 0.5 ? [1, 0, 0] : [0, 0, 1]),
                })
                .material({ unlit: true }),
            ),
        ),
    })
    const Shot = Video.view({ name: "HeldClouds", view: (v) => v.space(Cloud(v, {})).shutter({ samples: 3, open: 1 }) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const first = yield* film.sceneAt(Film.FrameIndex.make(2))
    const last = yield* film.sceneAt(Film.FrameIndex.make(20))
    const crossing = yield* film.sceneAt(Film.FrameIndex.make(12))
    expect((yield* look(last)).at(48, 48)).toEqual([0, 0, 255])
    expect((yield* look(first)).at(48, 48)).toEqual([255, 0, 0])
    const mixed = (yield* look(crossing)).at(48, 48)
    expect(mixed[0]).toBeGreaterThan(0)
    expect(mixed[2]).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)
