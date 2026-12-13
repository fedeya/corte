import { expect, it } from "@effect/vitest"
import { Document, WebIO } from "@gltf-transform/core"
import { Effect, FileSystem, Path, Result, Schema } from "effect"
import { Deform, Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { glb } from "../src/space/mesh-files.ts"
import { pose } from "../src/space/pose.ts"
import { source, type Named } from "../src/space/source.ts"
import { PrepareId } from "../src/pixels/sources.ts"

const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 6 } }
const viewport = { width: 120, height: 120 }
const canvas = () => ({ ...viewport, rgba: new Uint8Array(120 * 120 * 4) })
const pixel = (rgba: Uint8Array, x: number, y: number, channel = 3) => rgba[(y * 120 + x) * 4 + channel] ?? 0

// Two independently animated directions. The mesh is a square one unit across.
const panel = () => {
  const document = new Document()
  const buffer = document.createBuffer()
  const stream = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", data: ReadonlyArray<number>) =>
    document.createAccessor().setBuffer(buffer).setType(type).setArray(Float32Array.from(data))
  const repeated = (...value: Array<number>) => Array.from({ length: 4 }, () => value).flat()
  const move = document.createPrimitiveTarget("Move").setAttribute("POSITION", stream("VEC3", repeated(1, 0, 0)))
  const lift = document.createPrimitiveTarget("Lift").setAttribute("POSITION", stream("VEC3", repeated(0, 1, 0)))
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", stream("VEC3", [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]))
    .setAttribute("NORMAL", stream("VEC3", repeated(0, 0, 1)))
    .setIndices(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("SCALAR")
        .setArray(new Uint16Array([0, 1, 2, 0, 2, 3])),
    )
    .addTarget(move)
    .addTarget(lift)
  const mesh = document.createMesh("Panel").addPrimitive(primitive).setWeights([0.25, 0])
  const face = document.createNode("Face").setMesh(mesh).setWeights([0, 0.5])
  const scene = document.createScene().addChild(face)
  const sampler = document
    .createAnimationSampler()
    .setInput(stream("SCALAR", [0, 1]))
    .setOutput(stream("SCALAR", [0, 1, 1, 0]))
  const clip = document
    .createAnimation("Wave")
    .addSampler(sampler)
    .addChannel(document.createAnimationChannel().setTargetNode(face).setTargetPath("weights").setSampler(sampler))
  const skin = () => {
    const joint = document.createNode("Joint")
    scene.addChild(joint)
    face.setSkin(document.createSkin().addJoint(joint))
    primitive
      .setAttribute(
        "JOINTS_0",
        document.createAccessor().setBuffer(buffer).setType("VEC4").setArray(new Uint8Array(16)),
      )
      .setAttribute("WEIGHTS_0", stream("VEC4", repeated(1, 0, 0, 0)))
    return joint
  }
  return { document, mesh, face, scene, clip, sampler, primitive, move, lift, stream, repeated, skin }
}
const bytesOf = (document: Document) => Effect.promise(() => new WebIO().writeBinary(document))
const read = (document: Document) => bytesOf(document).pipe(Effect.flatMap((bytes) => glb(bytes)))

it.effect("keeps named rest weights per occurrence and samples a weights-only clip by target", () =>
  Effect.gen(function* () {
    const { document, mesh, scene } = panel()
    scene.addChild(document.createNode("Twin").setMesh(mesh))
    const model = yield* read(document)
    const first = model.scene?.parts[0]?.morph?.geometry
    expect(first).toBeDefined()
    expect(model.scene?.parts[1]?.morph?.geometry).toBe(first)
    expect(model.scene?.nodes.map((n) => n.morphs)).toEqual([
      [
        { name: "Move", weight: 0 },
        { name: "Lift", weight: 0.5 },
      ],
      [
        { name: "Move", weight: 0.25 },
        { name: "Lift", weight: 0 },
      ],
    ])
    expect(model.positions.slice(0, 3)).toEqual(new Float32Array([-0.5, 0, 0]))
    expect(model.positions.slice(12, 15)).toEqual(new Float32Array([-0.25, -0.5, 0]))
    expect(model.scene?.clips["Wave"]?.duration).toBe(1)
    const at = (value: Space.Pose) => Result.getOrThrow(pose(model, value, "model")).nodes.map((p) => p.weights)
    expect(at({})).toEqual([
      [0, 0.5],
      [0.25, 0],
    ])
    expect(at({ animation: { clip: "Wave", time: -0.25 } })).toEqual([
      [0.75, 0.25],
      [0.25, 0],
    ])
    expect(at({ animation: { clip: "Wave", time: 3, loop: false } })).toEqual([
      [1, 0],
      [0.25, 0],
    ])
    expect(
      at({
        animation: { clip: "Wave", time: 0.25 },
        nodes: { Face: { morphs: { Move: 0 } }, Twin: { morphs: { Lift: -1, Move: 1.25 } } },
      }),
    ).toEqual([
      [0, 0.75],
      [1.25, -1],
    ])
    const bad = Space.nodePlacement(model, "Face", { nodes: { Face: { morphs: { Smile: 1 } } } })
    expect(Result.isFailure(bad) && bad.failure).toMatchObject({
      field: "morphs",
      named: "Smile",
      at: "model.nodes.Face.morphs",
    })
    expect(Result.isFailure(bad) && bad.failure.message).toContain("Move, Lift")
    expect(Schema.is(Space.Pose)({ nodes: { Face: { morphs: { Move: Infinity } } } })).toBe(false)
  }),
)

it.effect("reads STEP and cubic vectors, reserving authored keys for duplicated and unnamed targets", () =>
  Effect.gen(function* () {
    const { document, move, lift, stream, sampler } = panel()
    move.setName("target 1")
    lift.setName("")
    sampler.setInterpolation("STEP")
    const at = (model: Space.Mesh) =>
      Result.getOrThrow(pose(model, { animation: { clip: "Wave", time: 0.5 } }, "model")).nodes[0]?.weights
    const held = yield* read(document)
    expect(held.scene?.nodes[0]?.morphs?.map((m) => m.name)).toEqual(["target 1", "target 1#"])
    expect(at(held)).toEqual([0, 1])
    move.setName("A")
    lift.setName("A")
    sampler.setInterpolation("CUBICSPLINE").setOutput(stream("SCALAR", [0, 0, 0, 1, 2, 0, 0, 2, 1, 0, 0, 0]))
    const cubic = yield* read(document)
    expect(cubic.scene?.nodes[0]?.morphs?.map((m) => m.name)).toEqual(["A [0]", "A [1]"])
    expect(at(cubic)).toEqual([0.75, 0.25])
    sampler.setOutput(stream("SCALAR", [1, 2]))
    expect((yield* Effect.flip(read(document))).message).toContain("12 scalar morph weights")
  }),
)

it.effect("releases one target independently on immutable builders", () =>
  Effect.gen(function* () {
    const model = Space.file("panel.glb")
    const Stage = Space.view({
      name: "PanelStage",
      view: (h) => {
        const a = h.mesh(model).pose({ nodes: { Face: { visible: true, morphs: { Move: 1, Lift: 0.25 } } } })
        const b = a.nodes({ Face: { morphs: { Move: 0 } } })
        return h.world
          .camera(camera)
          .children(a, b, b.nodes({ Face: { morphs: { Move: undefined } } }), a.nodes({ Face: { morphs: undefined } }))
      },
    })
    const Picture = Video.view({ name: "PanelPicture", view: (h) => h.space(Stage(h, {})) })
    const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things.map((t) => "nodes" in t && t.nodes?.["Face"])).toEqual([
      { visible: true, morphs: { Move: 1, Lift: 0.25 } },
      { visible: true, morphs: { Move: 0, Lift: 0.25 } },
      { visible: true, morphs: { Lift: 0.25 } },
      { visible: true },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("morphs before fields and joints, sharing split material runs across seeks", () =>
  Effect.gen(function* () {
    const { document, skin, clip, stream } = panel()
    const joint = skin()
    const turn = document
      .createAnimationSampler()
      .setInput(stream("SCALAR", [0, 1]))
      .setOutput(stream("VEC4", [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]))
    clip
      .addSampler(turn)
      .addChannel(document.createAnimationChannel().setTargetNode(joint).setTargetPath("rotation").setSampler(turn))
    const model = yield* read(document)
    const split = { ...model, surfaces: [{ triangles: 1 }, { triangles: 1 }] }
    const Stretch = Deform.field("Stretch", { params: Schema.Finite, map: ([x, y, z], by) => [x * by, y, z] })
    const drawer = yield* source("Animated", { meshes: { model, split }, fields: [Stretch] })[PrepareId]
    const draw = Effect.fnUntraced(function* (time: number, mesh: "model" | "split" = "model", stretch = false) {
      const image = canvas()
      yield* drawer.fill(image, {
        camera,
        things: [
          {
            mesh,
            color: "#FFFFFF",
            animation: { clip: "Wave", time, loop: false },
            ...(stretch ? { deformation: { name: "Stretch", params: 2 } } : {}),
          },
          { mesh, color: "#FFFFFF", position: [-2, 0, 0], nodes: { Face: { morphs: { Move: 0, Lift: -1 } } } },
        ],
      })
      return image.rgba
    })
    const opened = yield* draw(1)
    expect(pixel(opened, 60, 40)).toBe(255)
    expect(pixel(opened, 80, 60)).toBe(0)
    expect(pixel(opened, 20, 80)).toBe(255)
    expect(yield* draw(1, "split")).toEqual(opened)
    expect(pixel(yield* draw(1, "split", true), 60, 20)).toBe(255)
    expect(pixel(yield* draw(0.5), 60, 46)).toBe(255)
    expect(yield* draw(1)).toEqual(opened)
    const error = yield* Effect.flip(
      drawer.fill(canvas(), {
        camera,
        things: [{ mesh: "model", color: "white", nodes: { Face: { morphs: { Wrong: 1 } } } }],
      }),
    )
    expect(error.reason).toMatchObject({ field: "morphs", at: "things[0].nodes.Face.morphs", named: "Wrong" })
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports sampled morphs from a file in a prepared film, separately for each copy", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const file = path.join(directory, "face.glb")
    yield* fs.writeFile(file, yield* bytesOf(panel().document))
    const model = Space.file(file)
    const Stage = Space.view({
      name: "FaceStage",
      view: (h) =>
        h.world.camera(camera).children(
          h
            .mesh(model)
            .animation([
              { clip: "Wave", time: -0.25, weight: 0.5 },
              { clip: "Wave", time: 2, loop: false, weight: 0.5 },
            ])
            .nodes({ Face: { animation: { clip: "Wave", time: 0.125, weight: 0.5 }, morphs: { Lift: 0 } } }),
          h.mesh(model).nodes({ Face: { visible: false } }),
          h.mesh(model).nodes({ Face: { morphs: { Missing: 1 } } }),
        ),
    })
    const Picture = Video.view({ name: "FacePicture", view: (h) => h.space(Stage(h, {})) })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { ...viewport, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Picture, { length: "1 second" }),
      }),
    )
    const inspection = yield* Movie.inspect(prepared, Film.FrameIndex.make(0))
    expect(inspection.layout.flatMap((n) => n.animations ?? [])).toEqual([
      { at: "things[0]", copies: 1, clip: "Wave", time: 0.75, weight: 0.5, matchedTracks: 1 },
      { at: "things[0]", copies: 1, clip: "Wave", time: 1, weight: 0.5, matchedTracks: 1 },
      { at: "things[0]", copies: 1, clip: "Wave", time: 0.125, weight: 0.5, root: "Face", matchedTracks: 1 },
    ])
    expect(inspection.layout.flatMap((n) => n.poseIssues ?? [])).toMatchObject([
      { _tag: "InvalidPartError", at: "things[2].nodes.Face.morphs", field: "morphs", named: "Missing" },
    ])
    expect(inspection.layout.flatMap((n) => n.morphs ?? [])).toEqual([
      {
        at: "things[0]",
        name: "Face",
        visible: true,
        copies: 1,
        targets: [
          { name: "Move", weight: 0.5 },
          { name: "Lift", weight: 0 },
        ],
      },
      {
        at: "things[1]",
        name: "Face",
        visible: false,
        copies: 1,
        targets: [
          { name: "Move", weight: 0 },
          { name: "Lift", weight: 0.5 },
        ],
      },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("moves a rigid silhouette and its shadow together with no state between frames", () =>
  Effect.gen(function* () {
    const { document } = panel()
    const actor = yield* read(document)
    const drawer = yield* source("Silhouette", { meshes: { actor, wall: Space.plane({ width: 10, height: 10 }) } })[
      PrepareId
    ]
    const draw = Effect.fnUntraced(function* (move: number) {
      const image = canvas()
      yield* drawer.fill(image, {
        camera,
        light: { direction: [1, 0, 1], ambient: 0.1, shadow: { softness: 0 } },
        things: [
          { mesh: "wall", color: "#FFFFFF", shadow: false },
          {
            mesh: "actor",
            position: [0, 0, 2],
            color: "#FF0000",
            nodes: { Face: { morphs: { Move: move, Lift: 0 } } },
          },
        ],
      })
      return image.rgba
    })
    const before = yield* draw(0)
    const after = yield* draw(1)
    expect(pixel(before, 20, 60, 0)).toBeLessThan(pixel(after, 20, 60, 0) - 40)
    expect(pixel(after, 40, 60, 0)).toBeLessThan(pixel(before, 40, 60, 0) - 40)
    expect(pixel(before, 60, 60, 1)).toBeLessThan(pixel(after, 60, 60, 1) - 40)
    expect(pixel(after, 80, 60, 1)).toBeLessThan(pixel(before, 80, 60, 1) - 40)
    expect(yield* draw(0)).toEqual(before)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("morphs normals, UVs, colors and mask alpha on the same vertices", () =>
  Effect.gen(function* () {
    const { document, primitive, move, lift, stream, repeated } = panel()
    primitive
      .setAttribute("TEXCOORD_0", stream("VEC2", repeated(0.25, 0.5)))
      .setAttribute("COLOR_0", stream("VEC4", repeated(1, 1, 1, 1)))
      .setAttribute("TANGENT", stream("VEC4", repeated(1, 0, 0, 1)))
      .setMaterial(document.createMaterial().setBaseColorFactor([0, 0, 0, 1]).setAlphaMode("MASK"))
    move
      .setAttribute("TEXCOORD_0", stream("VEC2", repeated(0.5, 0)))
      .setAttribute("NORMAL", stream("VEC3", repeated(0, 1, -1)))
      .setAttribute("TANGENT", stream("VEC3", repeated(-1, 0, 1)))
      .setAttribute("COLOR_0", stream("VEC3", repeated(-1, 0, 0)))
    lift.setAttribute("COLOR_0", stream("VEC4", repeated(0, 0, 0, -1)))
    const actor = yield* read(document)
    const flag: Named = {
      width: 2,
      height: 1,
      sampling: "pixelated",
      rgba: Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 255]),
    }
    const drawer = yield* source("Mask", { meshes: { actor }, textures: { flag } })[PrepareId]
    const draw = Effect.fnUntraced(function* (Move: number, Lift: number, texture: boolean, unlit: boolean) {
      const image = canvas()
      yield* drawer.fill(image, {
        camera,
        light: { direction: [0, 0, 1], ambient: 0 },
        things: [
          {
            mesh: "actor",
            color: "#FFFFFF",
            nodes: { Face: { morphs: { Move, Lift } } },
            material: { unlit, matte: true },
            ...(texture ? { texture: "flag" } : {}),
          },
        ],
      })
      const offset = ((60 - Lift * 20) * 120 + 60 + Move * 20) * 4
      return Array.from(image.rgba.subarray(offset, offset + 4))
    })
    expect(yield* draw(0, 0, true, true)).toEqual([255, 0, 0, 255])
    expect(yield* draw(1, 0, true, true)).toEqual([0, 0, 255, 255])
    expect(yield* draw(1, 0, false, true)).toEqual([0, 255, 255, 255])
    expect((yield* draw(1, 0, false, false))[1]).toBeLessThan(40)
    expect((yield* draw(1, 1, false, true))[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect("allows an unchanged primitive beside animated geometry and rejects mismatched weights and offsets", () =>
  Effect.gen(function* () {
    const { document, mesh, face, stream, move } = panel()
    const fixed = document.createPrimitive().setAttribute("POSITION", stream("VEC3", [-1, -1, 0, 0, 0, 0, -1, 0, 0]))
    mesh.addPrimitive(fixed)
    const mixed = yield* read(document)
    expect(mixed.scene?.parts[1]?.morph).toBeUndefined()
    face.setWeights([1])
    expect((yield* Effect.flip(read(document))).message).toContain("2 entries")
    face.setWeights([])
    move.setAttribute("POSITION", stream("VEC3", [0, 0, 0]))
    expect((yield* Effect.flip(read(document))).message).toContain("4 offsets")
  }),
)

it.effect.skipIf(!spaceReady)("keeps skin indices local and samples only the vertices owned by each mixed part", () =>
  Effect.gen(function* () {
    const { document, mesh, primitive, skin, stream, repeated } = panel()
    skin()
    // The fixed triangle precedes the animated square and follows a different joint.
    const joint = document.createNode("Fixed")
    document.getRoot().listSkins()[0]?.addJoint(joint)
    document.getRoot().listScenes()[0]?.addChild(joint)
    const triangle = document
      .createPrimitive()
      .setAttribute("POSITION", stream("VEC3", [-2, -0.5, 0, -1, -0.5, 0, -1.5, 0.5, 0]))
      .setAttribute(
        "JOINTS_0",
        document
          .createAccessor()
          .setBuffer(document.getRoot().listBuffers()[0] ?? null)
          .setType("VEC4")
          .setArray(new Uint8Array(repeated(1, 0, 0, 0).slice(0, 12))),
      )
      .setAttribute("WEIGHTS_0", stream("VEC4", repeated(1, 0, 0, 0).slice(0, 12)))
    mesh.removePrimitive(primitive).addPrimitive(triangle).addPrimitive(primitive)
    const model = yield* read(document)
    let samples = 0
    const Field = Deform.field("Count", {
      params: Schema.Finite,
      map: ([x, y, z]) => {
        samples++
        return [x, y, z]
      },
    })
    const drawer = yield* source("Mixed", { meshes: { model }, fields: [Field] })[PrepareId]
    const image = canvas()
    yield* drawer.fill(image, {
      camera,
      things: [
        {
          mesh: "model",
          color: "white",
          nodes: { Face: { morphs: { Move: 1, Lift: 0 } }, Joint: { position: [0, 1, 0] } },
          deformation: { name: "Count", params: 0 },
        },
      ],
    })
    expect(pixel(image.rgba, 30, 60)).toBe(255)
    expect(pixel(image.rgba, 80, 40)).toBe(255)
    // Each vertex requires a centre and three pairs of direction samples.
    expect(samples).toBe(7 * 7)
  }).pipe(Effect.provide(services)),
)
