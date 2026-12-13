import { gltf } from "../../assets/src/gltf.ts"
import { fit } from "../../assets/src/mesh-files.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Result, Schema } from "effect"
import { Assets, Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { lampsFor } from "../src/engine/scene-objects.ts"
import { source } from "../src/engine/source.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

import { rig } from "../../../tests/fixtures/gltf-rig.ts"
const json = JSON.stringify(rig)
const viewport = { width: 96, height: 96 }
const pose = (time: number) => ({ animation: { clip: "Travel", time, loop: false } })

it.effect("reads a rig without triangles and projects through its animated camera, including group placement", () =>
  Effect.gen(function* () {
    const mesh = yield* gltf(json)
    expect(fit(mesh)).toBe(mesh)
    const main = Result.getOrThrow(Space.nodeCamera(mesh, "Main", pose(0.5), [{ position: [1, 0, 0] }]))
    expect(main.position).toEqual([2, 0, 4])
    expect(main.projection).toEqual({ kind: "perspective", fov: 90, near: 0.2 })
    const frame = { x: 0, y: 0, ...viewport }
    expect(Space.project(main, frame, [2, 0, -150])).toEqual({ x: 48, y: 48, depth: 154 })
    expect(Space.project(main, frame, [2, 0, 3.9])).toBeUndefined()
    const plan = Result.getOrThrow(Space.nodeCamera(mesh, "Plan"))
    expect(Space.project(plan, frame, [1, 1, 0])).toEqual({ x: 72, y: 24, depth: 4 })
    expect(Space.project(plan, frame, [0, 0, -17])).toBeUndefined()
    const turned = Result.getOrThrow(
      Space.nodeCamera(mesh, "Main", { nodes: { Dolly: { rotation: [0, 90, 0] }, Main: { scale: 0 } } }),
    )
    expect(turned.position[0]).toBeCloseTo(4)
    expect(turned.target?.[0]).toBeCloseTo(3)
    const wrong = Space.nodeCamera(mesh, "Key")
    expect(Result.isFailure(wrong) && wrong.failure.message).toContain("Main, Plan")
    expect(mesh.scene?.nodes[5]?.light).toMatchObject({
      kind: "spot",
      range: 5,
      outer: expect.closeTo((0.2 * 180) / Math.PI),
    })
  }),
)

it.effect("fits geometry, camera and lamp together and leaves range unchanged by node scale", () =>
  Effect.gen(function* () {
    const scene = yield* gltf(json)
    const studio = fit({ ...scene, positions: Float32Array.of(-1, 0, 0, 1, 0, 0, 0, 1, 0) }, { size: 4 })
    const camera = Result.getOrThrow(Space.nodeCamera(studio, "Plan"))
    expect(camera.position).toEqual([0, 0, 8])
    expect(camera.projection).toMatchObject({ height: 4, near: 0, far: 40 })
    const selected = { mesh: "set", groups: [], names: ["Key"], nodes: { Dolly: { scale: 2 } } }
    const lamps = Result.getOrThrow(lampsFor({ camera, things: [], importedLights: [selected] }, () => studio, ""))
    expect(lamps[0]).toMatchObject({ position: [0, 0, 10], range: 10, intensity: 16 * Math.PI })
  }),
)

it.effect(
  "captures only selected resources, respects group and copy modulation and separates the empty selection",
  () =>
    Effect.gen(function* () {
      const mesh = yield* gltf(json)
      const Shot = Space.view({
        name: "Rig",
        view: (h) => {
          const studio = h
            .scene(mesh)
            .pose(pose(0.5))
            .position([1, 0, 0])
            .nodes({ Sun: { visible: false } })
          return h.world
            .camera(studio.camera("Main", [{ position: [2, 0, 0] }]))
            .children(
              h.group
                .position([2, 0, 0])
                .children(
                  h.instances.placements([{ opacity: 0.5 }, { opacity: 0 }]).children(studio.lights().key("studio")),
                ),
              studio.lights([]),
            )
        },
      })
      const Picture = Video.view({ name: "RigPicture", view: (h) => h.space(Shot(h, {})) })
      const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
      const pixels = scene.root.children[0]
      if (pixels?._tag !== "Pixels") return yield* Effect.die("Expected pixels")
      const world = yield* Schema.decodeUnknownEffect(Space.World)(pixels.params)
      expect(world.camera).toMatchObject({ node: "Main", mesh: expect.stringMatching(/^mesh\//) })
      expect(world.things).toHaveLength(1)
      const lamps = Result.getOrThrow(lampsFor(world, () => mesh, ""))
      expect(lamps.map((l) => l.name)).toEqual(["Fill", "Key"])
      expect(lamps[0]).toMatchObject({ position: [4, 0, 2.5], intensity: Math.PI / 2 })
      expect(JSON.stringify(pixels.params)).not.toContain("triangles")
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "loads a file using only camera and lamp references and inspects poses across backward seeks",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "studio.gltf")
      yield* fs.writeFileString(file, json)
      const Studio = Space.view({
        name: "Studio",
        reads: { time: Video.Time },
        view: (h) => {
          const time = h.reads.time.age
          const stage = h.scene(Assets.model(file)).pose(pose(time))
          return h.world
            .camera(stage.camera(time > 0.7 ? "Missing" : "Main"))
            .children(stage.lights([time > 0.7 ? "Main" : "Key"]), h.box)
        },
      })
      const Picture = Video.view({ name: "StudioPicture", view: (h) => h.space(Studio(h, {})) })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Picture, { length: "1 second" }),
        }),
      )
      const inspect = (frame: number) =>
        Movie.inspect(prepared, Film.FrameIndex.make(frame)).pipe(
          Effect.map(({ layout }) => layout.find((n) => n.importedCamera || n.poseIssues)),
        )
      const half = yield* inspect(12)
      expect(half?.importedCamera).toMatchObject({ name: "Main", position: [1, 0, 4] })
      expect(half?.importedLights).toMatchObject([{ name: "Key", position: [1, 0, 2.5] }])
      expect((yield* inspect(0))?.importedCamera?.position).toEqual([0, 0, 4])
      expect((yield* inspect(20))?.poseIssues).toMatchObject([
        { field: "camera", named: "Missing" },
        { field: "lights", named: "Main" },
      ])
      expect((yield* inspect(12))?.importedCamera).toEqual(half?.importedCamera)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "draws directional, inverse-square and spot lights without an extra sun, with camera cuts and clipping",
  () =>
    Effect.gen(function* () {
      const studio = yield* gltf(json)
      const drawer = yield* source("Set", { meshes: { studio, cube: Space.box() } })[PrepareId]
      const draw = Effect.fnUntraced(function* (names: ReadonlyArray<string>, node = "Plan", time = 0, z = 0) {
        const rgba = new Uint8Array(96 * 96 * 4)
        yield* drawer.fill(
          { ...viewport, rgba },
          {
            camera: { mesh: "studio", node, placements: [], ...pose(time) },
            things: [{ mesh: "cube", color: "white", position: [0, 0, z] }],
            importedLights: [{ mesh: "studio", names, groups: [] }],
          },
        )
        return rgba
      })
      const center = (bytes: Uint8Array, x = 48) => Array.from(bytes.slice((48 * 96 + x) * 4, (48 * 96 + x) * 4 + 4))
      expect(center(yield* draw([]))).toEqual([0, 0, 0, 255])
      const dark = new Uint8Array(96 * 96 * 4)
      yield* drawer.fill(
        { ...viewport, rgba: dark },
        {
          camera: { mesh: "studio", node: "Plan", placements: [] },
          light: false,
          things: [{ mesh: "cube", color: "white" }],
        },
      )
      expect(center(dark)).toEqual([0, 0, 0, 255])
      const red = yield* draw(["Sun"])
      expect(center(red)).toEqual([255, 0, 0, 255])
      expect(center(red, 58)).toEqual([255, 0, 0, 255])
      expect(center(yield* draw(["Sun"], "Main"), 58)[3]).toBe(0)
      expect(center(yield* draw(["Sun"], "Plan", 0.5))[3]).toBe(0)
      expect(center(yield* draw(["Sun"], "Plan", 0, -18))[3]).toBe(0)
      expect(center(yield* draw(["Fill"]))[1]).toBeCloseTo(137, -1)
      const blue = yield* draw(["Key"])
      expect(center(blue)[2]).toBeGreaterThan(245)
      expect(center(blue, 59)[2]).toBe(0)
      expect(yield* draw(["Sun"])).toEqual(red)
      const invalid = yield* Effect.flip(draw(["Unknown"]))
      expect(invalid.reason).toMatchObject({ field: "lights", named: "Unknown" })
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps an animated glTF camera used only by a shader pass", () =>
  Effect.gen(function* () {
    const mesh = yield* gltf(json)
    const screen = Space.shader("Monitor", {
      params: Schema.Struct({}),
      inputs: { feed: "passColor" },
      surface: "surface.color = sample_feed(input.uv).rgb;",
    })
    const Stage = Space.view({
      name: "Security",
      reads: { time: Video.Time },
      view: (h) => {
        const camera = h
          .scene(mesh)
          .pose(pose(h.reads.time.age))
          .camera("Main", [{ position: [2, 0, 0] }])
        const feed = Space.pass("Hall", { camera })
        return h.world
          .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
          .children(h.plane.material(screen.with({}, { feed: feed.color })), h.box.position([3, 0, 0]))
      },
    })
    const View = Video.view({ name: "Monitor", view: (h) => h.space(Stage(h, {})) })
    const Preview = Video.view({
      name: "MonitorPreview",
      props: Schema.Struct({ age: Schema.Finite }),
      view: (h) =>
        Video.at(h, { now: Video.makeNow({ age: h.props.age, fps: 24, length: "1 second" }) }, () => View(h, {})),
    })
    const live = yield* VideoUI.mount(Preview, { age: 0 }, viewport)
    const film = yield* Film.prepare(
      Film.make({
        video: { ...viewport, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(View, { length: "1 second" }),
      }),
    )
    const check = Effect.fnUntraced(function* (index: number) {
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(index))
      const preview = (yield* live.capture({ props: { age: index / 24 } })).scene.root.children[0]
      const exported = scene.root.children[0]
      if (preview?._tag !== "Pixels" || exported?._tag !== "Pixels") return yield* Effect.die("Expected two worlds")
      expect(preview.params).toEqual(exported.params)
      expect(JSON.stringify(scene.root)).not.toContain("triangles")
      return layout.flatMap((n) => n.passes ?? [])
    })
    expect(yield* check(12)).toMatchObject([{ name: "Hall", eye: [3, 0, 4] }])
    expect(yield* check(0)).toMatchObject([{ name: "Hall", eye: [2, 0, 4] }])
  }).pipe(Effect.scoped, Effect.provide(services)),
)
