import { glb, gltf } from "../src/gltf.ts"
import { obj } from "../src/obj.ts"
import { fit } from "../src/mesh-files.ts"
import { expect, it } from "@effect/vitest"
import { Assets } from "corte-video"
import { Effect, Schema } from "effect"
import { quad, glbOf, cube, bounds, bending, rust, surfaced } from "../../../tests/fixtures/mesh-files.ts"

it("keeps a model's URL distinct from a string path when a view saves its props", () => {
  const props = Schema.fromJsonString(Schema.Struct({ model: Assets.ModelFile }))
  const roundTrip = (model: Assets.ModelFile) => Schema.decodeSync(props)(Schema.encodeSync(props)({ model })).model
  const url = new URL("file:///models/red%20fox.glb")
  const fox = roundTrip(Assets.model(url, { size: 1.45 }))
  expect(fox.path).toBeInstanceOf(URL)
  expect(String(fox.path)).toBe(url.href)
  expect(fox.size).toBe(1.45)
  expect(roundTrip(Assets.model(url.href)).path).toBe(url.href)
  expect(roundTrip(Assets.model("./studio.glb"))).toStrictEqual(Assets.model("./studio.glb", { size: undefined }))
})

it("rejects model sizes that cannot describe a length", () => {
  for (const size of [0, -1, Infinity, Number.NaN]) {
    expect(() => Assets.model("fox.glb", { size })).toThrow(/size/)
  }
})

it.effect("reads OBJ faces of any size, colors and normals, and says what's wrong with a broken one", () =>
  Effect.gen(function* () {
    const mesh = yield* obj(cube)
    expect(mesh.triangles.length / 3).toBe(12)
    expect(mesh.doubleSided).toBe(true)
    // The vertices' colors: the back face red, the front one blue.
    expect(Array.from((mesh.colors ?? []).slice(0, 3))).toEqual([1, 0, 0])
    expect(bounds(mesh)).toEqual({ low: [-1, -1, -1], high: [1, 1, 1] })
    // Normals it names win over smooth ones.
    const named = yield* obj("v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 -1\nf 1//1 2//1 3//1\n")
    expect(Array.from(named.normals.slice(0, 3))).toEqual([0, 0, -1])
    const smooth = yield* obj("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
    expect(Array.from(smooth.normals.slice(0, 3))).toEqual([0, 0, 1])

    const broken = yield* Effect.flip(obj("v 0 0 0\nf 1 2 3\n"))
    expect(broken).toMatchObject({ _tag: "InvalidObjError", issue: "A face names vertex 2, and there are 1" })
    expect((yield* Effect.flip(obj("# nothing\n"))).message).toBe("The OBJ has no faces")
  }),
)

it.effect("reads an OBJ's texture coordinates, counting v down from the top", () =>
  Effect.gen(function* () {
    const mesh = yield* obj(["v 0 0 0", "v 1 0 0", "v 0 1 0", "vt 0 0", "vt 1 0", "vt 0 1", "f 1/1 2/2 3/3"].join("\n"))
    expect([...(mesh.uvs ?? [])]).toEqual([0, 1, 1, 1, 0, 0])
    const bare = yield* obj(["v 0 0 0", "v 1 0 0", "v 0 1 0", "f 1 2 3"].join("\n"))
    expect(bare.uvs).toBeUndefined()
  }),
)
it.effect(
  "reads glTF and GLB: buffers embedded or in one file, placed by their nodes, colored by their materials",
  () =>
    Effect.gen(function* () {
      const { binary, document } = quad()
      let encoded = ""
      for (const byte of binary) encoded += String.fromCharCode(byte)
      const embedded = yield* gltf(JSON.stringify(document(`data:application/octet-stream;base64,${btoa(encoded)}`)))
      expect(embedded.triangles.length / 3).toBe(2)
      expect(bounds(embedded)).toEqual({ low: [-0.5, -1, 0], high: [1.5, 1, 0] })
      expect(embedded.colors).toBeUndefined()
      expect(embedded.surfaces?.[0]?.baseColor).toEqual([1, 0, 0])
      // No normals in the file: worked out from the triangles, facing +z.
      expect(Array.from(embedded.normals.slice(0, 3))).toEqual([0, 0, 1])

      const packed = yield* glb(glbOf(JSON.stringify(document()), binary))
      expect(packed.positions).toEqual(embedded.positions)
      expect((yield* Effect.flip(glb(new Uint8Array(64)))).message).toBe("This isn't a GLB: it doesn't start with glTF")
      expect((yield* Effect.flip(gltf(JSON.stringify(document("quad.bin"))))).message).toBe(
        "The glTF's buffer \"quad.bin\" isn't embedded",
      )
    }),
)

it.effect("reads a glTF skin: its joints, weights and bones, and its animations as clips", () =>
  Effect.gen(function* () {
    const mesh = yield* glb(bending())
    expect(mesh.scene?.skin?.jointNodes).toEqual([1, 2])
    expect(mesh.scene?.nodes.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
    expect(mesh.scene?.clips["bend"]?.duration).toBe(1)
    const named = yield* glb(bending("__proto__"))
    expect(Object.keys(named.scene?.clips ?? {})).toEqual(["__proto__"])
    expect([...(mesh.scene?.skin?.joints.subarray(16, 20) ?? [])]).toEqual([1, 0, 0, 0])
    // Fitting a skinned mesh moves it after it's bent, not its vertices.
    const fitted = fit(mesh, { size: 1 })
    expect(fitted.positions).toEqual(mesh.positions)
    expect(fitted.scene?.fit?.[0]).toBeCloseTo(0.5)
  }),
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
    const mesh = yield* glb(glbOf(JSON.stringify(document), binary))
    expect([...(mesh.surfaces?.[0]?.image ?? [])]).toEqual([...picture])
    expect([...(mesh.uvs ?? [])]).toEqual([...coordinates])
  }),
)

it.effect("reads what a glTF's surfaces are made of: metal, roughness, clear coat and unlit", () =>
  Effect.gen(function* () {
    const mesh = yield* glb(surfaced())
    const lacquer = { roughness: 0.4, metalness: 0, coat: { strength: 0.8, roughness: 0.1 } }
    // Each opaque, as glTF's materials are unless they say.
    const alpha = "opaque"
    expect(mesh.surfaces).toEqual([
      // A surface a primitive, even two of one material, so each is sorted by where it is.
      { triangles: 2, name: "Lacquer", alpha, material: lacquer },
      { triangles: 2, name: "Lacquer", alpha, material: lacquer },
      { triangles: 2, name: "Screen", alpha, material: { unlit: true } },
      { triangles: 2, alpha },
      // Metal and roughness from a texture are its roughness and metalness maps, one picture read
      // pixel by pixel, times the factors, glTF's 1 where unsaid.
      {
        triangles: 2,
        name: "Rust",
        alpha,
        material: { roughness: 0.5, metalness: 1 },
        roughnessMap: rust,
        metalnessMap: rust,
      },
      // A coat from a texture varies across a surface, which a material can't say: unsaid rather
      // than guessed from the factor the texture scales, and said to be.
      {
        triangles: 2,
        alpha,
        material: { roughness: 0.7, metalness: 0 },
        unread: ["Its clearcoat texture isn't drawn: its primitive has no texture coordinates to lay it by"],
      },
    ])
    // One picture, however many surfaces use it.
    const twice = yield* glb(surfaced({ rustTwice: true }))
    expect(twice.surfaces?.[4]?.roughnessMap).toBe(twice.surfaces?.[3]?.roughnessMap)
    // A texture read by other texture coordinates can't be painted: matte, not a dull metal.
    const other = yield* glb(surfaced({ texCoord: 1 }))
    expect(other.surfaces?.[4]).toEqual({
      triangles: 2,
      name: "Rust",
      alpha,
      unread: [
        "Its metallic-roughness texture isn't drawn: it's laid by texture coordinates 1, and Space lays pictures by the first",
      ],
    })
    // Sized, a model keeps them.
    expect(fit(mesh, { size: 2 }).surfaces).toEqual(mesh.surfaces)
    // A red material with glTF's default finish: all metal, all rough.
    const { binary, document } = quad()
    expect((yield* glb(glbOf(JSON.stringify(document()), binary))).surfaces).toEqual([
      { triangles: 2, alpha, baseColor: [1, 0, 0], material: { roughness: 1, metalness: 1 } },
    ])
  }),
)
