import { glbOf } from "./mesh-files.ts"

// The picture a normal map's bumps are in, as a file holds it.
export const bumps = new Uint8Array([137, 80, 78, 71, 5, 6, 7, 8])

// A square facing +z with texture coordinates, its tangents along +x when `tangents`, the first
// none when `degenerate`, along the normal when `upright` or with no side when `sideless`, under a
// node that `turns` it a quarter round z or `mirrors` it across x,
// made of a material whose normal map is `bumps`, read by `texCoord` and scaled by `scale`, or unlit.
export const relieved = (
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
export const rounded = (values: Float32Array | undefined) =>
  [...(values ?? [])].map((value) => Math.round(value * 1e4) / 1e4 || 0)
