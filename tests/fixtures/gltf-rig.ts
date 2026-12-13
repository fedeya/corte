import { Base64 } from "effect/encoding"

export const lamp = (light: number) => ({ KHR_lights_punctual: { light } })
const motion = new Uint8Array(new Float32Array([0, 1, 0, 0, 0, 2, 0, 0]).buffer)
export const rig = {
  asset: { version: "2.0" },
  extensionsUsed: ["KHR_lights_punctual"],
  extensions: {
    KHR_lights_punctual: {
      lights: [
        { type: "directional", color: [1, 0, 0], intensity: Math.PI },
        { type: "point", color: [0, 1, 0], intensity: Math.PI },
        {
          type: "spot",
          color: [0, 0, 1],
          intensity: 4 * Math.PI,
          range: 5,
          spot: { innerConeAngle: 0.1, outerConeAngle: 0.2 },
        },
      ],
    },
  },
  cameras: [
    { type: "perspective", perspective: { yfov: Math.PI / 2, znear: 0.2 } },
    { type: "orthographic", orthographic: { xmag: 2, ymag: 1, znear: 0, zfar: 20 } },
  ],
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: "Dolly", children: [1, 2, 3, 4, 5] },
    { name: "Main", translation: [0, 0, 4], camera: 0 },
    { name: "Plan", translation: [0, 0, 4], camera: 1 },
    { name: "Sun", extensions: lamp(0) },
    { name: "Fill", translation: [0, 0, 2.5], extensions: lamp(1) },
    { name: "Key", translation: [0, 0, 2.5], extensions: lamp(2) },
  ],
  buffers: [{ byteLength: motion.length, uri: "data:application/octet-stream;base64," + Base64.encode(motion) }],
  bufferViews: [{ buffer: 0, byteLength: motion.length }],
  accessors: [
    { bufferView: 0, componentType: 5126, type: "SCALAR", count: 2, min: [0], max: [1] },
    { bufferView: 0, byteOffset: 8, componentType: 5126, type: "VEC3", count: 2 },
  ],
  animations: [
    {
      name: "Travel",
      channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
      samplers: [{ input: 0, output: 1 }],
    },
  ],
}
