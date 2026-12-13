import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const product = Space.layer("Product")
const copy = Space.shader("Copy", {
  params: Schema.Struct({}),
  inputs: { feed: "passColor" },
  surface: "surface.color=sample_feed(input.screenUV).rgb;",
})
const panel = Space.tags.plane.geometry({ width: 4, height: 4 }).material({ unlit: true })
const prepare = (world: Space.Picture) => {
  const Shot = Video.view({ name: "Passes", view: (h) => h.space(world) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
it.effect.skipIf(!spaceReady)("shares a single view for straight color, axial depth, normal and a visible layer", () =>
  Effect.gen(function* () {
    const shot = Space.pass("Shot")
    const read = Space.shader("Read", {
      params: Schema.Struct({}),
      inputs: { c: "passColor", z: "passDepth", n: "passNormal", id: "passMask" },
      surface: `let uv = input.screenUV;
 let depth = sample_z(uv);
 surface.color=vec3f(sample_c(uv).r * sample_id(uv).r, select(0.0,1.0,abs(depth.r-5.0)<0.01), abs(sample_n(uv).z));`,
    })
    for (const antialias of [false, true]) {
      const world = Space.tags.world
        .camera(camera)
        .environment({ antialias })
        .children(
          Space.tags.plane.material({ layer: product, unlit: true, color: "red" }),
          panel
            .position([0, 0, 1])
            .material(read.with({}, { c: shot.color, z: shot.depth, n: shot.normal, id: shot.mask(product) })),
        )
      const film = yield* prepare(world)
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const frame = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(frame.at(48, 48)).toEqual([255, 255, 255])
      expect(frame.at(12, 48)).toEqual([0, 0, 0])
      expect(layout.flatMap((n) => n.passes ?? [])).toMatchObject([
        { name: "Shot", outputs: ["color", "depth", "normal", "mask(Product)"], readers: ["things[1]"] },
      ])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects a moving product and clips geometry on the other side of the mirror", () =>
  Effect.gen(function* () {
    const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
    const reflected = Space.pass("Floor", { mirror: { placements: [floor] } })
    const Stage = Space.view({
      name: "Moving",
      reads: { time: Video.Time },
      view: (h) => {
        const x = h.reads.time.age * 2 - 0.5
        return h.world.camera({ ...camera, position: [0, 4, 4] }).children(
          h.box
            .position([x, 1, 0])
            .geometry({ width: 0.5, height: 0.5, depth: 0.5 })
            .material({ unlit: true, color: "red" }),
          h.box.position([x, -0.75, 1.75]).material({ unlit: true, color: "blue" }),
          h.plane
            .geometry({ width: 10, height: 10 })
            .placement(floor)
            .material({ unlit: true })
            .material(copy.with({}, { feed: reflected.color })),
        )
      },
    })
    const Shot = Video.view({ name: "Mirror", view: (h) => h.space(Stage(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = (index: number) => film.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
    const later = yield* draw(12)
    const first = yield* draw(0)
    expect(first.at(36, 31)).toEqual([255, 0, 0])
    expect(first.at(36, 65)).toEqual([255, 0, 0])
    expect(first.at(60, 65)).toEqual([0, 0, 0])
    expect(later.at(60, 65)).toEqual([255, 0, 0])
    expect((yield* draw(12)).pixels).toEqual(later.pixels)
  }).pipe(Effect.provide(services)),
)

const screens = (a: ReturnType<typeof Space.pass>, b: ReturnType<typeof Space.pass>) =>
  Space.tags.world.camera(camera).children(
    panel
      .position([0, 0, 2])
      .material({ layer: product })
      .material(copy.with({}, { feed: a.color })),
    panel.position([0, 0, 1]).material(copy.with({}, { feed: b.color })),
    panel.material({ color: "lime" }),
  )
it.effect.skipIf(!spaceReady)("orders a chain of monitors and excludes a layer to break feedback", () =>
  Effect.gen(function* () {
    const a = Space.pass("Front")
    const b = Space.pass("Rear", { exclude: [product] })
    const film = yield* prepare(screens(a, b))
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.name)).toEqual(["Rear", "Front"])
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(frame.at(48, 48)).toEqual([0, 255, 0])
  }).pipe(Effect.provide(services)),
)
it.effect.skipIf(!spaceReady)("diagnoses cycles with the whole path and conflicting pass names", () =>
  Effect.gen(function* () {
    const fail = Effect.fnUntraced(function* (other: ReturnType<typeof Space.pass>) {
      const film = yield* prepare(screens(Space.pass("Front"), other))
      const draw = yield* skiaOver(film.assets)
      yield* draw.look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    })
    expect((yield* Effect.flip(fail(Space.pass("Rear")))).message).toContain("Front → Rear → Front")
    expect(
      (yield* Effect.flip(fail(Space.pass("Front", { camera: { ...camera, position: [1, 0, 5] } })))).message,
    ).toContain("Two different views are named Front")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("uses an independent camera, clips behind it and drops an overridden pass", () =>
  Effect.gen(function* () {
    const feed = Space.pass("Side", {
      camera: { ...camera, position: [5, 0, 0] },
      clip: { point: [0, 0, 0], normal: [-1, 0, 0] },
    })
    const monitor = panel.position([0, 0, 2]).material(copy.with({}, { feed: feed.color }))
    for (const enabled of [false, true]) {
      const film = yield* prepare(
        Space.tags.world
          .camera(camera)
          .children(
            Space.tags.box.position([1, 0, 0]).material({ color: "blue", unlit: true }),
            Space.tags.box.position([-1, 0, 0]).material({ color: "red", unlit: true }),
            enabled ? monitor : monitor.material({ shader: null, color: "white" }),
          ),
      )
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      expect(layout.flatMap((n) => n.passes ?? [])).toHaveLength(enabled ? 1 : 0)
      const frame = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(frame.at(48, 48)).toEqual(enabled ? [255, 0, 0] : [255, 255, 255])
    }
  }).pipe(Effect.provide(services)),
)

export const checkCameraInputs = (h: Space.H, mesh: Space.Mesh) => {
  const side = Space.pass("Side", { camera: h.scene(mesh).camera("Lens") })
  const shade = Space.shader("Overlay", {
    params: Schema.Struct({}),
    inputs: { z: "passDepth", visible: "passMask" },
    surface: "surface.color=sample_visible(input.screenUV).rgb;",
  })
  shade.with({}, { z: side.depth, visible: side.mask(product) })
  // @ts-expect-error A layer mask cannot supply distances.
  shade.with({}, { z: side.mask(product), visible: side.depth })
  // @ts-expect-error A pass color needs a pass binding.
  copy.with({}, { feed: Video.texture({ width: 8, height: 8 }, Video.tags.rect) })
  // @ts-expect-error A mirror reflects the main camera.
  Space.pass("Mixed", { camera, mirror: { placements: [] } })
  // @ts-expect-error An arbitrary string is not a layer.
  side.mask("Product")
  // @ts-expect-error Only a surface block can use a camera pass.
  Space.shader("Shadow", { params: Schema.Struct({}), inputs: { z: "passDepth" }, cutout: "discard;" })
}

it.effect.skipIf(!spaceReady)("keeps full depth precision and identifies pixels without a solid hit", () =>
  Effect.gen(function* () {
    const shot = Space.pass("Distant", { camera: { ...camera, position: [0, 0, 70_000] } })
    const depth = Space.shader("Range", {
      params: Schema.Struct({}),
      inputs: { distance: "passDepth" },
      surface: `
  let d = sample_distance(input.screenUV);
  surface.color = vec3f(select(0.0,1.0,d.r == 70000.0),d.a,1.0-d.a);`,
    })
    const film = yield* prepare(
      Space.tags.world
        .camera(camera)
        .children(Space.tags.plane, panel.position([0, 0, 1]).material(depth.with({}, { distance: shot.depth }))),
    )
    const { look } = yield* skiaOver(film.assets)
    const frame = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(frame.at(48, 48)).toEqual([255, 255, 0])
    expect(frame.at(12, 48)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("re-sorts transparent geometry for the second camera", () =>
  Effect.gen(function* () {
    const reverse = Space.pass("Reverse", { camera: { ...camera, position: [0, 0, -5] } })
    const glass = (z: number, color: string) =>
      Space.tags.box.position([0, 0, z]).material({ color, opacity: 0.6, unlit: true })
    const film = yield* prepare(
      Space.tags.world
        .camera(camera)
        .environment({ background: "black" })
        .children(
          glass(1, "red"),
          glass(-1, "blue"),
          panel.position([0, 0, 2]).material(copy.with({}, { feed: reverse.color })),
        ),
    )
    const frame = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const [red, , blue] = frame.at(48, 48)
    expect(blue).toBeGreaterThan(red ?? 255)
    expect(red).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)
