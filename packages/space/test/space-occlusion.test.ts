import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// A pale tray slides out of a dark housing on a desk, a glowing strip on its top, as a printer's
// paper does from under its scanner: occlusion hides the light from all round that the housing's
// lid and walls keep from the tray, wherever the camera is, and nothing else.

const meshes = { box: Space.box() }
const World = spaceSource("Occlusion", { meshes, textures: {} })

const width = 320
const height = 180

type Vec3 = readonly [number, number, number]

const box = (position: Vec3, scale: Vec3, color: string): Space.Thing => ({ mesh: "box", position, scale, color })

/** The desk, a wall behind it, the housing's walls, lid and back, and the tray `out` units out of it. */
const things = (out: number): ReadonlyArray<Space.Thing> =>
  [
    box([0, -0.04, 0.2], [3.4, 0.08, 3.0], "#9A8D7C"),
    box([0, 0.8, -1.4], [3.4, 1.7, 0.08], "#C9CDD2"),
    box([-0.65, 0.2, 0], [0.1, 0.4, 1.2], "#3A3B40"),
    box([0.65, 0.2, 0], [0.1, 0.4, 1.2], "#3A3B40"),
    box([0, 0.525, 0], [1.4, 0.25, 1.2], "#3A3B40"),
    box([0, 0.2, -0.575], [1.2, 0.4, 0.05], "#3A3B40"),
    box([0, 0.15, out], [1.0, 0.3, 1.0], "#E9E5DC"),
  ].concat({
    mesh: "box",
    position: [0.25, 0.305, out + 0.38],
    scale: [0.3, 0.01, 0.04],
    color: "#FF8A2A",
    material: { emission: 1 },
  })

const perspective = { kind: "perspective" } as const
// Level with the slot, looking into it; and the same eye tilted down, the lid out of the picture.
const slot: Space.Camera = {
  position: [0.35, 0.5, 2.4],
  target: [0, 0.32, 0.2],
  projection: { ...perspective, fov: 24 },
}
const cropped: Space.Camera = {
  position: [0.35, 0.5, 2.4],
  target: [0, 0.255, 0.2],
  projection: { ...perspective, fov: 10 },
}
const above: Space.Camera = {
  position: [1.3, 1.25, 3.1],
  target: [0, 0.3, 0.35],
  projection: { ...perspective, fov: 30 },
}

const world = (shot: {
  readonly camera: Space.Camera
  readonly out?: number
  readonly light?: Space.World["light"]
  readonly occlusion?: Space.World["occlusion"]
}): Space.World => ({
  camera: shot.camera,
  light: shot.light ?? { direction: [-0.4, 1, 0.5], ambient: 1 },
  background: "#000000",
  things: things(shot.out ?? 0),
  ...(shot.occlusion === undefined ? {} : { occlusion: shot.occlusion }),
})

const drawn = (shot: Space.World) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    return canvas.rgba
  })

/** The light at a point of the world, as the picture of `camera` shows it: green, decoded, over 3 by 3 pixels. */
const light = (rgba: Uint8Array, camera: Space.Camera, point: Vec3) => {
  const at = Space.project(camera, { x: 0, y: 0, width, height }, point)
  if (at === undefined) return Number.NaN
  const { x, y } = at
  let sum = 0
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const encoded = (rgba[((Math.round(y) + dy) * width + Math.round(x) + dx) * 4 + 1] ?? 0) / 255
      sum += encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
    }
  }
  return sum / 9
}

/** How much of the light from all round reaches `point`: its light with occlusion over its light without. */
const open = (camera: Space.Camera, out: number, point: Vec3, radius = 0.3) =>
  Effect.gen(function* () {
    const lit = yield* drawn(world({ camera, out, occlusion: { radius } }))
    const plain = yield* drawn(world({ camera, out }))
    return light(lit, camera, point) / light(plain, camera, point)
  })

it.effect.skipIf(!spaceReady)(
  "hides only the light from all round: the sun and a glow draw as they do without it",
  () =>
    Effect.gen(function* () {
      // No light from all round: the sun lights the tray and the strip glows under the lid.
      const sun: Space.Light = { direction: [-0.4, 1, 0.5], ambient: 0, shadow: { softness: 0.02 } }
      for (const camera of [slot, above]) {
        const plain = yield* drawn(world({ camera, light: sun }))
        const lit = yield* drawn(world({ camera, light: sun, occlusion: { radius: 0.3 } }))
        expect(Buffer.from(lit).equals(Buffer.from(plain))).toBe(true)
      }
      // With it, the strip's glow is still all there under the lid: only the light it'd reflect is hidden.
      const strip: Vec3 = [0.25, 0.31, 0.38]
      const glowing = yield* drawn(world({ camera: slot, occlusion: { radius: 0.3 } }))
      const glow = yield* drawn(world({ camera: slot, light: false, occlusion: { radius: 0.3 } }))
      expect(light(glowing, slot, strip)).toBeGreaterThan(light(glow, slot, strip))
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "darkens what's under a lid the camera doesn't see, the deeper the darker, from any camera",
  () =>
    Effect.gen(function* () {
      // The tray's top, a quarter unit in under the lid's edge, then further in: Blender's ambient
      // occlusion at a distance of 0.3 leaves 0.12 of the light there, then 0.11.
      const edge: Vec3 = [-0.2, 0.3, 0.35]
      const deep: Vec3 = [-0.2, 0.3, -0.05]
      for (const camera of [slot, cropped]) {
        const under = yield* open(camera, 0, edge)
        expect(under).toBeLessThan(0.25)
        expect(yield* open(camera, 0, deep)).toBeLessThanOrEqual(under + 0.05)
      }
      // The same point, seen with the lid in the picture and with it out of it.
      expect(Math.abs((yield* open(slot, 0, edge)) - (yield* open(cropped, 0, edge)))).toBeLessThan(0.08)
      // Slid out, the same part of the tray is in the open: the light reaches it whole.
      expect(yield* open(slot, 1, [-0.2, 0.3, 1.35])).toBeGreaterThan(0.97)
      // Half out, the part just past the lid's edge gets about half: Blender says 0.66 of it.
      const half = yield* open(above, 0.5, [-0.2, 0.3, 0.65])
      expect(half).toBeGreaterThan(0.5)
      expect(half).toBeLessThan(0.85)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("leaves the wall far behind the housing as light as it is, with no halo round it", () =>
  Effect.gen(function* () {
    // Just above the lid's top edge in the picture, on the wall more than a unit behind it.
    expect(yield* open(above, 0, [-0.2, 0.69, -1.36], 0.6)).toBeGreaterThan(0.99)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a frame alone as it draws it after other frames", () =>
  Effect.gen(function* () {
    const shot = (out: number) => world({ camera: above, out, occlusion: { radius: 0.3, strength: 0.8 } })
    const alone = yield* drawn(shot(0.5))
    yield* drawn(shot(0))
    yield* drawn(shot(1))
    const again = yield* drawn(shot(0.5))
    expect(Buffer.from(again).equals(Buffer.from(alone))).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the last occlusion sample at the corner of an odd-sized picture", () =>
  Effect.gen(function* () {
    // Each pixel spans 0.1 units. Only the bottom right pixel sees the patch.
    // Two walls just outside the picture hide light from it. All the other
    // samples in its filter are empty, so losing that last sample leaves it fully lit.
    const side = 65
    const patch = box([3.2, -3.2, -0.05], [0.1, 0.1, 0.1], "#FFFFFF")
    const walls = [box([3.5, -3.2, 0.5], [0.5, 2, 1], "#FFFFFF"), box([3.2, -3.5, 0.5], [2, 0.5, 1], "#FFFFFF")]
    const drawer = yield* World[PrepareId]
    const corner = (things: ReadonlyArray<Space.Thing>) =>
      Effect.gen(function* () {
        const rgba = new Uint8Array(side * side * 4)
        yield* drawer.fill(
          { width: side, height: side, rgba },
          {
            camera: { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "orthographic", height: 6.5 } },
            light: { direction: [0, 0, 1], ambient: 1 },
            occlusion: { radius: 1, strength: 1 },
            things,
          },
        )
        return rgba.at(-4) ?? 0
      })
    const plain = yield* corner([patch])
    const shaded = yield* corner([patch, ...walls])
    expect(shaded).toBeLessThan(plain - 10)
  }).pipe(Effect.provide(services)),
)
