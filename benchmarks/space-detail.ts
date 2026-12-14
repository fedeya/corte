import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { Space } from "corte-video"
import { PrepareId } from "../packages/core/src/pixels/sources.ts"
import * as Gpu from "../packages/space/src/engine/gpu.ts"
import { source } from "../packages/space/src/engine/source.ts"
import { INSTANCE_FLOATS, InstanceOffsets } from "../packages/space/src/internal/generated/space-native.ts"

// Levels of detail on a forest of 1600 trees, each crown a sphere of 16384 triangles up close.
// For a camera flying in and back out it prints, a frame each, the triangles the GPU drew with
// levels and with the finest version everywhere, and how long the frame took at 1080p, warm.
// Then it draws the frames with levels alone, in order, in reverse and shuffled, pictures exactly
// as tall as a threshold included, and checks every order gives the same pixels.
//
//   bun benchmarks/space-detail.ts

const meshes = {
  fine: Space.sphere({ segments: 128, rings: 64 }),
  middle: Space.sphere({ segments: 24, rings: 12 }),
  far: Space.sphere({ segments: 8, rings: 4 }),
  trunk: Space.cylinder({ segments: 16 }),
  ground: Space.plane({ width: 600, height: 600 }),
}
type Name = keyof typeof meshes
const crown = (mesh: Name): Space.Thing<Name> => ({
  mesh,
  position: [0, 2.6, 0],
  scale: [1.8, 2.2, 1.8],
  color: "#3F6B3A",
})
const trunk: Space.Thing<Name> = { mesh: "trunk", position: [0, 1, 0], scale: [0.25, 2, 0.25], color: "#5A4030" }
const tree = (levels: boolean): Space.Group<Name> => ({
  levels: levels
    ? [
        { pictureHeight: 20, things: [trunk, crown("fine")] },
        { pictureHeight: 70, things: [trunk, crown("middle")] },
        { things: [crown("far")] },
      ]
    : [{ things: [trunk, crown("fine")] }],
})
const rows = Array.from({ length: 1600 }, (_, i): Space.Instance => ({
  position: [(i % 40) * 9 - 175, 0, -Math.floor(i / 40) * 9],
}))
// The camera `z` in front of the forest's first row, at a tree's height, through a lens whose
// picture is about as tall as it is far. A shot's `height` instead looks over the forest through
// an orthographic camera whose picture is exactly that tall: 20 and 70 are the trees' thresholds.
type Shot = { readonly z: number } | { readonly height: number }
const world = (shot: Shot, levels: boolean): Space.World<Name> => ({
  camera:
    "z" in shot
      ? {
          position: [5, 2.6, shot.z],
          target: [5, 2.6, shot.z - 1],
          projection: { kind: "perspective", fov: (2 * Math.atan(0.5) * 180) / Math.PI },
        }
      : { position: [5, 60, 40], target: [5, 0, -150], projection: { kind: "orthographic", height: shot.height } },
  light: { direction: [-0.6, 0.5, 0.4], shadow: true },
  things: [
    { mesh: "ground", rotation: [-90, 0, 0], color: "#6E6A4A" },
    { placements: rows, things: [tree(levels)] },
  ],
})

const counting = Effect.gen(function* () {
  const real = yield* Gpu.current
  const sizes: Array<number> = []
  let last: Float32Array = new Float32Array()
  const gpu = Gpu.Gpu.of({
    solidText: real.solidText,
    stage: Effect.map(real.stage, (stage) => ({
      addTexture: (texture, pixelated, color) => stage.addTexture(texture, pixelated, color),
      addPanorama: (width, height, rgb) => stage.addPanorama(width, height, rgb),
      addMesh: (vertices, indices, surface, tangents) =>
        Effect.map(stage.addMesh(vertices, indices, surface, tangents), (index) => {
          sizes[index] = indices.length / 3
          return index
        }),
      render: (canvas, worlds, textures) =>
        Effect.suspend(() => {
          last = worlds[0]?.rows ?? new Float32Array()
          return stage.render(canvas, worlds, textures)
        }),
    })),
  })
  const triangles = () => {
    let count = 0
    for (let at = 0; at < last.length; at += INSTANCE_FLOATS) count += sizes[last[at + InstanceOffsets.mesh] ?? -1] ?? 0
    return count
  }
  return { gpu, triangles }
})

const [width, height] = [1920, 1080]
const picture = () => ({ width, height, rgba: new Uint8Array(width * height * 4) })
const flight = [-60, -20, 0, 20, 30, 70, 120, 200, 120, 70, 30, 20, 0, -20, -60].map((z) => z + 0)

await Effect.runPromise(
  Effect.gen(function* () {
    const { gpu, triangles } = yield* counting
    yield* Effect.gen(function* () {
      const withLevels = yield* source("Levels", { meshes })[PrepareId]
      const fineOnly = yield* source("Fine", { meshes })[PrepareId]
      const draw = (drawer: typeof withLevels, shot: Space.World<Name>) =>
        Effect.gen(function* () {
          const canvas = picture()
          yield* drawer.fill(canvas, shot)
          return canvas.rgba
        })
      const timed = (drawer: typeof withLevels, shot: Space.World<Name>) =>
        Effect.gen(function* () {
          yield* draw(drawer, shot)
          const times: Array<number> = []
          for (let run = 0; run < 5; run++) {
            const start = performance.now()
            yield* draw(drawer, shot)
            times.push(performance.now() - start)
          }
          times.sort((a, b) => a - b)
          return { ms: times[2] ?? 0, triangles: triangles() }
        })
      console.log("camera z  levels: triangles      ms   finest: triangles      ms")
      let sum = { levels: 0, fine: 0, levelsMs: 0, fineMs: 0 }
      for (const z of flight) {
        const a = yield* timed(withLevels, world({ z }, true))
        const b = yield* timed(fineOnly, world({ z }, false))
        sum = {
          levels: sum.levels + a.triangles,
          fine: sum.fine + b.triangles,
          levelsMs: sum.levelsMs + a.ms,
          fineMs: sum.fineMs + b.ms,
        }
        console.log(
          `${String(z).padStart(8)}  ${String(a.triangles).padStart(17)} ${a.ms.toFixed(1).padStart(7)}  ${String(b.triangles).padStart(17)} ${b.ms.toFixed(1).padStart(7)}`,
        )
      }
      console.log(
        `whole flight: ${(sum.levels / sum.fine).toFixed(3)} of the triangles, ${(sum.levelsMs / sum.fineMs).toFixed(3)} of the time`,
      )

      // Pictures exactly as tall as the thresholds, and just either side, then the flight.
      const exact: ReadonlyArray<Shot> = [
        ...[19.999999, 20, 20.000001, 69.999999, 70, 70.000001].map((height) => ({ height })),
        ...flight.map((z) => ({ z })),
      ]
      const alone = new Map<Shot, Uint8Array>()
      for (const [index, shot] of exact.entries()) {
        const fresh = yield* source(`Alone ${index}`, { meshes })[PrepareId]
        alone.set(shot, yield* draw(fresh, world(shot, true)))
      }
      const orders = {
        "in order": exact,
        reversed: [...exact].reverse(),
        shuffled: exact
          .map((shot, i) => ({ shot, key: (i * 7919) % 31 }))
          .sort((a, b) => a.key - b.key)
          .map(({ shot }) => shot),
      }
      for (const [name, order] of Object.entries(orders)) {
        let same = 0
        for (const shot of order) {
          const rgba = yield* draw(withLevels, world(shot, true))
          const expected = alone.get(shot)
          if (expected !== undefined && rgba.every((value, i) => value === expected[i])) same++
        }
        console.log(`${name}: ${same} of ${order.length} frames the same pixels as drawn alone`)
      }
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
