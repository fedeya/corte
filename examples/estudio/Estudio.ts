import { Effect } from "effect"
import { Animation, Composition, Film, Space, Video } from "corte-video"

// Estudio: three things on a turntable in a photo studio, lit by the studio alone. The studio is a
// panorama made in code, a dark room with two tall softboxes and a long one overhead, brighter than
// white; chrome shows them sharp, gold soft, and the clay teapot takes their light from every side.
//
//   bunx corte frame examples/estudio/Estudio.ts --at 0 --output out/estudio.png
//   bunx corte render examples/estudio/Estudio.ts --output out/estudio.mp4

const video = { width: 1280, height: 720, fps: 30 }
const seconds = 4

/** Degrees as radians. */
const radians = (degrees: number) => (degrees * Math.PI) / 180

/**
 * A photo studio all round, as linear light: a dim grey room, a darker floor, and softboxes,
 * each a rectangle of the panorama between two bearings and two heights, in degrees, as bright as
 * its light. A bearing of 0 is ahead of a camera on +z, 90 to its right.
 */
const studio = (width: number, height: number): Space.Panorama => {
  const boxes: ReadonlyArray<{ from: number; to: number; low: number; high: number; light: Space.Vec3 }> = [
    // Tall ones to either side, a little ahead, and a long one overhead.
    { from: -80, to: -55, low: -5, high: 45, light: [6, 6, 6] },
    { from: 50, to: 70, low: -5, high: 40, light: [4, 4.2, 4.6] },
    { from: -40, to: 40, low: 70, high: 85, light: [3, 3, 3] },
    // A warm strip behind, for a rim on what's in front.
    { from: 165, to: 195, low: 5, high: 20, light: [5, 3.2, 1.6] },
  ]
  const rgb = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const elevation = 90 - ((y + 0.5) / height) * 180
    for (let x = 0; x < width; x++) {
      const bearing = ((x + 0.5) / width) * 360 - 180
      const box = boxes.find((b) => bearing >= b.from && bearing <= b.to && elevation >= b.low && elevation <= b.high)
      const room = elevation < 0 ? 0.03 : 0.05 + 0.03 * Math.sin(radians(elevation))
      const [r, g, b] = box?.light ?? [room, room, room]
      rgb.set([r, g, b], (y * width + x) * 3)
    }
  }
  return { width, height, rgb }
}

const Studio = Space.source("Studio", {
  meshes: {
    table: Space.cylinder({ radius: 2.4, height: 0.2, segments: 96 }),
    ball: Space.sphere({ radius: 0.55, segments: 96, rings: 48 }),
    teapot: Space.file(new URL("../features/assets/teapot.obj", import.meta.url), { size: 1.3 }),
  },
  panoramas: { studio: studio(1024, 512) },
})

const Turntable = Video.view({
  name: "Turntable",
  reads: { time: Video.Time },
  view: (h) => {
    // A quarter turn over the shot.
    const turn = Animation.progress(h.reads.time) * 90
    return h.pixels
      .source(
        Studio.with({
          camera: { position: [0, 2.1, 6.2], target: [0, 0.55, 0], projection: { kind: "perspective", fov: 32 } },
          sky: { kind: "panorama", panorama: "studio", blur: 0.5 },
          occlusion: { radius: 0.5 },
          tone: "neutral",
          things: [
            {
              rotation: [0, turn, 0],
              things: [
                { mesh: "table", position: [0, -0.1, 0], color: "#77716B", material: { roughness: 0.45 } },
                {
                  mesh: "ball",
                  position: [-1.35, 0.55, 0.5],
                  color: "#FFFFFF",
                  material: { roughness: 0.02, metalness: 1 },
                },
                {
                  mesh: "ball",
                  position: [1.35, 0.55, 0.5],
                  color: "#E8B04A",
                  material: { roughness: 0.3, metalness: 1 },
                },
                { mesh: "teapot", position: [0, 0, -0.7], color: "#D8CCBE" },
              ],
            },
          ],
        }),
      )
      .geometry({ width: "fill", height: "fill" })
  },
})

export default Composition.entry(
  Film.composition({
    video,
    assets: { sources: [Studio] },
    timeline: () => Film.shot(Turntable, Effect.void, { length: `${seconds} seconds` }),
  }),
)
