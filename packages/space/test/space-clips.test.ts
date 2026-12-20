import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Result, Schema } from "effect"
import { WebIO } from "@gltf-transform/core"
import { Assets, Space, Video, VideoUI, type Pixels } from "corte-video"
import { bytesOf, performance, readClips } from "../../../tests/fixtures/clip-files.ts"
import { square } from "../../../tests/fixtures/gltf.ts"
import { fonts, services } from "../../../tests/support.ts"
import type { Controls } from "../src/engine/animation.ts"
import * as Gpu from "../src/engine/gpu.ts"
import { inspectWorld } from "../src/engine/inspect.ts"
import { pose } from "../src/engine/pose.ts"
import { Using, UseId } from "../../core/src/pixels/sources.ts"

const node = (name: string, parent: number): Space.ModelNode => ({
  name,
  parent,
  translation: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
})

const actor = (clips: Readonly<Record<string, Space.Clip>> = {}): Space.Mesh => ({
  ...Space.box(),
  scene: {
    parts: [],
    nodes: [
      node("Arm", -1),
      node("Hand", 0),
      {
        ...node("Face", -1),
        morphs: [
          { name: "Move", weight: 0 },
          { name: "Lift", weight: 0.5 },
        ],
      },
    ],
    clips,
  },
})

// A model's own copy of a clip file's clips, with the tracks pointed at the model's nodes.
const own = (clipSet: Space.ClipSet, indices: Readonly<Record<string, number>>): Readonly<Record<string, Space.Clip>> =>
  Object.fromEntries(
    Object.entries(clipSet.clips).map(([name, clip]) => [
      name,
      {
        duration: clip.duration,
        tracks: clip.tracks.map((track) => ({ ...track, node: indices[clipSet.nodes[track.node] ?? ""] ?? -1 })),
      },
    ]),
  )

const solve = (mesh: Space.Mesh, controls: Controls, clips?: (key: string) => Space.ClipSet | undefined) =>
  Result.getOrThrow(pose(mesh, controls, "actor", clips))

it.effect("plays another file's clip on a model by node name with the same sampling as its own clip", () =>
  Effect.gen(function* () {
    const clipSet = yield* readClips(performance().document)
    const ready = actor(own(clipSet, { Arm: 0, Hand: 1, Face: 2 }))
    const placed = actor()
    for (const [clip, time] of [
      ["Walk", 0.5],
      ["Step", 0.5],
      ["Talk", 0.5],
    ] as const) {
      const external = solve(placed, { animation: { clip, from: clipSet, time } }, () => clipSet)
      const local = solve(ready, { animation: { clip, time } })
      expect(external.nodes).toEqual(local.nodes)
      expect(external.animations).toEqual(local.animations)
    }
    const walk = solve(placed, { animation: { clip: "Walk", from: clipSet, time: 0.5 } })
    // LINEAR translation halfway, and LINEAR rotation halfway along the shortest arc.
    expect(walk.nodes[0]?.matrix[12]).toBeCloseTo(1)
    expect(walk.nodes[0]?.matrix[0]).toBeCloseTo(Math.cos(Math.PI / 4))
    expect(walk.nodes[0]?.matrix[1]).toBeCloseTo(Math.sin(Math.PI / 4))
    expect(walk.nodes[2]?.weights).toEqual([0.5, 0.5])
    // STEP holds its first key until the next.
    expect(solve(placed, { animation: { clip: "Step", from: clipSet, time: 0.5 } }).nodes[0]?.matrix[12]).toBe(1)
    // CUBICSPLINE with zero tangents halfway between its two keys.
    expect(solve(placed, { animation: { clip: "Talk", from: clipSet, time: 0.5 } }).nodes[2]?.weights).toEqual([
      0.5, 0.5,
    ])
    expect(walk.animations).toEqual([{ clip: "Walk", time: 0.5, weight: 1, matchedTracks: 3 }])
  }),
)

it.effect("mixes the other file's clips and layers them on a subtree", () =>
  Effect.gen(function* () {
    const clipSet = yield* readClips(performance().document)
    const ready = actor(own(clipSet, { Arm: 0, Hand: 1, Face: 2 }))
    const placed = actor()
    const controls = {
      animation: { clip: "Walk", from: clipSet, time: 0.5 },
      nodes: { Arm: { animation: { clip: "Walk", from: clipSet, time: 0, weight: 0.5 } } },
    } satisfies Space.Pose
    const external = solve(placed, controls)
    const local = solve(ready, {
      animation: { clip: "Walk", time: 0.5 },
      nodes: { Arm: { animation: { clip: "Walk", time: 0, weight: 0.5 } } },
    })
    expect(external.nodes).toEqual(local.nodes)
    // The arm layer contributes at weight 0.5 over the base clip's halfway translation and turn.
    expect(external.nodes[0]?.matrix[12]).toBeCloseTo(0.5)
    expect(external.nodes[0]?.matrix[0]).toBeCloseTo(Math.cos(Math.PI / 8))
    // The face lies outside the arm subtree, so only the whole-model Walk moves it.
    expect(external.nodes[2]?.weights).toEqual([0.5, 0.5])
    expect(external.animations.map(({ clip, root, matchedTracks }) => [clip, root, matchedTracks])).toEqual([
      ["Walk", undefined, 3],
      ["Walk", "Arm", 2],
    ])

    const mixed = solve(placed, {
      animation: [
        { clip: "Walk", from: clipSet, time: 1, loop: false, weight: 0.5 },
        { clip: "Step", from: clipSet, time: 0.5, weight: 0.5 },
      ],
    })
    expect(mixed.nodes[0]?.matrix[12]).toBeCloseTo(1.5)
    expect(mixed.animations.map(({ clip, matchedTracks }) => [clip, matchedTracks])).toEqual([
      ["Walk", 3],
      ["Step", 1],
    ])
  }),
)

it.effect("accepts a clip set in a pose, and a node query reads it by node name", () =>
  Effect.gen(function* () {
    const clipSet = yield* readClips(performance().document)
    const placed = actor()
    const found = Result.getOrThrow(
      Space.nodePlacement(placed, "Hand", { animation: { clip: "Walk", from: clipSet, time: 0.5 } }),
    )
    expect(found([0, 0, 0])[0]).toBeCloseTo(1)
  }),
)

it.effect("names unmatched nodes, mismatched morph targets, missing clips and an unread file", () =>
  Effect.gen(function* () {
    const clipSet = yield* readClips(performance().document)
    const placed = actor()
    const failure = (mesh: Space.Mesh, controls: Controls, lookup?: (key: string) => Space.ClipSet | undefined) => {
      const result = pose(mesh, controls, "actor", lookup)
      expect(Result.isFailure(result)).toBe(true)
      if (!Result.isFailure(result)) throw new Error("expected a failed pose")
      return result.failure
    }

    const other = { ...placed, scene: { ...placed.scene!, nodes: [node("Other", -1)] } }
    const unmatched = failure(other, { animation: { clip: "Walk", from: clipSet, time: 0 } })
    expect(unmatched).toMatchObject({ field: "animation", named: "Walk", at: "actor.animation" })
    expect(unmatched.message).toContain('nodes the model doesn\'t have: "Arm", "Face"')
    expect(unmatched.message).toContain("The model has Other")

    const narrow = {
      ...placed,
      scene: {
        ...placed.scene!,
        nodes: [node("Arm", -1), { ...node("Face", -1), morphs: [{ name: "Move", weight: 0 }] }],
      },
    }
    const morphs = failure(narrow, { animation: { clip: "Walk", from: clipSet, time: 0 } })
    expect(morphs).toMatchObject({ field: "animation", named: "Walk", at: "actor.animation" })
    expect(morphs.message).toContain('"Face" has 2 morph targets and the model\'s node has 1')

    const missingClip = failure(placed, { animation: { clip: "Missing", from: clipSet, time: 0 } })
    expect(missingClip).toMatchObject({ named: "Missing" })
    expect(missingClip.message).toContain('The clip file has no clip "Missing"; it has Walk, Step, Talk')

    const unread = failure(placed, { animation: { clip: "Walk", from: Assets.clip("wave.glb"), time: 0 } })
    expect(unread).toMatchObject({ named: "Walk" })
    expect(unread.message).toContain("Space.readClip")

    const unresolved = failure(placed, { animation: { clip: "Walk", from: "clip/missing", time: 0 } })
    expect(unresolved.message).toContain('The clip file "clip/missing" wasn\'t loaded for this model')

    // A captured key resolves through the loaded clip files.
    const captured = solve(placed, { animation: { clip: "Walk", from: "clip/1", time: 0.5 } }, (key) =>
      key === "clip/1" ? clipSet : undefined,
    )
    expect(captured.nodes).toEqual(solve(placed, { animation: { clip: "Walk", from: clipSet, time: 0.5 } }).nodes)

    expect(Schema.is(Space.Pose)({ animation: { clip: "Walk", from: clipSet, time: 0 } })).toBe(true)
    expect(Schema.is(Space.Pose)({ animation: { clip: "Walk", from: Assets.clip("wave.glb"), time: 0 } })).toBe(true)
    expect(Schema.is(Space.Pose)({ animation: { clip: "Walk", from: "clip/1", time: 0 } })).toBe(false)
  }),
)

const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 6 } }
const viewport = { width: 120, height: 120 }

it.effect("captures a clip file as a resource key in a view, once for every clip that names it", () =>
  Effect.gen(function* () {
    const model = Assets.model("actor.glb")
    const wave = Assets.clip("wave.glb")
    const Stage = Space.view({
      name: "ClipStage",
      view: (h) =>
        h.world.camera(camera).children(
          h
            .mesh(model)
            .animation({ clip: "Walk", from: wave, time: 0.5 })
            .nodes({ Face: { animation: { clip: "Talk", from: wave, time: 0.25 } } }),
          h.mesh(model).animation([
            { clip: "Walk", from: wave, time: 0.5 },
            { clip: "Step", from: wave, time: 0.25 },
          ]),
        ),
    })
    const Picture = Video.view({ name: "ClipPicture", view: (h) => h.space(Stage(h, {})) })
    const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    const thing = world.things[0]
    const animation = thing && "animation" in thing ? thing.animation : undefined
    const layer =
      thing && "nodes" in thing && thing.nodes !== undefined && "Face" in thing.nodes
        ? thing.nodes["Face"]?.animation
        : undefined
    expect(animation).toMatchObject({ clip: "Walk", time: 0.5 })
    expect(layer).toMatchObject({ clip: "Talk", time: 0.25 })
    const from = animation && "from" in animation ? animation.from : undefined
    expect(typeof from).toBe("string")
    expect(String(from)).toMatch(/^clip\//)
    expect(layer && "from" in layer ? layer.from : undefined).toBe(from)
    const mix = world.things[1]
    const samples: ReadonlyArray<unknown> =
      mix !== undefined && "animation" in mix && Array.isArray(mix.animation) ? mix.animation : []
    expect(samples).toHaveLength(2)
    expect(
      samples.map((sample) =>
        typeof sample === "object" && sample !== null && "from" in sample && typeof sample.from === "string"
          ? sample.from
          : undefined,
      ),
    ).toEqual([from, from])
  }).pipe(Effect.provide(services)),
)

// A GPU that accepts every frame and keeps what it was handed, so the renderer runs without a device.
const recording = () => {
  const frames: Array<ReadonlyArray<unknown>> = []
  const gpu = Gpu.Gpu.of({
    stage: Effect.sync(() => ({
      addMesh: () => Effect.succeed(0),
      addTexture: () => Effect.succeed(0),
      addPanorama: () => Effect.succeed(0),
      render: (canvas: Pixels.Canvas, drawn: ReadonlyArray<unknown>) =>
        Effect.sync(() => {
          frames.push(drawn)
          canvas.rgba.fill(255)
        }),
    })),
    solidText: () => Effect.die("no text in this test"),
  })
  return { gpu, frames }
}

it.effect("renders a model playing a clip from another file through the prepared source", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const { document, node } = square()
    node.setName("Arm")
    const modelPath = path.join(directory, "actor.glb")
    yield* fs.writeFile(modelPath, yield* Effect.promise(() => new WebIO().writeBinary(document)))
    const clipPath = path.join(directory, "performance.glb")
    yield* fs.writeFile(clipPath, yield* bytesOf(performance().document))
    const { gpu, frames } = recording()
    const actor = Assets.model(modelPath)
    const wave = Assets.clip(clipPath)
    const Stage = Space.view({
      name: "RendererClip",
      view: (h) => h.world.camera(camera).children(h.mesh(actor).animation({ clip: "Step", from: wave, time: 0.5 })),
    })
    const Picture = Video.view({ name: "RendererClipPicture", view: (h) => h.space(Stage(h, {})) })
    const assets = yield* Assets.load(fonts, { fps: 24, width: 8 }).pipe(Effect.provideService(Gpu.Gpu, gpu))
    const { scene } = yield* VideoUI.prerender(Picture, {}, { width: 8, height: 8 }).pipe(
      Effect.provideService(Using, assets[UseId]),
    )
    const part = scene.root.children[0]
    if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const drawer = assets.sources.get(part.source)
    if (drawer === undefined) return yield* Effect.die("Expected a prepared world")
    yield* drawer.fill({ width: 8, height: 8, rgba: new Uint8Array(256) }, part.params)
    expect(frames).toHaveLength(1)
    expect(frames[0]?.length).toBeGreaterThan(0)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("inspects an external clip through the clip sets its world names, reporting unmatched nodes", () =>
  Effect.gen(function* () {
    const clipSet = yield* readClips(performance().document)
    const placed = actor()
    const world = yield* Schema.decodeEffect(Space.World)({
      camera,
      things: [{ mesh: "actor", animation: { clip: "Walk", from: "clip/1", time: 0.5 } }],
    })
    const inspect = inspectWorld(world, new WeakMap(), undefined)
    const models = (name: string) => (name === "actor" ? placed : undefined)
    const clips = (key: string) => (key === "clip/1" ? clipSet : undefined)
    const report = inspect(undefined, models, clips, 1)
    expect(report.animations).toEqual([
      { at: "things[0]", copies: 1, clip: "Walk", time: 0.5, weight: 1, matchedTracks: 3 },
    ])
    expect(report.morphs?.map(({ name, targets }) => ({ name, targets }))).toEqual([
      {
        name: "Face",
        targets: [
          { name: "Move", weight: 0.5 },
          { name: "Lift", weight: 0.5 },
        ],
      },
    ])
    expect(report.poseIssues).toBeUndefined()

    const other = { ...placed, scene: { ...placed.scene!, nodes: [node("Other", -1)] } }
    const broken = inspect(undefined, () => other, clips, 1)
    expect(broken.animations).toBeUndefined()
    expect(broken.poseIssues).toMatchObject([{ _tag: "InvalidPartError", field: "animation", named: "Walk" }])
    expect(broken.poseIssues?.[0]?.message).toContain('"Arm", "Face"')
  }),
)
