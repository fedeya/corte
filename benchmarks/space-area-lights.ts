import { BunRuntime } from "@effect/platform-bun"
import { Console, Effect } from "effect"
import { Space } from "corte-video"
import { source } from "../packages/space/src/engine/source.ts"
import { PrepareId } from "../packages/core/src/pixels/sources.ts"
import { services } from "../tests/support.ts"

// What rectangle lights cost a 1080p frame: none, then 1, 4 and 16 of them, against as many point
// lights, on a floor of 25 glossy balls, in clear air and in a fog that scatters. Each count is drawn
// in a block of its own after a warm-up, and the fastest and the middle of 30 frames are printed: a
// GPU's own clock moves the middle more than the lights do.
//
//   bun benchmarks/space-area-lights.ts

const World = source("Area lights", {
  meshes: { floor: Space.plane({ width: 20, height: 20 }), ball: Space.sphere({ radius: 0.6, segments: 64 }) },
  textures: {},
})
const camera: Space.Camera = { position: [0, 2, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 40 } }
const things: Array<Space.Thing> = [
  { mesh: "floor", rotation: [-90, 0, 0], color: "#808080", material: { roughness: 0.6 } },
  ...Array.from({ length: 25 }, (_, i): Space.Thing => ({
    mesh: "ball",
    position: [(i % 5) - 2, 0.6, Math.floor(i / 5) - 2],
    color: "#C04040",
    material: { roughness: 0.3 },
  })),
]
const around = (i: number): Space.Vec3 => [Math.cos(i) * 3, 3, Math.sin(i) * 3]
const lamp = (kind: "rect" | "point", i: number): Space.RectAreaLight | Space.PointLight =>
  kind === "rect"
    ? { kind: "rectArea", position: around(i), width: 1.5, height: 1, color: "#FFFFFF", intensity: 5 }
    : { kind: "point", position: around(i), color: "#FFFFFF", range: 10, intensity: 2 }
const fog: Space.Fog = { color: "#101010", near: 0, far: 30, scatter: { strength: 1 } }

const main = Effect.gen(function* () {
  const { fill: draw } = yield* World[PrepareId]
  const canvas = { width: 1920, height: 1080, rgba: new Uint8Array(1920 * 1080 * 4) }
  for (const foggy of [false, true]) {
    for (const count of [0, 1, 4, 16]) {
      for (const kind of count === 0 ? (["rect"] as const) : (["rect", "point"] as const)) {
        const world: Space.World = {
          camera,
          things,
          lights: Array.from({ length: count }, (_, i) => lamp(kind, i)),
          ...(foggy ? { fog } : {}),
        }
        for (let i = 0; i < 8; i++) yield* draw(canvas, world)
        const times: Array<number> = []
        for (let i = 0; i < 30; i++) {
          const start = performance.now()
          yield* draw(canvas, world)
          times.push(performance.now() - start)
        }
        times.sort((a, b) => a - b)
        const name = `${foggy ? "fog, " : ""}${count === 0 ? "no lamps" : `${count} ${kind}`}`
        yield* Console.log(`${name.padEnd(16)} fastest ${times[0]?.toFixed(2)} ms  middle ${times[15]?.toFixed(2)} ms`)
      }
    }
  }
})

BunRuntime.runMain(main.pipe(Effect.scoped, Effect.provide(services)))
