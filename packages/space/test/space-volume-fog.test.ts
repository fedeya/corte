import { source } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

const slab = Space.box({ width: 1.2, height: 1.2, depth: 0.4 })
const World = source("Fog", {
  meshes: {
    slab,
    ball: Space.sphere({ radius: 0.6, segments: 64, rings: 32 }),
    pair: Space.combine([
      { mesh: slab, position: [0, 0, 2] },
      { mesh: slab, position: [0, 0, -9] },
    ]),
    wall: Space.plane({ width: 80, height: 80 }),
    dot: Space.plane({ width: 0.1, height: 0.1 }),
  },
})
const wall: Space.Thing = { mesh: "wall", position: [0, 0, -10], color: "black", material: { unlit: true } }
// Keep the opaque pass active even when the central ray misses.
const aside: Space.Thing = { mesh: "dot", position: [1, 0, 0] }
const glass = (material: Space.Material) => ({
  mesh: "slab",
  position: [0, 0, 2] as const,
  material: { ior: 1, roughness: 0, ...material },
})
const clear = glass({ volume: {} })
const beam: Space.SpotLight = {
  kind: "spot",
  position: [-14, 0, -4],
  target: [10, 0, -4],
  color: "#FFE7B8",
  intensity: 6,
  range: 40,
  angle: 14,
  softness: 0.4,
  shadow: false,
}
const sky = { kind: "gradient", zenith: "black", horizon: "black", ground: "black" } as const
const scene = {
  camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 2.4 } },
  light: false,
  sky,
  lights: [beam],
  fog: { color: "black", near: 5, far: 25, scatter: {} },
} as const
const side = 257
const pixels = Effect.fnUntraced(function* (world: Space.World, size = side) {
  const rgba = new Uint8Array(size * size * 4)
  yield* (yield* World[PrepareId]).fill({ width: size, height: size, rgba }, world)
  return rgba
})
const center = Effect.fnUntraced(function* (world: Space.World) {
  const size = 65
  const rgba = yield* pixels(world, size)
  const at = ((size * size - 1) / 2) * 4
  return [...rgba.subarray(at, at + 4)]
})

// The reference filters half-resolution fog. Contacts march each distinct ray.
const matches = (actual: ReadonlyArray<number>, reference: ReadonlyArray<number>) => {
  for (const [i, value] of reference.entries()) {
    expect(Math.abs((actual[i] ?? -255) - value), JSON.stringify({ actual, reference })).toBeLessThanOrEqual(3)
  }
}

for (const antialias of [false, true]) {
  for (const [mesh, turn] of [
    ["slab", 0],
    ["slab", 50],
    ["ball", 0],
  ] as const) {
    it.effect.skipIf(!spaceReady)(
      `keeps the whole beam across the ${mesh} outline at ${turn}° (antialias ${antialias})`,
      () =>
        Effect.gen(function* () {
          const shot = { ...scene, antialias }
          const bare = yield* pixels({ ...shot, things: [wall] })
          expect(bare[((side * side - 1) / 2) * 4]).toBeGreaterThan(140)
          for (const offset of [0, 0.4, 0.7]) {
            const shift = (offset * scene.camera.projection.height) / side
            const pane: Space.Thing = { ...clear, mesh, rotation: [0, turn, 0], position: [shift, shift, 2] }
            const image = yield* pixels({ ...shot, things: [wall, pane] })
            let error = 0
            for (const [i, value] of image.entries()) error = Math.max(error, Math.abs(value - bare[i]!))
            expect(error, JSON.stringify({ mesh, turn, offset })).toBeLessThanOrEqual(3)
          }
        }).pipe(Effect.provide(services)),
    )
  }

  for (const fog of [false, true]) {
    it.effect.skipIf(!spaceReady)(`dyes only the covered share of the edge (fog ${fog}, antialias ${antialias})`, () =>
      Effect.gen(function* () {
        const { fog: mist, ...dry } = scene
        const shot = { ...dry, antialias, ...(fog ? { fog: mist } : {}) }
        const back = fog ? wall : { ...wall, color: "#9a8b6d" }
        const bare = yield* pixels({ ...shot, things: [back] })
        // Black absorbs all the covered samples, measuring the uncovered light
        // without assuming a particular sample pattern. Each covered ray crosses
        // exactly one absorption distance through this face-on slab.
        const linear = (byte: number) => {
          const c = byte / 255
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        }
        for (const offset of [0.4, 0.7]) {
          const shift = (offset * scene.camera.projection.height) / side
          const draw = (color: string) => {
            const pane = glass({ volume: { absorption: { color, distance: 0.4 } } })
            return pixels({ ...shot, things: [back, { ...pane, position: [shift, shift, 2] }] })
          }
          const uncovered = yield* draw("black")
          const tinted = yield* draw("#E0E0E0")
          let error = 0
          for (let i = 0; i < bare.length; i += 4) {
            const light = linear(uncovered[i]!)
            const expected = light + (linear(bare[i]!) - light) * linear(224)
            error = Math.max(error, Math.abs(linear(tinted[i]!) - expected))
          }
          expect(error).toBeLessThan(0.01)
        }
      }).pipe(Effect.provide(services)),
    )
  }

  for (const [name, solid, shown] of [
    ["wall", wall, true],
    ["sky", aside, true],
    ["transparent", aside, false],
  ] as const) {
    it.effect.skipIf(!spaceReady)(`keeps the beam beyond glass against ${name} (antialias ${antialias})`, () =>
      Effect.gen(function* () {
        const shot = { ...scene, sky: { ...sky, shown }, antialias }
        const bare = yield* center({ ...shot, things: [solid] })
        expect(bare[0]).toBeGreaterThan(140)
        expect(bare[3]).toBeGreaterThan(60)
        if (!shown) expect(bare[3]).toBeLessThan(100)
        matches(yield* center({ ...shot, things: [solid, glass({ transmission: 1 })] }), bare)
        matches(yield* center({ ...shot, things: [solid, clear] }), bare)
      }).pipe(Effect.provide(services)),
    )
  }
}

it.effect.skipIf(!spaceReady)(
  "stops at the nearest wall and transmits only the fog behind the glass through the dye",
  () =>
    Effect.gen(function* () {
      const dye = glass({ volume: { absorption: { color: "#00FF00", distance: 0.4 } } })
      const foreground: Space.SpotLight = {
        ...beam,
        position: [-14, 0, 4],
        target: [10, 0, 4],
        angle: 3,
        intensity: 30,
        color: "blue",
      }
      const shot = { ...scene, fog: { ...scene.fog, near: 0 }, lights: [foreground, beam] }
      const bare = yield* center({ ...shot, things: [wall] })
      const front = yield* center({ ...shot, lights: [foreground], things: [wall] })
      expect(front[2]).toBeGreaterThan(100)
      expect(bare[1]).toBeGreaterThan(100)
      matches(yield* center({ ...shot, things: [wall, dye] }), [0, bare[1] ?? 0, front[2] ?? 0, 255])
      const transparent = { ...shot, lights: [{ ...foreground, color: "white" }, beam], sky: { ...sky, shown: false } }
      matches(
        yield* center({ ...transparent, things: [aside, clear] }),
        yield* center({ ...transparent, things: [aside] }),
      )
      for (const z of [0, 2]) {
        const stop: Space.Thing = { ...wall, position: [0, 0, z] }
        matches(yield* center({ ...shot, things: [wall, clear, stop] }), front)
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "follows the displaced exit through a narrow beam, including frosted and dispersive glass",
  () =>
    Effect.gen(function* () {
      // At 60 degrees, Snell's law displaces the central ray sideways by
      // thickness * sin(incident - refracted) / cos(refracted).
      const angle = Math.PI / 3
      const bent = Math.asin(Math.sin(angle) / 1.5)
      const x = (-0.4 * Math.sin(angle - bent)) / Math.cos(bent)
      const tilted = { ...glass({ ior: 1.5, volume: {} }), rotation: [0, 60, 0] as const }
      // In perspective the ray continues from the exit in the
      // direction from the eye to that point. The beam is at depth 9.
      const exitDepth = 3 - 0.2 / Math.cos(angle) + (0.4 * Math.cos(angle - bent)) / Math.cos(bent)
      for (const projection of [scene.camera.projection, { kind: "perspective", fov: 16 }] as const) {
        for (const solid of [wall, aside]) {
          const shot = {
            ...scene,
            camera: { ...scene.camera, projection },
            lights: [
              {
                kind: "point",
                position: [projection.kind === "perspective" ? (x * 9) / exitDepth : x, 0, -4],
                range: 0.12,
                intensity: 200,
                color: "white",
                shadow: false,
              } satisfies Space.PointLight,
            ],
          }
          const bare = yield* center({ ...shot, things: [solid] })
          expect(bare[0]).toBeLessThan(40)
          for (const material of [tilted.material, { ior: 1.5, volume: {}, roughness: 0.3, dispersion: 1 }]) {
            const rgb = yield* center({ ...shot, things: [solid, { ...tilted, material }] })
            for (const value of rgb.slice(0, 3)) expect(value).toBeGreaterThan(100)
          }
        }
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("adds the material's own scatter and dims the distant beam once in linear light", () =>
  Effect.gen(function* () {
    const milk = glass({ volume: { scattering: { distance: 0.4 } } })
    const room = { ...scene, light: { direction: [0, 0, 1], ambient: 0, color: "#888888", scatter: 0 } } as const
    const red = Effect.fnUntraced(function* (shot: Space.World) {
      const [value = 0] = yield* center(shot)
      return ((value / 255 + 0.055) / 1.055) ** 2.4
    })
    const bare = yield* red({ ...room, things: [wall] })
    const glow = yield* red({ ...room, lights: [], things: [wall, milk] })
    const both = yield* red({ ...room, things: [wall, milk] })
    expect(glow).toBeGreaterThan(0.05)
    expect(Math.abs(both - glow - bare / Math.E)).toBeLessThan(0.01)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("counts only the first shell before a beam in an air gap and stops inside the gap", () =>
  Effect.gen(function* () {
    const material = { volume: { absorption: { color: "#808080", distance: 0.4 } } }
    const one = glass(material)
    const pair: Space.Thing = { mesh: "pair", material: one.material }
    const reference = yield* center({ ...scene, things: [wall, one] })
    expect(reference[0]).toBeGreaterThan(65)
    matches(yield* center({ ...scene, things: [wall, pair] }), reference)
    const stop: Space.Thing = { ...wall, position: [0, 0, 0] }
    expect(yield* center({ ...scene, things: [wall, stop, pair] })).toEqual([0, 0, 0, 255])
  }).pipe(Effect.provide(services)),
)
