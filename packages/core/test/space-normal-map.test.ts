import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import type { Pixels } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as MeshFiles from "../src/internal/mesh-files.ts"
import { PrepareId } from "../src/internal/sources.ts"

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

// A square facing +z with texture coordinates, its tangents along +x when `tangents`, the first
// none when `degenerate`, along the normal when `upright` or with no side when `sideless`, under a
// node that `turns` it a quarter round z or `mirrors` it across x,
// made of a material whose normal map is `bumps`, read by `texCoord` and scaled by `scale`, or unlit.
const relieved = (
  options: {
    readonly tangents?: boolean
    readonly degenerate?: boolean
    readonly upright?: boolean
    readonly sideless?: boolean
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
  if (options.degenerate === true) tangents.fill(0, 0, 3)
  if (options.upright === true) tangents.set([0, 0, 1], 0)
  if (options.sideless === true) tangents.set([0], 3)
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
    // glTF reads an extension only where the file lists it as used.
    ...(options.unlit === true ? { extensionsUsed: ["KHR_materials_unlit"] } : {}),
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
      {
        triangles: 2,
        name: "Hull",
        alpha: "opaque",
        material: { normalScale: 0.5, roughness: 0.6, metalness: 0 },
        normalMap: bumps,
      },
    ])
    expect(rounded(mesh.tangents)).toEqual([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])
    // glTF's scale of 1, said or not, is the map as it was made: nothing to say.
    expect((yield* MeshFiles.glb(relieved())).surfaces?.[0]?.material).toEqual({ roughness: 0.6, metalness: 0 })
    // Without tangents of its own, it holds none, and they're made when it's drawn; so too when
    // one of the file's is no direction, as on a degenerate triangle, points along the normal, or
    // has no side.
    expect((yield* MeshFiles.glb(relieved())).tangents).toBeUndefined()
    expect((yield* MeshFiles.glb(relieved({ tangents: true, degenerate: true }))).tangents).toBeUndefined()
    expect((yield* MeshFiles.glb(relieved({ tangents: true, upright: true }))).tangents).toBeUndefined()
    expect((yield* MeshFiles.glb(relieved({ tangents: true, sideless: true }))).tangents).toBeUndefined()
    // A node turns its tangents as it turns its points, and mirrored, `v` goes the other way.
    const turned = yield* MeshFiles.glb(relieved({ tangents: true, node: "turns" }))
    expect(rounded(turned.tangents).slice(0, 4)).toEqual([0, 1, 0, 1])
    const mirrored = yield* MeshFiles.glb(relieved({ tangents: true, node: "mirrors" }))
    expect(rounded(mirrored.tangents).slice(0, 4)).toEqual([-1, 0, 0, -1])
    // A map read by other texture coordinates can't be laid, and nothing tilts an unlit surface.
    const other = yield* MeshFiles.glb(relieved({ texCoord: 1, scale: 0.5 }))
    expect(other.surfaces?.[0]).toEqual({
      triangles: 2,
      name: "Hull",
      alpha: "opaque",
      material: { roughness: 0.6, metalness: 0 },
    })
    const unlit = yield* MeshFiles.glb(relieved({ unlit: true }))
    expect(unlit.surfaces?.[0]).toEqual({ triangles: 2, name: "Hull", alpha: "opaque", material: { unlit: true } })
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

it.effect.skipIf(!spaceReady)(
  "tilts a surface's light as its normal map says: across the picture, up it, mirrored, and by its scale",
  () =>
    Effect.gen(function* () {
      const { uvs: _, ...bare } = Space.plane()
      const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
      // A glTF square, with the tangents its file holds and with them made, its own map left out.
      const { surfaces: _filed, ...filed } = yield* MeshFiles.glb(relieved({ tangents: true }))
      const { surfaces: _made, ...made } = yield* MeshFiles.glb(relieved())
      const vertices = card.positions.length / 3
      const World = spaceSource("Relief", {
        // A card whose own surface says to lay its map at no depth.
        meshes: {
          card,
          bare,
          shallow: { ...card, surfaces: [{ triangles: 2, material: { normalScale: 0 } }] },
          filed,
          made,
          // Tangents given as short as can be, along +x.
          tiny: {
            ...card,
            tangents: Float32Array.from({ length: vertices * 4 }, (_, index) => [1e-8, 0, 0, 1][index % 4] ?? 0),
          },
        },
        textures: { paper: flat(255, 255, 255) },
        // Tilted halfway toward where the picture's `u` grows, and halfway up the picture.
        normalMaps: { right: flat(218, 128, 218), up: flat(128, 218, 218), level: flat(128, 128, 255) },
      })
      const drawer = yield* World[PrepareId]
      // The card ten pixels a unit, lit by a sun from `toward`, read at its middle, with the
      // frame's own pictures, `inputs`.
      const lit = (toward: Space.Vec3, thing: Partial<Space.Thing> = {}, inputs: Pixels.Inputs = new Map()) =>
        Effect.gen(function* () {
          const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
          yield* drawer.fill(
            canvas,
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              light: { direction: toward, ambient: 0 },
              things: [{ mesh: "card", color: "#FFFFFF", ...thing }],
            },
            inputs,
          )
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
      // A glTF's tangents, from its file or made as MikkTSpace makes them, lay its map alike.
      for (const [toward, map] of [
        [right, "right"],
        [above, "up"],
      ] as const) {
        expect(yield* lit(toward, { mesh: "made", normalMap: map })).toBe(
          yield* lit(toward, { mesh: "filed", normalMap: map }),
        )
        expect(yield* lit(toward, { mesh: "made", normalMap: map })).toBeGreaterThan(
          yield* lit(toward, { mesh: "made" }),
        )
      }
      // A tangent's length doesn't count, only its way.
      expect(yield* lit(right, { mesh: "tiny", normalMap: "right" })).toBeGreaterThan(
        yield* lit(right, { mesh: "tiny" }),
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
      // However deep, past where the normals lie flat along the surface, it draws as that.
      expect(yield* lit(right, { normalMap: "right", material: { normalScale: 1e40 } })).toBe(
        yield* lit(right, { normalMap: "right", material: { normalScale: 1e6 } }),
      )
      // Painted over, the map still tilts the paint.
      expect(yield* lit(right, { normalMap: "right", texture: "paper" })).toBe(
        yield* lit(right, { normalMap: "right" }),
      )
      // A thing's own map is as deep as the thing says, whatever depth the surface gave its own.
      expect(yield* lit(right, { mesh: "shallow", normalMap: "right" })).toBe(yield* lit(right, { normalMap: "right" }))
      // A clear coat lies smooth over the relief: with nothing under it, a black card, the coat
      // alone shows, and shows alike with the map or without it.
      const coated = { color: "#000000", material: { coat: { roughness: 0.3 } } }
      expect(yield* lit(right, { ...coated, normalMap: "right" })).toBe(yield* lit(right, coated))
      expect(yield* lit(right, coated)).toBeGreaterThan(0)

      // A picture drawn for the frame, as a texture input, is a normal map when a thing lays it as
      // one, read as directions, as the source's are: ripples on water move.
      const ripples = new Map([["ripples", flat(218, 128, 218)]])
      expect(yield* lit(right, { normalMap: "ripples" }, ripples)).toBe(yield* lit(right, { normalMap: "right" }))
      expect(yield* lit(right, { texture: "ripples" }, ripples)).toBeGreaterThan(0)
      // So it is in a source that holds no normal map of its own: its meshes have tangents anyway.
      const plain = yield* spaceSource("Plain", { meshes: { card } })[PrepareId]
      const plainLit = (thing: Partial<Space.Thing>) =>
        Effect.gen(function* () {
          const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
          yield* plain.fill(
            canvas,
            {
              camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
              light: { direction: right, ambient: 0 },
              things: [{ mesh: "card", color: "#FFFFFF", ...thing }],
            },
            ripples,
          )
          return canvas.rgba[(20 * 40 + 20) * 4] ?? 0
        })
      expect(yield* plainLit({ normalMap: "ripples" })).toBe(yield* lit(right, { normalMap: "right" }))
      expect(yield* plainLit({ normalMap: "ripples" })).toBeGreaterThan(yield* plainLit({}))
      const both = yield* Effect.flip(
        drawer.fill(
          { width: 4, height: 4, rgba: new Uint8Array(64) },
          {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            things: [
              { mesh: "card", color: "#FFFFFF", normalMap: "ripples" },
              { mesh: "card", color: "#FFFFFF", texture: "ripples" },
            ],
          },
          ripples,
        ),
      )
      expect(both.message).toContain(
        `"ripples" is drawn once a frame, and things use it both as a texture and as a normal map`,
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
        `No normal map is named "rigth"; there are right, up, level, and the frame draws none of its own of that name`,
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
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("refuses tangents that aren't four numbers a vertex, a direction and a side", () =>
  Effect.gen(function* () {
    const card: Space.Mesh = Space.plane()
    const wrong = (tangents: Float32Array) =>
      Effect.flip(spaceSource("Tangents", { meshes: { card: { ...card, tangents } } })[PrepareId])
    const three = yield* wrong(new Float32Array(12).fill(1))
    expect(three.message).toContain("Its tangents are 12 numbers; its 4 vertices need four each")
    const none = yield* wrong(new Float32Array(16))
    expect(none.message).toContain("Vertex 0's tangent is [0, 0, 0, 0]: it needs a direction")
    // One that isn't a finite number, or points along the normal, lays no map either.
    const [nx = 0, ny = 0, nz = 0] = card.normals
    const endless = yield* wrong(Float32Array.from({ length: 16 }, (_, index) => [Infinity, 0, 0, 1][index % 4] ?? 0))
    expect(endless.message).toContain(
      "Vertex 0's tangent is [Infinity, 0, 0, 1]: it needs a direction along the surface",
    )
    const upright = yield* wrong(Float32Array.from({ length: 16 }, (_, index) => [nx, ny, nz, 1][index % 4] ?? 0))
    expect(upright.message).toContain("not along its normal")
    // Four a vertex, each a direction and a side, draw.
    const given = Float32Array.from({ length: 16 }, (_, index) => (index % 4 === 1 ? 0 : 1))
    yield* spaceSource("Tangents", { meshes: { card: { ...card, tangents: given } } })[PrepareId]
  }).pipe(Effect.provide(services)),
)
