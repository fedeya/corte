import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture) => {
  const Shot = Video.view({
    name: "Facing",
    reads: { time: Video.Time },
    view: (v) => v.space(scene(v.reads.time.age)),
  })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

const side = h.world.camera({ ...camera, position: [5, 0, 0] }).environment({ background: "black" })
const dot = h.sprite.geometry({ shape: "circle", diameter: 1 }).material({ color: "red", unlit: true })
const line = h.ribbon
  .geometry({ width: 0.3, points: [{ position: [0, -1, 0] }, { position: [0, 1, 0] }] })
  .material({ unlit: true, color: "blue" })

it.effect("inspects point populations and complete paths before clipping", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() => world.children(h.instances.placements([{}, {}]).children(dot), line))
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((item) => item.shapes ?? [])).toMatchObject([
      { kind: "sprite", shape: "circle", copies: 2 },
      { kind: "ribbon", points: 2, copies: 1 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("faces an edge-on camera, clips circles, and respects nearer depth", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      side.children(
        dot,
        line.position([0, 0, -1]),
        h.box.position([1, 0, 0]).scale([0.2, 1, 0.15]).material({ color: "blue", unlit: true }),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(48, 48)).toEqual([0, 0, 255])
    expect(image.at(55, 48)).toEqual([255, 0, 0])
    expect(image.at(58, 58)).toEqual([0, 0, 0])
    expect(image.at(72, 60)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "composes sprite roll across nested batches and leaves world rotation on the centers",
  () =>
    Effect.gen(function* () {
      const streak = h.sprite.geometry({ width: 1, height: 0.2 }).roll(15).material({ unlit: true })
      const film = yield* prepare(() =>
        world.children(
          h.instances
            .placements([
              { position: [-1, 0, 0], spriteRoll: 45, tint: "red" },
              { position: [1, 0, 0], spriteRoll: -45, rotation: [0, 0, 90], tint: "blue" },
            ])
            .children(h.instances.placements([{ spriteRoll: 30 }]).children(streak)),
        ),
      )
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      expect(image.at(24, 40)).toEqual([255, 0, 0])
      expect(image.at(32, 48)).toEqual([0, 0, 0])
      expect(image.at(80, 48)).toEqual([0, 0, 255])
      expect(image.at(72, 40)).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "streams width, color and opacity in both seek directions without changing the point count",
  () =>
    Effect.gen(function* () {
      const film = yield* prepare((age) =>
        world.children(
          h.ribbon
            .geometry({
              width: 1,
              points: [
                { position: [-1.5, age * 2, 0], tint: "red", opacity: 0, width: 0 },
                { position: [0, age * 2, 0], tint: "red" },
                { position: [1.5, age * 2, 0], tint: "blue" },
              ],
            })
            .material({ unlit: true }),
        ),
      )
      const { look } = yield* skiaOver(film.assets)
      const draw = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
      const after = yield* draw(12)
      expect(after.at(48, 48)).toEqual([0, 0, 0])
      expect(after.at(48, 24)[0]).toBeGreaterThan(240)
      const first = yield* draw(0)
      expect(first.at(30, 48)[0]).toBeGreaterThan(150)
      expect(first.at(30, 48)[0]).toBeLessThan(220)
      expect(first.at(30, 39)).toEqual([0, 0, 0])
      expect(first.at(74, 48)[2]).toBeGreaterThan(190)
      expect((yield* draw(12)).pixels).toEqual(after.pixels)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("expands the same geometry in the reading camera and a separate side pass", () =>
  Effect.gen(function* () {
    const feed = Space.pass("Side", { camera: { ...camera, position: [5, 0, 0] } })
    const copy = Space.shader("Copy", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    const film = yield* prepare(() =>
      world.children(
        dot,
        line.position([0, 0, 1]),
        h.plane
          .position([0, 0, 2])
          .geometry({ width: 4, height: 4 })
          .material({ unlit: true })
          .material(copy.with({}, { feed: feed.color })),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(48, 48)).toEqual([255, 0, 0])
    expect(image.at(24, 37)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the join unchanged when a moving point pauses at a corner", () =>
  Effect.gen(function* () {
    const film = yield* prepare((age) =>
      world.children(
        h.ribbon
          .geometry({
            width: 0.5,
            points: [
              { position: [-1, 0, 0] },
              { position: [0, 0, 0] },
              ...(age > 0 ? [{ position: [0, 0, 0] as const }, { position: [0, 0, 0] as const }] : []),
              { position: [0, 1, 0] },
            ],
          })
          .material({ unlit: true }),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
    expect((yield* draw(1)).pixels).toEqual((yield* draw(0)).pixels)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fits displaced sprites in the depth range of a side camera", () =>
  Effect.gen(function* () {
    const move = Space.shader("Slide", {
      params: Schema.Struct({}),
      attributes: { slide: { step: "instance", size: 1 } },
      vertex: { maxDisplacement: () => 3, wgsl: "vertex.position.z += attributes.slide;" },
      surface: "surface.color = vec3f(1.0, 0.0, 0.0);",
    })
    const film = yield* prepare(() =>
      side.children(
        h.instances.placements([{ position: [0, -1, 0] }, { position: [0, 1, 0] }]).children(
          h.sprite
            .geometry({ width: 0.2 })
            .material({ unlit: true })
            .material(move.with({}, { slide: [3, -3] })),
        ),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(48, 24)).toEqual([255, 0, 0])
    expect(image.at(48, 72)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows a sprite in the main and reflected views", () =>
  Effect.gen(function* () {
    const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
    const reflected = Space.pass("Floor", { mirror: { placements: [floor] } })
    const copy = Space.shader("Mirror", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    const film = yield* prepare(() =>
      h.world.camera({ ...camera, position: [0, 4, 4] }).children(
        dot.position([-0.5, 1, 0]),
        h.plane
          .geometry({ width: 10, height: 10 })
          .placement(floor)
          .material({ unlit: true })
          .material(copy.with({}, { feed: reflected.color })),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(36, 31)).toEqual([255, 0, 0])
    expect(image.at(36, 65)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("composites a translucent drawing over opaque geometry", () =>
  Effect.gen(function* () {
    const label = Video.texture({ width: 16, height: 16 }, Video.tags.rect.style({ fill: "#ff000080" }))
    const film = yield* prepare(() =>
      side.children(
        h.sprite.material({ texture: label, unlit: true }),
        h.box.position([-1, 0, 0]).material({ color: "blue", unlit: true }),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const [r = 0, g, b = 0] = image.at(48, 48)
    expect(g).toBe(0)
    expect(r).toBeGreaterThan(120)
    expect(Math.abs(r - b)).toBeLessThan(4)
  }).pipe(Effect.provide(services)),
)

it("rejects invalid sample counts and invalid sizes", () => {
  expect(Schema.is(Space.Shape)({ kind: "ribbon", width: 0.5, points: [{ position: [0, 0, 0] }] })).toBe(false)
  expect(Schema.is(Space.Shape)({ kind: "sprite", shape: "circle", diameter: -1 })).toBe(false)
})
export const checkFacing = () => {
  // @ts-expect-error A ribbon is incomplete before it gets a path.
  world.children(h.ribbon.material({ unlit: true }))
  // @ts-expect-error A single point does not define a segment.
  h.ribbon.geometry({ width: 1, points: [{ position: [0, 0, 0] }] })
  // @ts-expect-error Circles take a diameter.
  h.sprite.geometry({ shape: "circle", width: 1 })
  // @ts-expect-error A sprite faces the camera.
  void h.sprite.target
  // @ts-expect-error View-dependent shapes cannot cast a fixed shadow.
  void line.shadow
}

it.effect.skipIf(!spaceReady)("projects the same travel independently for each camera and through nested copies", () =>
  Effect.gen(function* () {
    const feed = Space.pass("EndOn", { camera: { ...camera, position: [5, 0, 0] } })
    const compare = Space.shader("CompareStreaks", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    const row = Space.streak({ position: [0, 0, 0], velocity: [8, 0, 0] }, "0.25 seconds")
    const film = yield* prepare(() =>
      world.children(
        h.instances.placements([{ ...row, scale: 0.25 }]).children(h.instances.placements([{}]).children(dot)),
        h.plane
          .position([0, 0, 2])
          .geometry({ width: 4, height: 4 })
          .material({ unlit: true })
          .material(compare.with({}, { feed: feed.color })),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((x) => x.shapes ?? [])[0]).toMatchObject({
      kind: "sprite",
      travel: [
        { min: 2, max: 2, count: 1 },
        { pass: "EndOn", min: 0, max: 0, count: 1 },
      ],
    })
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(48, 48)).toEqual([255, 0, 0])
    expect(image.at(61, 48)).toEqual([0, 0, 0])
    const front = yield* prepare(() => world.children(h.instances.placements([{ ...row, scale: 0.25 }]).children(dot)))
    const draw = yield* skiaOver(front.assets)
    const direct = yield* draw.look(yield* front.sceneAt(Film.FrameIndex.make(0)))
    expect(direct.at(61, 48)).toEqual([255, 0, 0])
    expect(direct.at(48, 61)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("turns travel with a parent, and clears it on explicit zero", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(
        h.instances
          .rotation([0, 0, 90])
          .placements([{ spriteTravel: [1, 0, 0] }])
          .children(
            h.instances
              .placements([
                { position: [0, 1, 0], scale: 0.2 },
                { position: [0, -1, 0], scale: 0.2, spriteTravel: [0, 0, 0] },
              ])
              .children(dot),
          ),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(24, 40)).toEqual([255, 0, 0])
    expect(image.at(72, 40)).toEqual([0, 0, 0])
    expect(image.at(72, 48)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "projects off-axis motion in perspective and keeps each copy's travel after sorting",
  () =>
    Effect.gen(function* () {
      const rows = Array.from({ length: 6 }, (_, i): Space.Instance => ({
        position: [0, (i - 2.5) * 0.6, 0],
        spriteTravel: i % 2 ? [1, 0, 0] : [0, 0.4, 0],
        opacity: 0.9,
        scale: 0.1,
      }))
      const film = yield* prepare(() => world.children(h.instances.placements(rows).children(dot)))
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      for (let i = 0; i < 6; i++) {
        const y = Math.round(48 - (i - 2.5) * 0.6 * 24)
        if (i % 2) expect(image.at(55, y)[0]).toBeGreaterThan(200)
        else expect(image.at(55, y)[0]).toBe(0)
      }
      const perspective = yield* prepare(() =>
        h.world.camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 45 } }).children(
          h.instances
            .placements([
              { position: [1, 0, 0], spriteTravel: [0, 0, 1] },
              { position: [1, 0, 0], spriteTravel: [1, 0, -5] },
            ])
            .children(dot),
        ),
      )
      const { layout } = yield* Movie.inspect(perspective, Film.FrameIndex.make(0))
      expect(layout.flatMap((x) => x.shapes ?? [])[0]).toMatchObject({ travel: [{ min: 0, max: 0.2, count: 2 }] })
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps streaks along travel when sprite and batch roll turn the artwork", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(
        h.instances.placements([{ scale: 0.25, spriteRoll: 30, spriteTravel: [2, 0, 0] }]).children(dot.roll(60)),
        h.instances.placements([{ position: [0, 1, 0], scale: 0.25, spriteTravel: [2, 0, 0] }]).children(dot.roll(45)),
        h.instances
          .placements([{ position: [0, -1, 0], spriteTravel: [2, 0, 0] }])
          .children(h.sprite.geometry({ width: 0.5, height: 0.25 }).roll(90).material({ color: "red", unlit: true })),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    for (const y of [48, 24, 72]) {
      expect(image.at(69, y)).toEqual([255, 0, 0])
      expect(image.at(77, y)).toEqual([0, 0, 0])
      expect(image.at(48, y + 9)).toEqual([0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("omits a streak from the camera it reads while measuring unrelated sprites in that view", () =>
  Effect.gen(function* () {
    const hidden = Space.layer("Hidden")
    const feed = Space.pass("Rain", { exclude: [hidden] })
    const copy = Space.shader("ReadRain", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color=sample_feed(input.screenUV).rgb;",
    })
    const film = yield* prepare(() =>
      world.children(
        h.instances
          .placements([{ spriteTravel: [2, 0, 0] }])
          .children(dot.material(copy.with({}, { feed: feed.color })), dot, dot.material({ layer: hidden })),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const main = { count: 1, min: 2, max: 2 }
    expect(layout.flatMap((x) => x.shapes ?? [])).toMatchObject([
      { travel: [main] },
      { travel: [main, { ...main, pass: "Rain" }] },
      { travel: [main] },
    ])
  }).pipe(Effect.provide(services)),
)
