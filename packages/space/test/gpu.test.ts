import { owner } from "../../core/src/effect-ui/world.ts"
import { shutter } from "../../../tests/space-support.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import * as Gpu from "../src/engine/gpu.ts"
import { GpuCallError, GpuError, GpuNotInstalledError, type WorldFrame } from "../../core/src/space/gpu.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Assets, Film, Movie, type Pixels, Space, Video, VideoUI } from "corte-video"
import { Inter, fonts, services } from "../../../tests/support.ts"
import { PrepareId, Using, UseId } from "../../core/src/pixels/sources.ts"

// The GPU is a service: what Space uses of it, typed. These tests stand others in for
// corte's renderer, so they never open it and run on any platform: one that has nothing to draw
// on, and one that draws on the CPU and keeps what it was asked.

const failing = new GpuError({
  reason: new GpuNotInstalledError({ platform: "nowhere", cause: new Error("No GPU on this machine") }),
})
const nowhere = Gpu.Gpu.of({ stage: Effect.fail(failing), solidText: () => Effect.fail(failing) })

/** A GPU on the CPU: every frame is the color it's told, and it keeps what it was handed. */
const recording = (color: readonly [number, number, number, number]) => {
  const asked = { stages: 0, meshes: 0, textures: 0, panoramas: 0, frames: [] as Array<ReadonlyArray<WorldFrame>> }
  const fill = ({ rgba }: Pixels.Canvas) => {
    for (let at = 0; at < rgba.length; at += 4) rgba.set(color, at)
  }
  const gpu = Gpu.Gpu.of({
    stage: Effect.sync(() => {
      asked.stages++
      return {
        addMesh: () => Effect.sync(() => asked.meshes++),
        addTexture: () => Effect.sync(() => asked.textures++),
        addPanorama: () => Effect.sync(() => asked.panoramas++),
        render: (canvas, frames) =>
          Effect.sync(() => {
            asked.frames.push(frames)
            fill(canvas)
          }),
      }
    }),
    solidText: () => Effect.fail(failing),
  })
  return { gpu, asked }
}

const Room = spaceSource("Room", { meshes: { cube: Space.box(), floor: Space.plane() } })

it.effect("fails a world with why, when the GPU it's given has nothing to draw on", () =>
  Effect.gen(function* () {
    const world = yield* Effect.flip(Room[PrepareId])
    expect(world).toMatchObject({
      _tag: "SourceError",
      source: "Room",
      reason: { _tag: "GpuFailedError", cause: failing },
    })
  }).pipe(Effect.provideService(Gpu.Gpu, nowhere), Effect.provide(services)),
)

it.effect("inspects a film without a graphics device and reports its absence on the first draw", () =>
  Effect.gen(function* () {
    const h = Space.tags
    const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
    const mesh = Space.plane()
    const world = h.world.camera(camera).children(h.mesh(mesh).material({ ior: 1.3 }))
    const Shot = Video.view({ name: "Headless", view: (v) => v.space(world) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 8, height: 8, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([{ ior: 1.3 }])
    const part = scene.root.children[0]
    if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const drawer = film.assets.sources.get(part.source)
    if (!drawer) return yield* Effect.die("Expected a prepared world")
    const error = yield* Effect.flip(drawer.fill({ width: 8, height: 8, rgba: new Uint8Array(256) }, part.params))
    expect(error.reason).toMatchObject({ _tag: "GpuFailedError", cause: failing })
  }).pipe(Effect.provideService(Gpu.Gpu, nowhere), Effect.provide(services)),
)

it("keeps the original GPU message when a worker returns a plain defect", () => {
  const cause = { message: "No graphics adapter" }
  Object.setPrototypeOf(cause, null)
  const error = new GpuCallError({ operation: "start", answered: false, cause })
  expect(error.message).toContain("No graphics adapter")
})

it.effect("stages a world's meshes on the GPU it's given, and hands it each exposure of a frame", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = { width: 3, height: 2, rgba: new Uint8Array(24) }
    const world: Space.World<"cube" | "floor"> = {
      camera: { position: [0, 2, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 40 } },
      things: [
        { mesh: "cube", color: "#FFFFFF" },
        { mesh: "floor", color: "#808080" },
      ],
    }
    yield* Effect.gen(function* () {
      yield* (yield* Room[PrepareId]).fill(canvas, Room.with(shutter({ samples: 3 }, () => world)).params)
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
    expect(asked.meshes).toBe(2)
    expect(asked.frames[0]?.length).toBe(3)
    expect(asked.frames[0]?.[0]?.rows.length).toBeGreaterThan(0)
    expect([...canvas.rgba.subarray(0, 4)]).toEqual([10, 20, 30, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("updates ribbon samples and sprite dimensions without uploading new meshes", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
    const source = Space.tags.world.camera(camera)[owner].source
    const drawer = yield* source[PrepareId].pipe(Effect.provideService(Gpu.Gpu, gpu))
    for (const x of [0, 1, 0]) {
      const world: Space.World = {
        camera,
        things: [
          { mesh: { kind: "ribbon", width: 0.1, points: [{ position: [x, 0, 0] }, { position: [x, 1, 0] }] } },
          { mesh: { kind: "sprite", width: 1 + x } },
        ],
      }
      yield* drawer.fill({ width: 4, height: 4, rgba: new Uint8Array(64) }, source.with(world).params)
    }
    expect(asked.meshes).toBe(2)
    expect(asked.frames.map(([frame]) => frame?.palette[0])).toEqual([0, 1, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("shares geometry across simultaneous draws, shutter samples and seeks, and releases old stages", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = () => ({ width: 3, height: 2, rgba: new Uint8Array(24) })
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } }
    const source = Space.tags.world.camera(camera)[owner].source
    const drawer = yield* source[PrepareId].pipe(Effect.provideService(Gpu.Gpu, gpu))
    const world = (width: number, x = 0): Space.World => ({
      camera,
      things: [{ mesh: { kind: "box", width }, color: x === 0 ? "red" : "blue", position: [x, 0, 0] }],
    })
    const render = (width: number, x = 0) => drawer.fill(canvas(), source.with(world(width, x)).params)
    yield* Effect.all([render(1), render(1, 2)], { concurrency: "unbounded" })
    expect(asked.meshes).toBe(1)
    yield* drawer.fill(canvas(), source.with({ exposures: [world(1), world(2), world(1)] }).params)
    yield* render(1)
    expect(asked.meshes).toBe(2)
    expect(asked.frames[2]).toHaveLength(3)
    for (let width = 3; width <= 257; width++) yield* render(width)
    expect(asked.stages).toBe(2)
    yield* render(257)
    expect(asked.meshes).toBe(257)
    yield* render(1)
    expect(asked.meshes).toBe(258)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the shapes used across a large frame when a single box changes", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([10, 20, 30, 255])
    const canvas = { width: 3, height: 2, rgba: new Uint8Array(24) }
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "perspective", fov: 40 } }
    const source = Space.tags.world.camera(camera)[owner].source
    const drawer = yield* source[PrepareId].pipe(Effect.provideService(Gpu.Gpu, gpu))
    const boxes = (start: number, count: number): Space.World => ({
      camera,
      things: Array.from({ length: count }, (_, i) => ({ mesh: { kind: "box", width: start + i } })),
    })
    const first = boxes(1, 128)
    const render = (start: number) => drawer.fill(canvas, source.with({ exposures: [first, boxes(start, 129)] }).params)
    yield* render(129)
    yield* render(130)
    expect(asked.stages).toBe(1)
    expect(asked.meshes).toBe(258)
    // The next shot leaves all those shapes behind, so the stage can be reclaimed.
    yield* drawer.fill(canvas, source.with(boxes(300, 1)).params)
    expect(asked.stages).toBe(2)
    expect(asked.meshes).toBe(259)
  }).pipe(Effect.provide(services)),
)

it.effect("shares equivalent model and picture values only within one prepared film", () =>
  Effect.gen(function* () {
    const { gpu, asked } = recording([255, 255, 255, 255])
    const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "perspective", fov: 45 } }
    const image = () => ({ width: 2, height: 1, rgba: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) })
    const show = (width: number) =>
      Space.view({
        name: "Show",
        view: (h) =>
          h.world
            .camera(camera)
            .environment({ sky: { kind: "panorama", panorama: image() } })
            .children(
              h.mesh(Space.box()).material({ texture: image() }),
              h.mesh(Space.box({ width })).material({ texture: image(), normalMap: image() }),
            ),
      })
    const render = Effect.fnUntraced(function* (assets: Assets.Loaded, width: number) {
      const Show = show(width)
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Show(h, {})) })
      const { scene } = yield* VideoUI.prerender(Shot, {}, { width: 8, height: 8 }).pipe(
        Effect.provideService(Using, assets[UseId]),
      )
      const part = scene.root.children[0]
      if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      const drawer = assets.sources.get(part.source)
      if (!drawer) return yield* Effect.die("Expected a prepared world")
      expect(JSON.stringify(part.params)).not.toMatch(/positions|rgba|triangles/)
      yield* drawer.fill({ width: 8, height: 8, rgba: new Uint8Array(256) }, part.params)
      return part.params
    })
    const load = Assets.load(fonts, { fps: 24, width: 8 }).pipe(Effect.provideService(Gpu.Gpu, gpu))
    const first = yield* load
    const [a, b] = yield* Effect.all([render(first, 1), render(first, 1)], { concurrency: "unbounded" })
    expect(a).toEqual(b)
    expect(asked).toMatchObject({ meshes: 1, textures: 2, panoramas: 1 })
    yield* render(first, 2)
    expect(yield* render(first, 1)).toEqual(a)
    expect(asked).toMatchObject({ meshes: 2, textures: 2, panoramas: 1 })
    expect(yield* render(yield* load, 1)).toEqual(a)
    expect(asked).toMatchObject({ meshes: 3, textures: 4, panoramas: 2 })
  }).pipe(Effect.provide(services)),
)
