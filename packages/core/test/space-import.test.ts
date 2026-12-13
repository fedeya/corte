import { source as spaceSource } from "../src/space/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Result } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Assets, Scene, Space } from "corte-video"
import { fonts, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as MeshFiles from "../src/space/mesh-files.ts"
import { runsOf } from "../src/space/surfaces.ts"
import { PrepareId } from "../src/pixels/sources.ts"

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
      expect(quadRead.surfaces).toEqual(parsed.surfaces)
      // Sized, each format stands on the ground, centered, its longest side `size` across.
      expect(bounds(yield* Space.read(Space.file(path.join(directory, name), { size: 4 })))).toEqual({
        low: [-2, 0, 0],
        high: [2, 4, 0],
      })
    }

    // A skinned GLB keeps its skeleton and its clips, sized or not.
    yield* fs.writeFile(path.join(directory, "bending.glb"), bending())
    for (const size of [undefined, 2]) {
      const bent = yield* Space.read(Space.file(path.join(directory, "bending.glb"), { size }))
      expect(bent.scene?.nodes.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
      expect(bent.scene?.clips["bend"]?.duration).toBe(1)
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
      expect(embedded.colors).toBeUndefined()
      expect(embedded.surfaces?.[0]?.baseColor).toEqual([1, 0, 0])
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

it.effect.skipIf(!spaceReady)(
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
      const World = spaceSource("World", { meshes: { one: back, two: { ...back, doubleSided: true } } })
      const drawer = yield* World[PrepareId]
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
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("loads models from files with the film's assets, and names the one it can't", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const { binary, document } = quad()
    yield* fs.writeFileString(path.join(directory, "cube.obj"), cube)
    yield* fs.writeFileString(path.join(directory, "quad.gltf"), JSON.stringify(document("quad.bin")))
    yield* fs.writeFile(path.join(directory, "quad.bin"), binary)
    yield* fs.writeFile(path.join(directory, "quad.glb"), glbOf(JSON.stringify(document()), binary))
    const Models = spaceSource("Models", {
      meshes: {
        cube: Space.file(path.join(directory, "cube.obj"), { size: 1 }),
        split: Space.file(path.join(directory, "quad.gltf")),
        packed: Space.file(path.join(directory, "quad.glb")),
      },
    })
    const loaded = yield* Assets.load({ ...fonts, sources: [Models] }, { fps: 30, width: 120 })
    const { canvas } = yield* skiaOver(loaded)
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } }
    for (const mesh of ["cube", "split", "packed"] as const) {
      const pixels = yield* canvas.rgba(
        Scene.Frame({
          width: 120,
          height: 120,
          root: Scene.Group({
            children: [
              Scene.Pixels({
                at: { x: 0, y: 0 },
                ...Models.with({
                  camera,
                  light: { direction: [0, 0, 1], ambient: 1 },
                  things: [{ mesh, color: "#FFFFFF" }],
                }),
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

    const Missing = spaceSource("Missing", { meshes: { ghost: Space.file(path.join(directory, "ghost.obj")) } })
    const failed = yield* Effect.flip(Assets.load({ ...fonts, sources: [Missing] }, { fps: 30, width: 120 }))
    expect(failed).toMatchObject({
      _tag: "SourceError",
      source: "Missing",
      reason: { _tag: "PartUnreadableError", part: "ghost", cause: { reason: { _tag: "MeshUnreadableError" } } },
    })
    expect(failed.message).toContain('Cannot load "ghost"')
  }).pipe(Effect.scoped, Effect.provide(services)),
)

// A strip two units tall on two bones, the upper one at y = 1, and a clip that bends it a quarter
// turn round z over a second: the strip's top swings over to the left.
const bending = (clipName = "bend", attached = false) => {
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
      { name: "tip", translation: [0, 1, 0], ...(attached ? { children: [3] } : {}) },
      ...(attached ? [{ name: "Marker", mesh: 1, translation: [0, 1, 0], scale: [1, 0.15, 1] }] : []),
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 1 }] },
      ...(attached ? [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] : []),
    ],
    skins: [{ joints: [1, 2], inverseBindMatrices: 4 }],
    animations: [
      {
        name: clipName,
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
    expect(mesh.scene?.skin?.jointNodes).toEqual([1, 2])
    expect(mesh.scene?.nodes.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
    expect(mesh.scene?.clips["bend"]?.duration).toBe(1)
    const named = yield* MeshFiles.glb(bending("__proto__"))
    expect(Object.keys(named.scene?.clips ?? {})).toEqual(["__proto__"])
    expect([...(mesh.scene?.skin?.joints.subarray(16, 20) ?? [])]).toEqual([1, 0, 0, 0])
    // Fitting a skinned mesh moves it after it's bent, not its vertices.
    const fitted = MeshFiles.fit(mesh, { size: 1 })
    expect(fitted.positions).toEqual(mesh.positions)
    expect(fitted.scene?.fit?.[0]).toBeCloseTo(0.5)
  }),
)

it.effect.skipIf(!spaceReady)("places a rigid attachment and a skinned strip from the same edited joint", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.glb(bending("bend", true))
    const controls: Space.Pose = { animation: { clip: "bend", time: 0 }, nodes: { tip: { rotation: [0, 0, 90] } } }
    const marker = Result.getOrThrow(Space.nodePlacement(mesh, "Marker", controls))([0, 1, 0])
    expect(marker[0]).toBeCloseTo(-1.15)
    expect(marker[1]).toBeCloseTo(1)
    const drawer = yield* spaceSource("Flag", { meshes: { strip: mesh } })[PrepareId]
    const draw = (pose: Space.Pose) =>
      Effect.gen(function* () {
        const canvas = { width: 200, height: 200, rgba: new Uint8Array(200 * 200 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 1, 5], target: [0, 1, 0], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh: "strip", color: "#FFFFFF", ...pose }],
        })
        return canvas.rgba
      })
    const turned = yield* draw(controls)
    expect(turned).toEqual(yield* draw({ animation: { clip: "bend", time: 1, loop: false } }))
    const first = { clip: "bend", time: 0 }
    const last = { clip: "bend", time: 2, loop: false }
    const mix: Space.Pose = { animation: [first, last] }
    const layer: Space.Pose = { animation: first, nodes: { root: { animation: { ...last, weight: 0.5 } } } }
    const middle = { animation: { clip: "bend", time: 0.5 } }
    const expected = yield* draw(middle)
    expect(yield* draw(mix)).toEqual(expected)
    expect(yield* draw(layer)).toEqual(expected)
    const point = (value: Space.Pose) => Result.getOrThrow(Space.nodePlacement(mesh, "Marker", value))([0, 1, 0])
    expect(point(layer)).toEqual(point(middle))
    expect(point(mix)).toEqual(point(middle))
    expect(yield* draw(controls)).toEqual(turned)
    const bare = yield* draw({ ...controls, nodes: { ...controls.nodes, Marker: { visible: false } } })
    const opacity = (image: Uint8Array, x: number) => image[4 * (100 * 200 + x) + 3]
    expect(opacity(turned, 42)).toBe(255)
    expect(opacity(bare, 42)).toBe(0)
    expect(opacity(bare, 75)).toBe(255)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("bends a skinned mesh as its clip says, at the time a thing plays it", () =>
  Effect.gen(function* () {
    const Bent = spaceSource("Bent", { meshes: { strip: yield* MeshFiles.glb(bending()) } })
    const drawer = yield* Bent[PrepareId]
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
    for (const clip of ["wave", "constructor"]) {
      const canvas = { width: 10, height: 10, rgba: new Uint8Array(400) }
      const missing = yield* Effect.flip(
        drawer.fill(canvas, {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh: "strip", color: "#FFFFFF", animation: { clip, time: 0 } }],
        }),
      )
      expect(missing.reason).toMatchObject({ _tag: "InvalidPartError", at: "things[0].animation", named: clip })
      expect(missing.message).toContain(`has no clip "${clip}"; it has bend`)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a glTF's base color texture on its surface as it's encoded, for its source to decode", () =>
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
    expect([...(mesh.surfaces?.[0]?.image ?? [])]).toEqual([...picture])
    expect([...(mesh.uvs ?? [])]).toEqual([...coordinates])
  }),
)

// The picture a rusty material's metal and roughness are in.
const rust = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])

// Six primitives of one mesh, each the quad again: two of a lacquered plastic, one unlit, one with
// no material, or rusty too when `rustTwice`, one whose metal and roughness a texture holds, by
// `texCoord`, and one whose coat a texture holds.
const surfaced = (options: { readonly rustTwice?: boolean; readonly texCoord?: number } = {}) => {
  const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3])
  const coordinates = new Float32Array([0.25, 0.5, 0.25, 0.5, 0.25, 0.5, 0.25, 0.5])
  const parts = [positions, indices, coordinates, rust]
  const offsets = [0]
  for (const [index, part] of parts.entries()) offsets.push((offsets[index] ?? 0) + Math.ceil(part.byteLength / 4) * 4)
  const binary = new Uint8Array(offsets[parts.length] ?? 0)
  parts.forEach((part, index) =>
    binary.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), offsets[index] ?? 0),
  )
  const primitive = (material?: number) => ({
    attributes: { POSITION: 0, ...(material === 2 ? { TEXCOORD_0: 2 } : {}) },
    indices: 1,
    ...(material === undefined ? {} : { material }),
  })
  const document = {
    asset: { version: "2.0" },
    // glTF reads an extension only where the file lists it as used.
    extensionsUsed: ["KHR_materials_clearcoat", "KHR_materials_unlit"],
    meshes: [
      {
        primitives: [
          primitive(0),
          primitive(0),
          primitive(1),
          primitive(options.rustTwice === true ? 2 : undefined),
          primitive(2),
          primitive(3),
        ],
      },
    ],
    materials: [
      {
        name: "Lacquer",
        pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.4 },
        extensions: { KHR_materials_clearcoat: { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 0.1 } },
      },
      { name: "Screen", extensions: { KHR_materials_unlit: {} } },
      {
        name: "Rust",
        pbrMetallicRoughness: {
          roughnessFactor: 0.5,
          metallicRoughnessTexture: {
            index: 0,
            ...(options.texCoord === undefined ? {} : { texCoord: options.texCoord }),
          },
        },
      },
      {
        pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.7 },
        extensions: {
          KHR_materials_clearcoat: {
            clearcoatFactor: 1,
            clearcoatTexture: { index: 0 },
            clearcoatRoughnessFactor: 0.2,
          },
        },
      },
    ],
    textures: [{ source: 0 }],
    images: [{ bufferView: 3, mimeType: "image/png" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
    ],
    bufferViews: parts.map((part, index) => ({
      buffer: 0,
      byteOffset: offsets[index] ?? 0,
      byteLength: part.byteLength,
    })),
    buffers: [{ byteLength: binary.byteLength }],
  }
  return glbOf(JSON.stringify(document), binary)
}

it.effect("reads what a glTF's surfaces are made of: metal, roughness, clear coat and unlit", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.glb(surfaced())
    const lacquer = { roughness: 0.4, metalness: 0, coat: { strength: 0.8, roughness: 0.1 } }
    // Each opaque, as glTF's materials are unless they say.
    const alpha = "opaque"
    expect(mesh.surfaces).toEqual([
      // A surface a primitive, even two of one material, so each is sorted by where it is.
      { triangles: 2, name: "Lacquer", alpha, material: lacquer },
      { triangles: 2, name: "Lacquer", alpha, material: lacquer },
      { triangles: 2, name: "Screen", alpha, material: { unlit: true } },
      { triangles: 2, alpha },
      // Metal and roughness from a texture are its finish, read pixel by pixel, times the factors,
      // glTF's 1 where unsaid.
      { triangles: 2, name: "Rust", alpha, material: { roughness: 0.5, metalness: 1 }, finish: rust },
      // A coat from a texture varies across a surface, which a material can't say: unsaid rather
      // than guessed from the factor the texture scales.
      { triangles: 2, alpha, material: { roughness: 0.7, metalness: 0 } },
    ])
    // One picture, however many surfaces use it.
    const twice = yield* MeshFiles.glb(surfaced({ rustTwice: true }))
    expect(twice.surfaces?.[4]?.finish).toBe(twice.surfaces?.[3]?.finish)
    // A texture read by other texture coordinates can't be painted: matte, not a dull metal.
    const other = yield* MeshFiles.glb(surfaced({ texCoord: 1 }))
    expect(other.surfaces?.[4]).toEqual({ triangles: 2, name: "Rust", alpha })
    // Sized, a model keeps them.
    expect(MeshFiles.fit(mesh, { size: 2 }).surfaces).toEqual(mesh.surfaces)
    // A red material with glTF's default finish: all metal, all rough.
    const { binary, document } = quad()
    expect((yield* MeshFiles.glb(glbOf(JSON.stringify(document()), binary))).surfaces).toEqual([
      { triangles: 2, alpha, baseColor: [1, 0, 0], material: { roughness: 1, metalness: 1 } },
    ])
  }),
)

it.effect("combines meshes keeping what each one's surfaces are made of, each part's material over them", () =>
  Effect.gen(function* () {
    const lacquered = yield* MeshFiles.glb(surfaced())
    const box = Space.box()
    const combined = Space.combine([
      { mesh: box },
      { mesh: lacquered, material: { metalness: 1 } },
      { mesh: box, material: { emission: 2 } },
    ])
    const metal = { roughness: 0.4, metalness: 1, coat: { strength: 0.8, roughness: 0.1 } }
    const alpha = "opaque"
    expect(combined.surfaces).toEqual([
      { triangles: 12 },
      // Each its own, even beside one alike: a thing may make them glass, sorted one by one.
      { triangles: 2, name: "Lacquer", alpha, material: metal },
      { triangles: 2, name: "Lacquer", alpha, material: metal },
      { triangles: 2, name: "Screen", alpha, material: { unlit: true, metalness: 1 } },
      { triangles: 2, alpha, material: { metalness: 1 } },
      { triangles: 2, name: "Rust", alpha, material: { roughness: 0.5, metalness: 1 }, finish: rust },
      { triangles: 2, alpha, material: { roughness: 0.7, metalness: 1 } },
      { triangles: 12, material: { emission: 2 } },
    ])
    // A part's coat goes over a surface's field by field, as the rest of a material does.
    expect(
      Space.combine([{ mesh: lacquered, material: { coat: { strength: 0.2 } } }]).surfaces?.[0]?.material?.coat,
    ).toEqual({ strength: 0.2, roughness: 0.1 })
    expect(Space.combine([{ mesh: box }, { mesh: box }]).surfaces).toBeUndefined()
    // A part whose surfaces don't fit it, which drawing it refuses, comes as it is: drawing the
    // combination refuses it too, rather than draw it with them dropped.
    for (const triangles of [Number.NaN, -1, 1.5, 13]) {
      const broken = { ...box, surfaces: [{ triangles, material: { metalness: 1 } }] }
      const combined = Space.combine([{ mesh: broken }, { mesh: box, material: { emission: 2 } }])
      expect(combined.surfaces).toEqual([
        { triangles, material: { metalness: 1 } },
        { triangles: 12, material: { emission: 2 } },
      ])
      expect(Result.isFailure(runsOf(combined))).toBe(true)
    }
    // Even when they say nothing else, which surfaces of nothing of their own would leave out.
    expect(Space.combine([{ mesh: { ...box, surfaces: [{ triangles: 13 }] } }, { mesh: box }]).surfaces).toEqual([
      { triangles: 13 },
      { triangles: 12 },
    ])
  }),
)

it.effect.skipIf(!spaceReady)(
  "draws each surface of a mesh as its own material, a thing's over it, exactly as one mesh would be",
  () =>
    Effect.gen(function* () {
      const ball = Space.sphere({ radius: 1, segments: 24, rings: 12 })
      const shiny: Space.Material = { roughness: 0.2, metalness: 0.6, coat: { strength: 0.5 } }
      // Split at uneven places, every surface of one material: the same picture as no surfaces.
      const split: Space.Mesh = {
        ...ball,
        surfaces: [
          { triangles: 37, material: shiny },
          { triangles: 100, material: shiny },
          { triangles: ball.triangles.length / 3 - 137, material: shiny },
        ],
      }
      const strip = yield* MeshFiles.glb(bending())
      const skinned: Space.Mesh = {
        ...strip,
        surfaces: [
          { triangles: 1, material: shiny },
          { triangles: 3, material: shiny },
        ],
      }
      const glowing = Space.combine([
        { mesh: Space.box(), position: [-1, 0, 0], material: { emission: 1 } },
        { mesh: Space.box(), position: [1, 0, 0] },
      ])
      const pane = Space.plane({ width: 2, height: 2 })
      const panes = Space.combine([
        { mesh: pane, position: [0, 0, 0.5], color: "#FF0000", material: { opacity: 0.6 } },
        { mesh: pane, position: [0, 0, -0.5], color: "#0000FF", material: { opacity: 0.6 } },
      ])
      // Alike and opaque, until a thing makes them glass.
      const sheets = Space.combine([
        { mesh: pane, position: [0, 0, 0.5], color: "#FF0000", material: { roughness: 0.5 } },
        { mesh: pane, position: [0, 0, -0.5], color: "#0000FF", material: { roughness: 0.5 } },
      ])
      const World = spaceSource("World", { meshes: { ball, split, strip, skinned, glowing, panes, sheets } })
      const drawer = yield* World[PrepareId]
      const draw = (things: ReadonlyArray<Space.Thing>) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 80, rgba: new Uint8Array(80 * 80 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 1, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 40 } },
            light: { direction: [-1, 1, 1], ambient: 0.2 },
            sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
            things,
          })
          return canvas
        })
      const whole = yield* draw([{ mesh: "ball", color: "#C04020", material: shiny }])
      expect((yield* draw([{ mesh: "split", color: "#C04020" }])).rgba).toEqual(whole.rgba)
      const bent = { color: "#C04020", animation: { clip: "bend", time: 0.6 } } as const
      expect((yield* draw([{ mesh: "skinned", ...bent }])).rgba).toEqual(
        (yield* draw([{ mesh: "strip", ...bent, material: shiny }])).rgba,
      )
      // The left box glows of its own and the right one doesn't, until a thing's material says so.
      const dark = { direction: [0, 0, -1], ambient: 0 } as const
      const lit = (material?: Space.Material) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: dark,
            things: [{ mesh: "glowing", color: "#FF0000", ...(material === undefined ? {} : { material }) }],
          })
          return (x: number) => canvas.rgba[(20 * 80 + x) * 4] ?? 0
        })
      // Each box a unit across, ten pixels a unit: the left one at x 30, the right one at 50.
      const own = yield* lit()
      expect(own(30)).toBe(255)
      expect(own(50)).toBe(0)
      // Half the light of full red: 0.5, encoded as sRGB, 188.
      const over = yield* lit({ emission: 0.5 })
      expect(over(30)).toBe(188)
      expect(over(50)).toBe(over(30))

      // Two panes of glass in one mesh, blended back to front by where each is, from either side.
      const seen = (z: number, thing: Space.Thing) =>
        Effect.gen(function* () {
          const canvas = { width: 20, height: 20, rgba: new Uint8Array(20 * 20 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, z], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0, Math.sign(z)], ambient: 1 },
            background: "#000000",
            things: [thing],
          })
          const [red = 0, , blue = 0] = canvas.rgba.subarray((10 * 20 + 10) * 4)
          return { red, blue }
        })
      const glass = [{ mesh: "panes" }, { mesh: "sheets", material: { opacity: 0.6 } }] as const
      for (const thing of glass) {
        const front = yield* seen(6, thing)
        expect(front.red).toBeGreaterThan(front.blue + 30)
        const back = yield* seen(-6, thing)
        expect(back.blue).toBeGreaterThan(back.red + 30)
      }

      // Surfaces that count more triangles than the mesh has say so, and so does a material that
      // isn't one, which no type checker saw.
      const refused = (surfaces: ReadonlyArray<Space.Surface>) =>
        Effect.flip(spaceSource("Broken", { meshes: { ball: { ...ball, surfaces } } })[PrepareId])
      const broken = yield* refused([{ triangles: 10_000 }])
      const bright = yield* refused([{ triangles: 1, baseColor: [0, 0, 2] }])
      expect(bright.message).toContain("Surface 0's base color")
      expect(broken.reason).toMatchObject({ _tag: "PartUnreadableError", part: "ball" })
      expect(broken.message).toContain(`Cannot load "ball": Its surfaces count 10000 triangles`)
      const wrong = yield* refused([{ triangles: 1, material: JSON.parse(`{ "roughness": 2 }`) }])
      expect(wrong.message).toContain(`Surface 0's material is wrong`)
      expect(wrong.message).toContain(`roughness`)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "reads a surface's finish pixel by pixel, and a thing's materials by its surfaces' names",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const directory = yield* fs.makeTempDirectoryScoped()
      // A PNG of `colors` side by side, each two pixels wide and one high.
      const picture = Effect.fnUntraced(function* (name: string, ...colors: ReadonlyArray<string>) {
        const file = path.join(directory, `${name}.png`)
        const inputs = colors.flatMap((color) => ["-f", "lavfi", "-i", `color=c=${color}:s=2x1`])
        const joined = colors.length > 1 ? ["-filter_complex", `hstack=inputs=${colors.length}`] : []
        yield* spawner.exitCode(
          ChildProcess.make("ffmpeg", ["-v", "error", ...inputs, ...joined, "-frames:v", "1", file]),
        )
        return yield* fs.readFile(file)
      })
      // Green the roughness, blue the metalness: half as rough, all metal, and on the right no metal.
      const even = yield* picture("even", "0x0080FF")
      const split = yield* picture("split", "0x0080FF", "0x008000")
      const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
      const made: Space.Material = { roughness: 0.8, metalness: 0.5 }
      // Named by their parts, however many triangles each takes: a rounded body has hundreds.
      const car = Space.combine([
        { mesh: Space.box({ radius: 0.2 }), position: [-1, 0, 0], name: "Paint" },
        { mesh: Space.box(), position: [1, 0, 0], name: "Tires" },
      ])
      expect(car.surfaces?.map(({ triangles, name }) => [triangles > 12, name])).toEqual([
        [true, "Paint"],
        [false, "Tires"],
      ])
      const World = spaceSource("Finished", {
        meshes: {
          card,
          even: { ...card, surfaces: [{ triangles: 2, material: made, finish: even }] },
          split: { ...card, surfaces: [{ triangles: 2, material: made, finish: split }] },
          car,
        },
      })
      const drawer = yield* World[PrepareId]
      // The card ten pixels a unit, across x from 30 to 50, row 20.
      const draw = (thing: Space.Thing) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0.3, 1], ambient: 0.3 },
            sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
            things: [thing],
          })
          return (x: number) => [...canvas.rgba.subarray((20 * 80 + x) * 4, (20 * 80 + x) * 4 + 3)]
        })
      const near = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
        a.every((value, index) => Math.abs(value - (b[index] ?? 0)) <= 1)
      // An even finish draws as its values times the material's would, said whole.
      const finished = yield* draw({ mesh: "even", color: "#C04020" })
      const said = yield* draw({
        mesh: "card",
        color: "#C04020",
        material: { roughness: (0.8 * 0x80) / 255, metalness: 0.5 },
      })
      expect(near(finished(40), said(40))).toBe(true)
      expect(near(finished(40), (yield* draw({ mesh: "card", color: "#C04020", material: made }))(40))).toBe(false)
      // A finish varies across: metal on the left, none on the right, unless the thing says.
      const varied = yield* draw({ mesh: "split", color: "#C04020" })
      expect(near(varied(33), varied(46))).toBe(false)
      const plain = yield* draw({ mesh: "split", color: "#C04020", material: { metalness: 0 } })
      expect(near(plain(33), plain(46))).toBe(true)

      // A thing's materials by name: the tires glow and the paint doesn't, the thing's material
      // under both.
      const dark = (thing: Omit<Space.Thing, "mesh" | "color">) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0, -1], ambient: 0 },
            things: [{ mesh: "car", color: "#FF0000", ...thing }],
          })
          return (x: number) => canvas.rgba[(20 * 80 + x) * 4] ?? 0
        })
      const tires = yield* dark({ materials: { Tires: { emission: 1 } } })
      expect([tires(30), tires(50)]).toEqual([0, 255])
      const both = yield* dark({ material: { emission: 0.5 }, materials: { Tires: { emission: 1 } } })
      expect(both(30)).toBe(188)
      expect(both(50)).toBe(255)
      const unknown = yield* Effect.flip(dark({ materials: { Tyres: { emission: 1 } } }))
      expect(unknown.message).toContain(
        `The mesh "car" has no surface named "Tyres"; its surfaces are named Paint, Tires`,
      )
      // A coat all over reaches the tires unless they take it off, as the guide's car does.
      const bare = yield* draw({ mesh: "car", color: "#303030", material: { roughness: 0.6 } })
      const coated = (tires: Space.Material) =>
        draw({
          mesh: "car",
          color: "#303030",
          material: { roughness: 0.6, coat: { strength: 1 } },
          materials: { Tires: tires },
        })
      expect(near((yield* coated({}))(50), bare(50))).toBe(false)
      expect(near((yield* coated({ coat: { strength: 0 } }))(50), bare(50))).toBe(true)
      const nameless = yield* Effect.flip(draw({ mesh: "card", color: "#FFFFFF", materials: { Tires: {} } }))
      expect(nameless.message).toContain(`none of its surfaces has a name`)
    }).pipe(Effect.provide(services)),
)
