import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Assets, Resvg, Scene, Space } from "corte"
import { fonts, services, spaceBuild, withGpu } from "./support.ts"
import * as MeshFiles from "../packages/core/src/internal/mesh-files.ts"

// A square two units across, facing +z, as glTF: four corners, two triangles, a red material,
// and a node that moves it half a unit along x.
const quad = () => {
  const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3])
  const binary = new Uint8Array(positions.byteLength + indices.byteLength)
  binary.set(new Uint8Array(positions.buffer), 0)
  binary.set(new Uint8Array(indices.buffer), positions.byteLength)
  const document = (uri?: string) => ({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [0.5, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
    ],
    buffers: [{ byteLength: binary.byteLength, ...(uri === undefined ? {} : { uri }) }],
  })
  return { binary, document }
}

/** A GLB: its header, its JSON chunk padded with spaces, its binary chunk padded with zeros. */
const glbOf = (json: string, binary: Uint8Array) => {
  const text = new TextEncoder().encode(json)
  const jsonLength = Math.ceil(text.length / 4) * 4
  const binaryLength = Math.ceil(binary.length / 4) * 4
  const bytes = new Uint8Array(12 + 8 + jsonLength + 8 + binaryLength)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode("glTF"), 0)
  view.setUint32(4, 2, true)
  view.setUint32(8, bytes.length, true)
  view.setUint32(12, jsonLength, true)
  bytes.set(new TextEncoder().encode("JSON"), 16)
  bytes.fill(0x20, 20, 20 + jsonLength)
  bytes.set(text, 20)
  view.setUint32(20 + jsonLength, binaryLength, true)
  bytes.set(new TextEncoder().encode("BIN\0"), 24 + jsonLength)
  bytes.set(binary, 28 + jsonLength)
  return bytes
}

const cube = `# a cube, its faces as quads, one corner named from the end
v -1 -1 -1 1 0 0
v 1 -1 -1 1 0 0
v 1 1 -1 1 0 0
v -1 1 -1 1 0 0
v -1 -1 1 0 0 1
v 1 -1 1 0 0 1
v 1 1 1 0 0 1
v -1 1 1 0 0 1
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 4 8 7 3
f 1 5 8 4
f 2 3 7 -3
`

const bounds = (mesh: Space.Mesh) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  mesh.positions.forEach((value, index) => {
    low[index % 3] = Math.min(low[index % 3] ?? 0, value)
    high[index % 3] = Math.max(high[index % 3] ?? 0, value)
  })
  return { low, high }
}

it.effect("reads OBJ faces of any size, colors and normals, and says what's wrong with a broken one", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.obj(cube)
    expect(mesh.triangles.length / 3).toBe(12)
    expect(mesh.doubleSided).toBe(true)
    // The vertices' colors: the back face red, the front one blue.
    expect(Array.from((mesh.colors ?? []).slice(0, 3))).toEqual([1, 0, 0])
    expect(bounds(mesh)).toEqual({ low: [-1, -1, -1], high: [1, 1, 1] })
    // Normals it names win over smooth ones.
    const named = yield* MeshFiles.obj("v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 -1\nf 1//1 2//1 3//1\n")
    expect(Array.from(named.normals.slice(0, 3))).toEqual([0, 0, -1])
    const smooth = yield* MeshFiles.obj("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
    expect(Array.from(smooth.normals.slice(0, 3))).toEqual([0, 0, 1])

    const broken = yield* Effect.flip(MeshFiles.obj("v 0 0 0\nf 1 2 3\n"))
    expect(broken).toMatchObject({
      _tag: "SpaceError",
      reason: { _tag: "InvalidObjError", issue: "A face names vertex 2, and there are 1" },
    })
    expect((yield* Effect.flip(MeshFiles.obj("# nothing\n"))).message).toBe("The OBJ has no faces")
  }),
)

it.effect("reads a mesh file into a mesh, sized as its source sizes it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    yield* fs.writeFileString(path.join(directory, "cube.obj"), cube)
    const read = yield* Space.read(Space.file(path.join(directory, "cube.obj"), { size: 4 }))
    expect(bounds(read)).toEqual({ low: [-2, 0, -2], high: [2, 4, 2] })
    const missing = yield* Effect.flip(Space.read(Space.file(path.join(directory, "gone.obj"))))
    expect(missing.reason._tag).toBe("MeshUnreadableError")

    // glTF with its buffer beside it, and GLB, read as their parsers read them, colors included.
    const { binary, document } = quad()
    yield* fs.writeFileString(path.join(directory, "quad.gltf"), JSON.stringify(document("quad.bin")))
    yield* fs.writeFile(path.join(directory, "quad.bin"), binary)
    yield* fs.writeFile(path.join(directory, "quad.glb"), glbOf(JSON.stringify(document()), binary))
    const parsed = yield* MeshFiles.glb(glbOf(JSON.stringify(document()), binary))
    for (const name of ["quad.gltf", "quad.glb"]) {
      const quadRead = yield* Space.read(Space.file(path.join(directory, name)))
      expect(quadRead.positions).toEqual(parsed.positions)
      expect(quadRead.colors).toEqual(parsed.colors)
      // Sized, each format stands on the ground, centered, its longest side `size` across.
      expect(bounds(yield* Space.read(Space.file(path.join(directory, name), { size: 4 })))).toEqual({
        low: [-2, 0, 0],
        high: [2, 4, 0],
      })
    }

    // A skinned GLB keeps its skeleton and its clips, sized or not.
    yield* fs.writeFile(path.join(directory, "bending.glb"), bending())
    for (const size of [undefined, 2]) {
      const bent = yield* Space.read(
        Space.file(path.join(directory, "bending.glb"), size === undefined ? {} : { size }),
      )
      expect(bent.skin?.bones.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
      expect(bent.skin?.clips["bend"]?.duration).toBe(1)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect(
  "reads glTF and GLB: buffers embedded or in one file, placed by their nodes, colored by their materials",
  () =>
    Effect.gen(function* () {
      const { binary, document } = quad()
      let encoded = ""
      for (const byte of binary) encoded += String.fromCharCode(byte)
      const embedded = yield* MeshFiles.gltf(
        JSON.stringify(document(`data:application/octet-stream;base64,${btoa(encoded)}`)),
      )
      expect(embedded.triangles.length / 3).toBe(2)
      expect(bounds(embedded)).toEqual({ low: [-0.5, -1, 0], high: [1.5, 1, 0] })
      expect(Array.from((embedded.colors ?? []).slice(0, 3))).toEqual([1, 0, 0])
      // No normals in the file: worked out from the triangles, facing +z.
      expect(Array.from(embedded.normals.slice(0, 3))).toEqual([0, 0, 1])

      const packed = yield* MeshFiles.glb(glbOf(JSON.stringify(document()), binary))
      expect(packed.positions).toEqual(embedded.positions)
      expect((yield* Effect.flip(MeshFiles.glb(new Uint8Array(64)))).message).toBe(
        "This isn't a GLB: it doesn't start with glTF",
      )
      expect((yield* Effect.flip(MeshFiles.gltf(JSON.stringify(document("quad.bin"))))).message).toBe(
        "The glTF's buffer \"quad.bin\" isn't embedded",
      )
    }),
)

it.effect.skipIf(!spaceBuild)(
  "fits a model to a size, standing on the ground, and draws both sides only of meshes that ask",
  () =>
    Effect.gen(function* () {
      const fitted = MeshFiles.fit(yield* MeshFiles.obj(cube), { size: 4 })
      expect(bounds(fitted)).toEqual({ low: [-2, 0, -2], high: [2, 4, 2] })

      // A square facing away from the camera: hidden one-sided, drawn two-sided.
      const away = Space.extrude({
        shape: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
        depth: 0,
      })
      const back: Space.Mesh = { ...away, triangles: away.triangles.slice(0, 6) }
      const World = Space.source("World", { meshes: { one: back, two: { ...back, doubleSided: true } } })
      const drawer = yield* World.prepare
      const covered = Effect.fnUntraced(function* (mesh: string) {
        const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 0, -5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh, color: "#FFFFFF" }],
        })
        return canvas.rgba.filter((_, index) => index % 4 === 3 && _ > 0).length
      })
      expect(yield* covered("one")).toBe(0)
      expect(yield* covered("two")).toBeGreaterThan(300)
    }).pipe(Effect.provide(withGpu)),
)

it.effect.skipIf(!spaceBuild)("loads models from files with the composition's assets, and names the one it can't", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const { binary, document } = quad()
    yield* fs.writeFileString(path.join(directory, "cube.obj"), cube)
    yield* fs.writeFileString(path.join(directory, "quad.gltf"), JSON.stringify(document("quad.bin")))
    yield* fs.writeFile(path.join(directory, "quad.bin"), binary)
    yield* fs.writeFile(path.join(directory, "quad.glb"), glbOf(JSON.stringify(document()), binary))
    const Models = Space.source("Models", {
      meshes: {
        cube: Space.file(path.join(directory, "cube.obj"), { size: 1 }),
        split: Space.file(path.join(directory, "quad.gltf")),
        packed: Space.file(path.join(directory, "quad.glb")),
      },
    })
    const loaded = yield* Assets.load({ ...fonts, sources: [Models] }, { fps: 30, width: 120 })
    const canvas = Resvg.prepare(loaded)
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } }
    for (const mesh of ["cube", "split", "packed"] as const) {
      const pixels = yield* canvas.rgba(
        Scene.Frame({
          width: 120,
          height: 120,
          root: Scene.Group({
            children: [
              Scene.Pixels({
                ...Models.with({
                  camera,
                  light: { direction: [0, 0, 1], ambient: 1 },
                  things: [{ mesh, color: "#FFFFFF" }],
                }),
                x: 0,
                y: 0,
                width: 120,
                height: 120,
              }),
            ],
          }),
        }),
      )
      // Just above the middle of the picture, every model is there: the fitted cube stands on y = 0.
      expect(pixels[(50 * 120 + 62) * 4 + 3]).toBe(255)
    }

    const Missing = Space.source("Missing", { meshes: { ghost: Space.file(path.join(directory, "ghost.obj")) } })
    const failed = yield* Effect.flip(Assets.load({ ...fonts, sources: [Missing] }, { fps: 30, width: 120 }))
    expect(failed).toMatchObject({
      _tag: "SourceError",
      source: "Missing",
      reason: { _tag: "PartUnreadableError", part: "ghost", cause: { reason: { _tag: "MeshUnreadableError" } } },
    })
    expect(failed.message).toContain('Cannot load "ghost"')
  }).pipe(Effect.scoped, Effect.provide(withGpu)),
)

// A strip two units tall on two bones, the upper one at y = 1, and a clip that bends it a quarter
// turn round z over a second: the strip's top swings over to the left.
const bending = () => {
  const positions = new Float32Array([-0.1, 0, 0, 0.1, 0, 0, -0.1, 1, 0, 0.1, 1, 0, -0.1, 2, 0, 0.1, 2, 0])
  const indices = new Uint16Array([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4])
  const joints = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
  const weights = new Float32Array(Array.from({ length: 6 }, () => [1, 0, 0, 0]).flat())
  const inverse = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1,
  ])
  const times = new Float32Array([0, 1])
  const turns = new Float32Array([0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2])
  const parts = [positions, indices, joints, weights, inverse, times, turns]
  const offsets = [0]
  for (const [index, part] of parts.entries()) offsets.push((offsets[index] ?? 0) + part.byteLength)
  const binary = new Uint8Array(offsets[parts.length] ?? 0)
  parts.forEach((part, index) => binary.set(new Uint8Array(part.buffer), offsets[index] ?? 0))
  const view = (index: number) => ({
    buffer: 0,
    byteOffset: offsets[index] ?? 0,
    byteLength: parts[index]?.byteLength ?? 0,
  })
  const document = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { mesh: 0, skin: 0 },
      { name: "root", children: [2] },
      { name: "tip", translation: [0, 1, 0] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 1 }] }],
    skins: [{ joints: [1, 2], inverseBindMatrices: 4 }],
    animations: [
      {
        name: "bend",
        channels: [{ sampler: 0, target: { node: 2, path: "rotation" } }],
        samplers: [{ input: 5, output: 6 }],
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 6, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 12, type: "SCALAR" },
      { bufferView: 2, componentType: 5121, count: 6, type: "VEC4" },
      { bufferView: 3, componentType: 5126, count: 6, type: "VEC4" },
      { bufferView: 4, componentType: 5126, count: 2, type: "MAT4" },
      { bufferView: 5, componentType: 5126, count: 2, type: "SCALAR" },
      { bufferView: 6, componentType: 5126, count: 2, type: "VEC4" },
    ],
    bufferViews: parts.map((_, index) => view(index)),
    buffers: [{ byteLength: binary.byteLength }],
  }
  return glbOf(JSON.stringify(document), binary)
}

it.effect("reads a glTF skin: its joints, weights and bones, and its animations as clips", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.glb(bending())
    expect(mesh.skin?.jointBones).toEqual([1, 2])
    expect(mesh.skin?.bones.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
    expect(mesh.skin?.clips["bend"]?.duration).toBe(1)
    expect([...(mesh.skin?.joints.subarray(16, 20) ?? [])]).toEqual([1, 0, 0, 0])
    // Fitting a skinned mesh moves it after it's bent, not its vertices.
    const fitted = MeshFiles.fit(mesh, { size: 1 })
    expect(fitted.positions).toEqual(mesh.positions)
    expect(fitted.placed?.[0]).toBeCloseTo(0.5)
  }),
)

it.effect.skipIf(!spaceBuild)("bends a skinned mesh as its clip says, at the time a thing plays it", () =>
  Effect.gen(function* () {
    const Bent = Space.source("Bent", { meshes: { strip: yield* MeshFiles.glb(bending()) } })
    const drawer = yield* Bent.prepare
    const draw = (time: number) =>
      Effect.gen(function* () {
        const canvas = { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 1, 5], target: [0, 1, 0], projection: { kind: "orthographic", height: 4 } },
          light: { direction: [0, 0, 1], ambient: 1 },
          things: [{ mesh: "strip", color: "#FFFFFF", animation: { clip: "bend", time } }],
        })
        return (x: number, y: number) => canvas.rgba[(y * 100 + x) * 4 + 3] ?? 0
      })
    const straight = yield* draw(0)
    const bent = yield* draw(0.999)
    // Upright, the tip is above the middle; bent, it lies off to the left at the middle's height.
    expect(straight(50, 30)).toBe(255)
    expect(bent(50, 30)).toBe(0)
    expect(straight(35, 50)).toBe(0)
    expect(bent(35, 50)).toBe(255)
    const missing = yield* Effect.flip(
      Effect.gen(function* () {
        const canvas = { width: 10, height: 10, rgba: new Uint8Array(400) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh: "strip", color: "#FFFFFF", animation: { clip: "wave", time: 0 } }],
        })
      }),
    )
    expect(missing.message).toContain('has no clip "wave"; it has bend')
  }).pipe(Effect.provide(withGpu)),
)

it.effect("keeps a glTF's base color texture as it's encoded, for its source to decode", () =>
  Effect.gen(function* () {
    const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0])
    const coordinates = new Float32Array([0, 1, 1, 1, 1, 0])
    const picture = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])
    const parts = [positions, coordinates, picture]
    const offsets = [0]
    for (const [index, part] of parts.entries()) offsets.push((offsets[index] ?? 0) + part.byteLength)
    const binary = new Uint8Array(offsets[parts.length] ?? 0)
    parts.forEach((part, index) => binary.set(new Uint8Array(part.buffer), offsets[index] ?? 0))
    const document = {
      asset: { version: "2.0" },
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      textures: [{ source: 0 }],
      images: [{ bufferView: 2, mimeType: "image/png" }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
      ],
      bufferViews: parts.map((part, index) => ({
        buffer: 0,
        byteOffset: offsets[index] ?? 0,
        byteLength: part.byteLength,
      })),
      buffers: [{ byteLength: binary.byteLength }],
    }
    const mesh = yield* MeshFiles.glb(glbOf(JSON.stringify(document), binary))
    expect([...(mesh.image ?? [])]).toEqual([...picture])
    expect([...(mesh.uvs ?? [])]).toEqual([...coordinates])
  }),
)
