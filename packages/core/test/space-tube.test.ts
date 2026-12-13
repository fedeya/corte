import { source as spaceSource, type Named } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// On the GPU: a tube is drawn where a cylinder laid along it is, and its texture shows upright and
// the right way round seen from outside.

/** Its four quarters red, blue, green and yellow, seen from the front, in a band two texels wide. */
const quarters: Named = {
  width: 4,
  height: 2,
  rgba: Uint8Array.from(
    [
      [0, 0, 0],
      [255, 0, 0],
      [0, 0, 255],
      [0, 0, 0],
      [0, 0, 0],
      [0, 255, 0],
      [255, 255, 0],
      [0, 0, 0],
    ].flatMap((color) => [...color, 255]),
  ),
  sampling: "pixelated",
}

const Tubes = spaceSource("tubes", {
  meshes: {
    rail: Space.tube({
      points: [
        [-1.2, 0, 0],
        [1.2, 0, 0],
      ],
      radius: 0.2,
      segments: 48,
    }),
    rod: Space.cylinder({ radius: 0.2, height: 2.4, segments: 48 }),
    pole: Space.tube({
      points: [
        [0, 1, 0],
        [0, -1, 0],
      ],
      radius: 0.5,
      segments: 48,
      up: [0, 0, 1],
    }),
  },
  textures: { quarters },
})

/** Draws worlds of the tubes into fresh canvases `size` square, from one prepared source. */
const painter = Effect.gen(function* () {
  const { fill } = yield* Tubes[PrepareId]
  return (world: Space.World, size = 100) =>
    Effect.gen(function* () {
      const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
      yield* fill(canvas, world)
      const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
      return { canvas, at }
    })
})

const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2.5 } }

it.effect.skipIf(!spaceReady)("draws a tube where a cylinder laid along it is", () =>
  Effect.gen(function* () {
    const drawn = yield* painter
    const light = { direction: [0.3, 0.6, 1], ambient: 0.3 } as const
    const tube = yield* drawn({ camera: front, light, things: [{ mesh: "rail", color: "#FFFFFF" }] })
    const rod = yield* drawn({
      camera: front,
      light,
      things: [{ mesh: "rod", color: "#FFFFFF", rotation: [0, 0, 90] }],
    })
    let differ = 0
    for (let index = 3; index < tube.canvas.rgba.length; index += 4) {
      if (tube.canvas.rgba[index] !== rod.canvas.rgba[index]) differ++
    }
    expect(differ).toBeLessThan(8)
    expect(tube.at(50, 50)[3]).toBe(255)
    expect(tube.at(50, 40)[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows a tube's texture upright and the right way round seen from outside", () =>
  Effect.gen(function* () {
    const drawn = yield* painter
    const { at } = yield* drawn({
      camera: front,
      things: [{ mesh: "pole", color: "#FFFFFF", texture: "quarters", material: { unlit: true } }],
    })
    expect(at(40, 30).slice(0, 3)).toEqual([255, 0, 0])
    expect(at(60, 30).slice(0, 3)).toEqual([0, 0, 255])
    expect(at(40, 70).slice(0, 3)).toEqual([0, 255, 0])
    expect(at(60, 70).slice(0, 3)).toEqual([255, 255, 0])
  }).pipe(Effect.provide(services)),
)
