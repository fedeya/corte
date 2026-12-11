import { Effect } from "effect"
import { Composition, Film, Space, Video } from "corte-video"
import { dark, face, ink, light, mid, paper, stick } from "../cast.ts"

// Toon-shaded, with an inked outline: the same cartoon, only now it has a back.
const toon = { toon: 3, roughness: 0.6 } as const
const flat = { unlit: true } as const

// Rubber-hose arms and legs, and white gloves and shoes.
const limb = (x: number, y: number, tilt: number, length: number) => ({
  mesh: "limb" as const,
  color: ink,
  material: toon,
  position: [x, y, 0] as const,
  rotation: [0, 0, tilt] as const,
  scale: [1, length, 1] as const,
})
const ball = (x: number, y: number, z: number, scale: Vec3) => ({
  mesh: "ball" as const,
  color: paper,
  material: toon,
  position: [x, y, z] as const,
  scale,
})
type Vec3 = readonly [number, number, number]
const limbs = [
  limb(-1.85, 2.6, -20, 1.5),
  limb(1.85, 2.6, 20, 1.5),
  ball(-2.1, 1.85, 0.15, [0.8, 0.8, 0.7]),
  ball(2.1, 1.85, 0.15, [0.8, 0.8, 0.7]),
  limb(-0.65, 0.95, 0, 1.3),
  limb(0.65, 0.95, 0, 1.3),
  ball(-0.8, 0.3, 0.35, [1.25, 0.62, 1.7]),
  ball(0.8, 0.3, 0.35, [1.25, 0.62, 1.7]),
]

// #region show
const Clac3D = Space.source("Clac3D", {
  meshes: {
    slate: Space.box({ width: 3.3, height: 2.6, depth: 0.7, radius: 0.14 }),
    face: Space.plane({ width: 3, height: 2.3 }),
    stick: Space.box({
      width: 3.5,
      height: 0.48,
      depth: 0.74,
      radius: 0.08,
    }),
    limb: Space.cylinder({ radius: 0.17, height: 1 }),
    ball: Space.sphere({ radius: 0.5 }),
    floor: Space.plane({ width: 200, height: 200 }),
  },
  textures: { face, stick },
})

const Turn = Video.view({
  name: "Turn",
  reads: { time: Video.Time },
  view: (h) => {
    const seconds = h.reads.time.age
    const angle = 0.6 * Math.sin(seconds)
    // The clap stick opens and snaps shut, three times a second.
    const jaw = 24 * Math.abs(Math.sin(3 * Math.PI * seconds))
    return h.pixels
      .source(
        Clac3D.with({
          camera: {
            position: [16 * Math.sin(angle), 3.6, 16 * Math.cos(angle)],
            target: [0, 2.5, 0],
            projection: { kind: "perspective", fov: 28 },
          },
          light: { direction: [-0.5, 0.9, 0.8], ambient: 0.45 },
          background: light,
          outline: { color: ink, width: 3 },
          things: [
            { mesh: "floor", color: mid, rotation: [-90, 0, 0] },
            {
              mesh: "slate",
              color: dark,
              material: toon,
              position: [0, 2.95, 0],
            },
            {
              mesh: "face",
              color: paper,
              texture: "face",
              material: flat,
              position: [0, 2.95, 0.36],
            },
            {
              mesh: "stick",
              color: paper,
              texture: "stick",
              material: flat,
              position: [0, 4.5, 0],
            },
            // The top stick hinges at its left end, and the beret rides on it.
            {
              position: [-1.62, 4.74, 0],
              rotation: [0, 0, jaw],
              things: [
                {
                  mesh: "stick",
                  color: paper,
                  texture: "stick",
                  material: flat,
                  position: [1.7, 0.24, 0],
                },
                {
                  mesh: "ball",
                  color: ink,
                  material: toon,
                  position: [1.75, 0.62, 0],
                  scale: [2, 0.62, 1.8],
                },
              ],
            },
            ...limbs,
          ],
        }),
      )
      .geometry({ width: "fill", height: "fill" })
  },
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { sources: [Clac3D] },
    timeline: () => Film.shot(Turn, Effect.void, { length: "4 seconds" }),
  }),
)
