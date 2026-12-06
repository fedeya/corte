import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte"
import { spaceBuild, withGpu } from "./support.ts"
import * as MeshFiles from "../packages/core/src/internal/mesh-files.ts"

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

// The picture a normal map's bumps are in, as a file holds it.
const bumps = new Uint8Array([137, 80, 78, 71, 5, 6, 7, 8])

// A square facing +z with texture coordinates, its tangents along +x when `tangents`, under a node
// that `turns` it a quarter round z or `mirrors` it across x, made of a material whose normal map
// is `bumps`, read by `texCoord` and scaled by `scale`, or unlit.
const relieved = (
  options: {
    readonly tangents?: boolean
    readonly node?: "turns" | "mirrors"
    readonly texCoord?: number
    readonly scale?: number
    readonly unlit?: boolean
  } = {},
) => {
  const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3])
  const coordinates = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])
  const tangents = new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])
  const parts = [positions, indices, coordinates, tangents, bumps]
  const offsets = [0]
  for (const [index, part] of parts.entries()) offsets.push((offsets[index] ?? 0) + Math.ceil(part.byteLength / 4) * 4)
  const binary = new Uint8Array(offsets[parts.length] ?? 0)
  parts.forEach((part, index) =>
    binary.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), offsets[index] ?? 0),
  )
  const node =
    options.node === "turns"
      ? { rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }
      : options.node === "mirrors"
        ? { scale: [-1, 1, 1] }
        : {}
  const document = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...node }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 2, ...(options.tangents === true ? { TANGENT: 3 } : {}) },
            indices: 1,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: "Hull",
        pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 },
        normalTexture: {
          index: 0,
          ...(options.texCoord === undefined ? {} : { texCoord: options.texCoord }),
          ...(options.scale === undefined ? {} : { scale: options.scale }),
        },
        ...(options.unlit === true ? { extensions: { KHR_materials_unlit: {} } } : {}),
      },
    ],
    textures: [{ source: 0 }],
    images: [{ bufferView: 4, mimeType: "image/png" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 3, componentType: 5126, count: 4, type: "VEC4" },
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

/** Values to four decimals, a minus zero as zero. */
const rounded = (values: Float32Array | undefined) =>
  [...(values ?? [])].map((value) => Math.round(value * 1e4) / 1e4 || 0)

it.effect("reads a glTF material's normal map, its scale, and the tangents its mesh holds", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.glb(relieved({ scale: 0.5, tangents: true }))
    expect(mesh.surfaces).toEqual([
      { triangles: 2, name: "Hull", material: { normalScale: 0.5, roughness: 0.6, metalness: 0 }, normalMap: bumps },
    ])
    expect(rounded(mesh.tangents)).toEqual([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])
    // glTF's scale of 1, said or not, is the map as it was made: nothing to say.
    expect((yield* MeshFiles.glb(relieved())).surfaces?.[0]?.material).toEqual({ roughness: 0.6, metalness: 0 })
    // Without tangents of its own, it holds none, and they're made when it's drawn.
    expect((yield* MeshFiles.glb(relieved())).tangents).toBeUndefined()
    // A node turns its tangents as it turns its points, and mirrored, `v` goes the other way.
    const turned = yield* MeshFiles.glb(relieved({ tangents: true, node: "turns" }))
    expect(rounded(turned.tangents).slice(0, 4)).toEqual([0, 1, 0, 1])
    const mirrored = yield* MeshFiles.glb(relieved({ tangents: true, node: "mirrors" }))
    expect(rounded(mirrored.tangents).slice(0, 4)).toEqual([-1, 0, 0, -1])
    // A map read by other texture coordinates can't be laid, and nothing tilts an unlit surface.
    const other = yield* MeshFiles.glb(relieved({ texCoord: 1, scale: 0.5 }))
    expect(other.surfaces?.[0]).toEqual({ triangles: 2, name: "Hull", material: { roughness: 0.6, metalness: 0 } })
    const unlit = yield* MeshFiles.glb(relieved({ unlit: true }))
    expect(unlit.surfaces?.[0]).toEqual({ triangles: 2, name: "Hull", material: { unlit: true } })
    // Sized, a model keeps them.
    expect(MeshFiles.fit(mesh, { size: 2 }).tangents).toEqual(mesh.tangents)
  }),
)

it.effect("combines tangents when every part has its own, turned and mirrored with the part", () =>
  Effect.gen(function* () {
    const mesh = yield* MeshFiles.glb(relieved({ tangents: true }))
    const combined = Space.combine([{ mesh }, { mesh, rotation: [0, 0, 90] }, { mesh, scale: [-1, 1, 1] }])
    const tangents = rounded(combined.tangents)
    expect(tangents.slice(0, 4)).toEqual([1, 0, 0, 1])
    expect(tangents.slice(16, 20)).toEqual([0, 1, 0, 1])
    expect(tangents.slice(32, 36)).toEqual([-1, 0, 0, -1])
    // Its surfaces keep their normal maps.
    expect(combined.surfaces?.map(({ normalMap }) => normalMap)).toEqual([bumps, bumps, bumps])
    // A part without tangents leaves them all to be made, as MikkTSpace makes them, when it's drawn.
    expect(Space.combine([{ mesh }, { mesh: Space.box() }]).tangents).toBeUndefined()
  }),
)

/** A normal map one color all over, a direction: red across the picture, green up it, blue out. */
const flat = (red: number, green: number, blue: number): Space.Texture => ({
  width: 2,
  height: 2,
  rgba: new Uint8Array([red, green, blue, 255, red, green, blue, 255, red, green, blue, 255, red, green, blue, 255]),
})

it.effect.skipIf(!spaceBuild)(
  "tilts a surface's light as its normal map says: across the picture, up it, mirrored, and by its scale",
  () =>
    Effect.gen(function* () {
      const { uvs: _, ...bare } = Space.plane()
      const World = Space.source("Relief", {
        meshes: { card: Space.plane({ width: 2, height: 2 }), bare },
        textures: { paper: flat(255, 255, 255) },
        // Tilted halfway toward where the picture's `u` grows, and halfway up the picture.
        normalMaps: { right: flat(218, 128, 218), up: flat(128, 218, 218), level: flat(128, 128, 255) },
      })
      const drawer = yield* World.prepare
      // The card ten pixels a unit, lit by a sun from `toward`, read at its middle.
      const lit = (toward: Space.Vec3, thing: Omit<Space.Thing, "mesh" | "color"> = {}) =>
        Effect.gen(function* () {
          const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: { direction: toward, ambient: 0 },
            things: [{ mesh: "card", color: "#FFFFFF", ...thing }],
          })
          return canvas.rgba[(20 * 40 + 20) * 4] ?? 0
        })
      const left: Space.Vec3 = [-1, 0, 1]
      const right: Space.Vec3 = [1, 0, 1]
      const above: Space.Vec3 = [0, 1, 1]
      // Without a map the card faces the camera, and lights alike from either side.
      expect(yield* lit(left)).toBe(yield* lit(right))
      // Tilted toward +x, where `u` grows, it turns to a sun on the right and away from one on the left.
      expect(yield* lit(right, { normalMap: "right" })).toBeGreaterThan(yield* lit(right))
      expect(yield* lit(left, { normalMap: "right" })).toBeLessThan(yield* lit(left))
      // Green tilts it up the picture, toward the card's top.
      expect(yield* lit(above, { normalMap: "up" })).toBeGreaterThan(yield* lit(above))
      // Mirrored, its picture is, and so is the tilt: toward -x.
      expect(yield* lit(left, { normalMap: "right", scale: [-1, 1, 1] })).toBeGreaterThan(
        yield* lit(left, { scale: [-1, 1, 1] }),
      )
      // Turned a quarter round z, `u` grows up the world, and the tilt turns with it.
      expect(yield* lit(above, { normalMap: "right", rotation: [0, 0, 90] })).toBeGreaterThan(
        yield* lit(above, { rotation: [0, 0, 90] }),
      )
      // Seen from behind, a card drawn on both sides is its front turned round, tilt and all:
      // turned half round y, `u` grows toward -x, and the back's tilt is the front's, reversed.
      const behind = (toward: Space.Vec3, map?: string) =>
        lit(toward, { rotation: [0, 180, 0], ...(map === undefined ? {} : { normalMap: map }) })
      expect(yield* behind(right, "right")).toBeGreaterThan(yield* behind(right))
      // Its scale says how much: none is flat, below zero the other way. The flat blue is flat.
      const level = yield* lit(right)
      expect(yield* lit(right, { normalMap: "right", material: { normalScale: 0 } })).toBe(level)
      expect(Math.abs((yield* lit(right, { normalMap: "level" })) - level)).toBeLessThanOrEqual(1)
      expect(yield* lit(left, { normalMap: "right", material: { normalScale: -1 } })).toBeGreaterThan(yield* lit(left))
      // Painted over, the map still tilts the paint.
      expect(yield* lit(right, { normalMap: "right", texture: "paper" })).toBe(
        yield* lit(right, { normalMap: "right" }),
      )

      // What a thing names that isn't there says what to change.
      const failed = (thing: Omit<Space.Thing, "color">) =>
        Effect.flip(
          drawer.fill(
            { width: 4, height: 4, rgba: new Uint8Array(64) },
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              things: [{ color: "#FFFFFF", ...thing }],
            },
          ),
        )
      expect((yield* failed({ mesh: "card", normalMap: "rigth" })).message).toContain(
        `No normal map is named "rigth"; there are right, up, level`,
      )
      expect((yield* failed({ mesh: "card", normalMap: "paper" })).message).toContain(
        `"paper" is a texture of colors; a normal map goes in the source's normalMaps`,
      )
      expect((yield* failed({ mesh: "card", texture: "right" })).message).toContain(
        `"right" is a normal map, which tilts a surface's light, not a texture of colors: give it as the thing's normalMap`,
      )
      expect((yield* failed({ mesh: "bare", normalMap: "right" })).message).toContain(
        `The mesh "bare" has no texture coordinates to lay "right" by`,
      )
    }).pipe(Effect.provide(withGpu)),
)
