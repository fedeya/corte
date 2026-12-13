import { expect, it } from "@effect/vitest"
import { Document, Format, WebIO } from "@gltf-transform/core"
import { EXTMeshoptCompression, KHRDracoMeshCompression } from "@gltf-transform/extensions"
import { createEncoderModule } from "draco3dgltf"
import { Effect, FileSystem, Path, Result, Schema } from "effect"
import { MeshoptEncoder } from "meshoptimizer"
import { Deform, Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as MeshFiles from "../src/space/mesh-files.ts"
import { paletteOf, pose } from "../src/space/pose.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { source } from "../src/space/source.ts"
import { PrepareId } from "../src/pixels/sources.ts"

// glTF read by glTF Transform: the files exporters write that Space's own reader couldn't, and
// skeletons posed as glTF samples their clips.

/** A square two units across, facing +z, as a glTF Transform document, its normals given. */
const square = () => {
  const document = new Document()
  const buffer = document.createBuffer()
  const accessor = (type: "VEC3" | "SCALAR", array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 1, 2, 0, 2, 3])))
  const node = document.createNode().setMesh(document.createMesh().addPrimitive(primitive))
  document.createScene().addChild(node)
  return { document, node }
}

it.effect("reads meshes compressed with Draco and with meshopt, as exporters and gltf-transform write them", () =>
  Effect.gen(function* () {
    const plain = yield* Effect.promise(() => new WebIO().writeBinary(square().document))
    const expected = yield* MeshFiles.glb(plain)

    const drawn = square().document
    drawn.createExtension(KHRDracoMeshCompression).setRequired(true)
    const draco = yield* Effect.promise(async () =>
      new WebIO()
        .registerExtensions([KHRDracoMeshCompression])
        .registerDependencies({ "draco3d.encoder": await createEncoderModule() })
        .writeBinary(drawn),
    )
    const fromDraco = yield* MeshFiles.glb(draco)
    // Draco keeps the triangles, in an order of its own, and moves each point by at most its
    // quantization step: the same triangles, each from its lowest corner, rounded.
    const triangles = (mesh: Space.Mesh) =>
      Array.from({ length: mesh.triangles.length / 3 }, (_, triangle) => {
        const corners = [0, 1, 2].map((corner) => {
          const index = mesh.triangles[triangle * 3 + corner] ?? 0
          return Array.from(mesh.positions.subarray(index * 3, index * 3 + 3), (value) => value.toFixed(3)).join(" ")
        })
        const first = corners.indexOf([...corners].sort()[0] ?? "")
        return [...corners.slice(first), ...corners.slice(0, first)].join(", ")
      }).sort()
    expect(triangles(fromDraco)).toEqual(triangles(expected))

    const packed = square().document
    packed.createExtension(EXTMeshoptCompression).setRequired(true)
    yield* Effect.promise(() => MeshoptEncoder.ready)
    const meshopt = yield* Effect.promise(() =>
      new WebIO()
        .registerExtensions([EXTMeshoptCompression])
        .registerDependencies({ "meshopt.encoder": MeshoptEncoder })
        .writeBinary(packed),
    )
    const fromMeshopt = yield* MeshFiles.glb(meshopt)
    // meshopt loses nothing.
    expect(fromMeshopt.positions).toEqual(expected.positions)
    expect(fromMeshopt.triangles).toEqual(expected.triangles)
    expect(fromMeshopt.normals).toEqual(expected.normals)
  }),
)

it.effect("reads a sparse accessor, the points it changes over the ones it starts from", () =>
  Effect.gen(function* () {
    const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0])
    // The third point raised from y = 1 to y = 3.
    const changed = new Uint16Array([2, 0])
    const values = new Float32Array([1, 3, 0])
    const binary = new Uint8Array(positions.byteLength + 4 + values.byteLength)
    binary.set(new Uint8Array(positions.buffer), 0)
    binary.set(new Uint8Array(changed.buffer), positions.byteLength)
    binary.set(new Uint8Array(values.buffer), positions.byteLength + 4)
    let encoded = ""
    for (const byte of binary) encoded += String.fromCharCode(byte)
    const document = {
      asset: { version: "2.0" },
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: "VEC3",
          max: [1, 3, 0],
          min: [-1, -1, 0],
          sparse: { count: 1, indices: { bufferView: 1, componentType: 5123 }, values: { bufferView: 2 } },
        },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
        { buffer: 0, byteOffset: positions.byteLength, byteLength: 2 },
        { buffer: 0, byteOffset: positions.byteLength + 4, byteLength: values.byteLength },
      ],
      buffers: [{ byteLength: binary.byteLength, uri: `data:application/octet-stream;base64,${btoa(encoded)}` }],
    }
    const mesh = yield* MeshFiles.gltf(JSON.stringify(document))
    expect(Array.from(mesh.positions)).toEqual([-1, -1, 0, 1, -1, 0, 1, 3, 0])
  }),
)

it.effect("turns normals by a node squashed one way so they stay square to its surface", () =>
  Effect.gen(function* () {
    const { document, node } = square()
    // A slope facing up and right, stretched twice as wide.
    const primitive = node.getMesh()?.listPrimitives()[0]
    primitive?.getAttribute("NORMAL")?.setArray(new Float32Array(Array.from({ length: 4 }, () => [1, 1, 0]).flat()))
    node.setScale([2, 1, 1])
    const mesh = yield* MeshFiles.glb(yield* Effect.promise(() => new WebIO().writeBinary(document)))
    // Stretched along x, a surface leans closer to upright: its normal turns toward +y.
    const length = Math.hypot(0.5, 1)
    expect(mesh.normals[0]).toBeCloseTo(0.5 / length, 5)
    expect(mesh.normals[1]).toBeCloseTo(1 / length, 5)
  }),
)

it.effect("reads a glTF's pictures from files beside it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const { document } = square()
    const picture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const texture = document.createTexture().setImage(picture).setMimeType("image/png").setURI("paint.png")
    const primitive = document.getRoot().listMeshes()[0]?.listPrimitives()[0]
    primitive
      ?.setAttribute(
        "TEXCOORD_0",
        document
          .createAccessor()
          .setType("VEC2")
          .setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]))
          .setBuffer(document.getRoot().listBuffers()[0] ?? null),
      )
      .setMaterial(document.createMaterial().setBaseColorTexture(texture))
    const written = yield* Effect.promise(() =>
      new WebIO().writeJSON(document, { basename: "square", format: Format.GLTF }),
    )
    for (const [name, bytes] of Object.entries(written.resources)) {
      yield* fs.writeFile(path.join(directory, name), bytes)
    }
    yield* fs.writeFileString(path.join(directory, "square.gltf"), JSON.stringify(written.json))
    const mesh = yield* Space.read(Space.file(path.join(directory, "square.gltf")))
    expect(Array.from(mesh.surfaces?.[0]?.image ?? [])).toEqual(Array.from(picture))

    // A picture it names that isn't there says which file it couldn't read.
    yield* fs.remove(path.join(directory, "paint.png"))
    const missing = yield* Effect.flip(Space.read(Space.file(path.join(directory, "square.gltf"))))
    expect(missing.reason).toMatchObject({ _tag: "MeshUnreadableError", path: path.join(directory, "paint.png") })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

/** One bone at rest, turned by a clip a quarter turn round z over a second, by `interpolation`. */
const turning = (interpolation: Space.Track["interpolation"], values: ReadonlyArray<number>) => {
  const skin: Space.Skin = {
    joints: new Float32Array(4),
    weights: new Float32Array([1, 0, 0, 0]),
    jointNodes: [0],
    inverseBind: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  }
  const scene: Space.ModelScene = {
    skin,
    nodes: [{ name: "bone", parent: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    parts: [],
    clips: {
      turn: {
        duration: 1,
        tracks: [
          {
            node: 0,
            path: "rotation",
            times: new Float32Array([0, 1]),
            values: new Float32Array(values),
            interpolation,
          },
        ],
      },
    },
  }
  return (time: number) =>
    paletteOf(
      skin,
      Result.getOrThrow(pose({ ...Space.box(), scene }, { animation: { clip: "turn", time } }, "test")).nodes,
    )
}

/** The angle round z, in degrees, a posed joint turns by. */
const angle = (palette: Float32Array) => (Math.atan2(palette[1] ?? 0, palette[0] ?? 0) * 180) / Math.PI

it("turns a bone between keys at an even speed, and along a cubic spline by its keys' tangents", () => {
  const half = Math.SQRT1_2
  const linear = turning("LINEAR", [0, 0, 0, 1, 0, 0, half, half])
  // A quarter of the way through a quarter turn is a quarter of it: 22.5°, not the 21.6° a
  // straight line between the two turns gives.
  expect(angle(linear(0.25))).toBeCloseTo(22.5, 4)

  // A cubic spline's keys: in-tangent, value, out-tangent. With no tangents it eases in and out,
  // so a quarter of the way it has turned less than a quarter.
  const still = [0, 0, 0, 0]
  const eased = turning("CUBICSPLINE", [...still, 0, 0, 0, 1, ...still, ...still, 0, 0, half, half, ...still])
  const quarter = angle(eased(0.25))
  expect(quarter).toBeLessThan(22.5)
  expect(quarter).toBeGreaterThan(0)
  expect(angle(eased(0.5))).toBeCloseTo(45, 0)
})

// The same square on two nodes. An empty parent is the hinge, one unit
// from the lid's centre. No bones, and no material names to tell them apart.
const hinged = () => {
  const { document, node } = square()
  node.setName("Base").setTranslation([0, -1, 0]).setScale([0.5, 0.25, 1])
  const hinge = document.createNode("Hinge")
  const lid = document.createNode("Lid").setMesh(node.getMesh()).setTranslation([1, 0, 0]).setScale([0.5, 0.25, 1])
  document.getRoot().listScenes()[0]?.addChild(hinge.addChild(lid))
  const buffer = document.getRoot().listBuffers()[0] ?? null
  const sampler = document
    .createAnimationSampler()
    .setInput(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("SCALAR")
        .setArray(new Float32Array([0, 1])),
    )
    .setOutput(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("VEC4")
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2])),
    )
  document
    .createAnimation("Open")
    .addSampler(sampler)
    .addChannel(document.createAnimationChannel().setTargetNode(hinge).setTargetPath("rotation").setSampler(sampler))
  return { document, hinge, lid }
}
const imported = (document: Document) =>
  Effect.promise(() => new WebIO().writeBinary(document)).pipe(Effect.flatMap((bytes) => MeshFiles.glb(bytes)))

it.effect("keeps a shared model and samples its hinge in fitted coordinates with overrides", () =>
  Effect.gen(function* () {
    const mesh = yield* imported(hinged().document)
    expect(mesh.scene?.skin).toBeUndefined()
    expect(mesh.scene?.nodes.map((n) => [n.name, n.parent])).toEqual([
      ["Base", -1],
      ["Hinge", -1],
      ["Lid", 1],
    ])
    expect(mesh.scene?.parts[0]?.local).toBe(mesh.scene?.parts[1]?.local)
    expect(mesh.scene?.clips["Open"]?.duration).toBe(1)
    const center = (time: number, loop: boolean) =>
      Result.getOrThrow(Space.nodePlacement(mesh, "Lid", { animation: { clip: "Open", time, loop } }))([0, 0, 0])
    expect(center(2, false)[1]).toBeCloseTo(1)
    expect(center(-1, false)).toEqual([1, 0, 0])
    expect(center(1, true)).toEqual([1, 0, 0])
    expect(center(-0.5, true)[0]).toBeCloseTo(Math.SQRT1_2)
    const moved = Result.getOrThrow(
      Space.nodePlacement(MeshFiles.fit(mesh, { size: 4 }), "Lid", {
        animation: { clip: "Open", time: 0.5 },
        nodes: { Hinge: { position: [1, 0, 0], rotation: [0, 0, 90] }, Lid: { scale: 2 } },
      }),
    )([0.5, 0, 0])
    expect(moved[0]).toBeCloseTo(1)
    expect(moved[1]).toBeCloseTo(6.5)
    expect(center(0, false)).toEqual([1, 0, 0])
    const missing = Space.nodePlacement(mesh, "constructor")
    expect(Result.isFailure(missing) && missing.failure.message).toContain("Base, Hinge, Lid")
  }),
)

it.effect("makes duplicate and unnamed nodes addressable without taking an authored key", () =>
  Effect.gen(function* () {
    const { document, hinge, lid } = hinged()
    hinge.setName("Panel")
    lid.setName("Panel")
    document.getRoot().listScenes()[0]?.addChild(document.createNode("Panel [1]")).addChild(document.createNode())
    const mesh = yield* imported(document)
    expect(mesh.scene?.nodes.map((n) => n.name)).toEqual(["Base", "Panel [1]#", "Panel [2]", "Panel [1]", "node 4"])
    expect(Result.isFailure(Space.nodePlacement(mesh, "Panel"))).toBe(true)
  }),
)

it.effect.skipIf(!spaceReady)(
  "renders independent copies at different times, with the same node placements as inspection",
  () =>
    Effect.gen(function* () {
      const mesh = yield* imported(hinged().document)
      const oneFinish = { ...mesh, surfaces: [{ triangles: 4 }] }
      const split = { ...mesh, surfaces: [{ triangles: 1 }, { triangles: 2 }, { triangles: 1 }] }
      const drawer = yield* source("Hinges", { meshes: { hinged: mesh, oneFinish, split } })[PrepareId]
      const draw = (
        time: number,
        nodes: NonNullable<Space.Pose["nodes"]> = {},
        model: "hinged" | "oneFinish" | "split" = "hinged",
      ) =>
        Effect.gen(function* () {
          const canvas = { width: 160, height: 80, rgba: new Uint8Array(160 * 80 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            things: [
              { mesh: model, color: "#FFFFFF", position: [-2, 0, 0], animation: { clip: "Open", time: 0 } },
              {
                mesh: model,
                color: "#FFFFFF",
                position: [2, 0, 0],
                animation: { clip: "Open", time, loop: false },
                nodes,
              },
            ],
          })
          return canvas.rgba
        })
      const opened = yield* draw(1)
      for (const model of ["oneFinish", "split"] as const) expect(yield* draw(1, {}, model)).toEqual(opened)
      const alpha = (rgba: Uint8Array, x: number, y: number) => rgba[4 * (y * 160 + x) + 3]
      expect(alpha(opened, 60, 40)).toBe(255)
      expect(alpha(opened, 140, 40)).toBe(0)
      expect(alpha(opened, 120, 20)).toBe(255)
      const hidden = yield* draw(1, { Hinge: { visible: false } })
      expect(alpha(hidden, 120, 20)).toBe(0)
      expect(alpha(hidden, 120, 60)).toBe(255)
      expect(yield* draw(0, { Hinge: { rotation: [0, 0, 90] } })).toEqual(opened)
      expect(yield* draw(0)).not.toEqual(opened)
      expect(yield* draw(1)).toEqual(opened)
      const error = yield* Effect.flip(draw(1, { Typo: { visible: false } }))
      expect(error.reason).toMatchObject({ _tag: "InvalidPartError", at: "things[1].nodes", named: "Typo" })
      expect(error.message).toContain("Base, Hinge, Lid")
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("samples a deformation once per rigid part across its material runs", () =>
  Effect.gen(function* () {
    const model = yield* imported(hinged().document)
    const split = { ...model, surfaces: [{ triangles: 1 }, { triangles: 2 }, { triangles: 1 }] }
    let samples = 0
    const Shear = Deform.field("Shear", {
      params: Schema.Finite,
      map: ([x, y, z], by) => {
        samples++
        return [x + by * y, y, z]
      },
    })
    const drawer = yield* source("Panels", { meshes: { model, split }, fields: [Shear] })[PrepareId]
    const draw = Effect.fnUntraced(function* (mesh: "model" | "split", visible = true) {
      const rgba = new Uint8Array(80 * 80 * 4)
      samples = 0
      yield* drawer.fill(
        { width: 80, height: 80, rgba },
        {
          camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh, color: "#FFFFFF", nodes: { Lid: { visible } }, deformation: { name: "Shear", params: 1 } }],
        },
      )
      return { rgba, samples }
    })
    const base = yield* draw("split", false)
    const both = yield* draw("model")
    // Both nodes reuse the same square, but only the lower one should shift left.
    expect(base.samples).toBeGreaterThan(0)
    expect(both.samples).toBe(2 * base.samples)
    expect(both.rgba[4 * (60 * 80 + 20) + 3]).toBe(255)
    expect(both.rgba[4 * (40 * 80 + 60) + 3]).toBe(255)
    expect(yield* draw("split")).toEqual(both)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps local geometry when a deformed model opens from zero scale", () =>
  Effect.gen(function* () {
    const { document, node } = square()
    const pivot = document.createNode("Pivot").setScale([0, 0, 0])
    document.getRoot().listScenes()[0]?.addChild(pivot.addChild(node))
    const model = yield* imported(document)
    const Shift = Deform.field("Shift", { params: Schema.Finite, map: ([x, y, z], by) => [x + by, y, z] })
    const drawer = yield* source("Reveal", { meshes: { model }, fields: [Shift] })[PrepareId]
    const draw = Effect.fnUntraced(function* (scale: number, by?: number) {
      const rgba = new Uint8Array(80 * 80 * 4)
      yield* drawer.fill(
        { width: 80, height: 80, rgba },
        {
          camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
          things: [
            {
              mesh: "model",
              color: "#FFFFFF",
              nodes: { Pivot: { scale } },
              ...(by === undefined ? {} : { deformation: { name: "Shift", params: by } }),
            },
          ],
        },
      )
      return rgba
    })
    const open = yield* draw(1)
    expect(open[4 * (40 * 80 + 25) + 3]).toBe(255)
    expect(yield* draw(1, 0)).toEqual(open)
    expect(yield* draw(0, 0)).toEqual(yield* draw(0))
    const shifted = yield* draw(1, 0.5)
    expect(shifted[4 * (40 * 80 + 25) + 3]).toBe(0)
    expect(shifted[4 * (40 * 80 + 65) + 3]).toBe(255)
    expect(yield* draw(1, 0)).toEqual(open)
  }).pipe(Effect.provide(services)),
)
