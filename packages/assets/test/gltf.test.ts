import { glb, gltf } from "../src/gltf.ts"
import { expect, it } from "@effect/vitest"
import { Format, WebIO } from "@gltf-transform/core"
import { EXTMeshoptCompression, KHRDracoMeshCompression } from "@gltf-transform/extensions"
import { createEncoderModule } from "draco3dgltf"
import { Effect, FileSystem, Path } from "effect"
import { MeshoptEncoder } from "meshoptimizer"
import { Assets, Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { square } from "../../../tests/fixtures/gltf.ts"

it.effect("reads meshes compressed with Draco and with meshopt, as exporters and gltf-transform write them", () =>
  Effect.gen(function* () {
    const plain = yield* Effect.promise(() => new WebIO().writeBinary(square().document))
    const expected = yield* glb(plain)

    const drawn = square().document
    drawn.createExtension(KHRDracoMeshCompression).setRequired(true)
    const draco = yield* Effect.promise(async () =>
      new WebIO()
        .registerExtensions([KHRDracoMeshCompression])
        .registerDependencies({ "draco3d.encoder": await createEncoderModule() })
        .writeBinary(drawn),
    )
    const fromDraco = yield* glb(draco)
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
    const fromMeshopt = yield* glb(meshopt)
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
    const mesh = yield* gltf(JSON.stringify(document))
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
    const mesh = yield* glb(yield* Effect.promise(() => new WebIO().writeBinary(document)))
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
    const mesh = yield* Space.read(Assets.model(path.join(directory, "square.gltf")))
    expect(Array.from(mesh.surfaces?.[0]?.image ?? [])).toEqual(Array.from(picture))

    // A picture it names that isn't there says which file it couldn't read.
    yield* fs.remove(path.join(directory, "paint.png"))
    const missing = yield* Effect.flip(Space.read(Assets.model(path.join(directory, "square.gltf"))))
    expect(missing.reason).toMatchObject({ _tag: "MeshUnreadableError", path: path.join(directory, "paint.png") })
  }).pipe(Effect.scoped, Effect.provide(services)),
)
