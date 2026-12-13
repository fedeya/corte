import type { Space } from "corte-video"

// A square two units across, facing +z, as glTF: four corners, two triangles, a red material,
// and a node that moves it half a unit along x.
export const quad = () => {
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
export const glbOf = (json: string, binary: Uint8Array) => {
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

export const cube = `# a cube, its faces as quads, one corner named from the end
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

export const bounds = (mesh: Space.Mesh) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  mesh.positions.forEach((value, index) => {
    low[index % 3] = Math.min(low[index % 3] ?? 0, value)
    high[index % 3] = Math.max(high[index % 3] ?? 0, value)
  })
  return { low, high }
}

// A strip two units tall on two bones, the upper one at y = 1, and a clip that bends it a quarter
// turn round z over a second: the strip's top swings over to the left.
export const bending = (clipName = "bend", attached = false) => {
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

// The picture a rusty material's metal and roughness are in.
export const rust = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])

// Six primitives of one mesh, each the quad again: two of a lacquered plastic, one unlit, one with
// no material, or rusty too when `rustTwice`, one whose metal and roughness a texture holds, by
// `texCoord`, and one whose coat a texture holds.
export const surfaced = (options: { readonly rustTwice?: boolean; readonly texCoord?: number } = {}) => {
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
