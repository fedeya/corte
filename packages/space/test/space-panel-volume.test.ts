import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import { source } from "../src/engine/source.ts"

const stage = source("Panel through glass", {
  textures: {
    // Passes the cutoff but requires the shadow map to check coverage.
    mask: { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 254]) },
  },
  meshes: {
    wall: Space.plane({ width: 6, height: 4 }),
    flag: Space.box({ width: 0.64, height: 0.55, depth: 0.08 }),
    glass: Space.box({ width: 2, height: 1.7, depth: 0.65 }),
    line: Space.plane({ width: 0.12, height: 2.2 }),
  },
})

it.effect.skipIf(!spaceReady)(
  "shadows a wall through a refracting volume under a panel",
  () =>
    Effect.gen(function* () {
      const { fill } = yield* stage[PrepareId]
      const width = 240
      const height = 144
      const draw = Effect.fnUntraced(function* (
        shadow: boolean,
        ior: number,
        mode: "single" | "mixed" | "fog" = "single",
      ) {
        const mixed = mode === "mixed"
        const panel: Space.RectAreaLight = {
          kind: "rectArea",
          position: [0, 2.4, 4],
          width: 0.7,
          height: 0.6,
          intensity: 0.7,
          color: "#FFFFFF",
          shadow,
        }
        const rgba = new Uint8Array(width * height * 4)
        yield* fill(
          { width, height, rgba },
          {
            camera: { position: [0, 0, 6], target: [0, 0, 0], projection: { kind: "orthographic", height: 3 } },
            antialias: true,
            ...(mode === "fog" ? { fog: { color: "black", near: 5, far: 12, scatter: { strength: 1 } } } : {}),
            light: { direction: [0, 1, 0], color: "#000000", ambient: 0, sky: "#000000" },
            lights: mixed
              ? [
                  { ...panel, color: "#0000FF", shadow: false },
                  { ...panel, color: "#FF0000" },
                ]
              : [panel],
            things: [
              { mesh: "wall", position: [0, 0, -1], color: "#FFFFFF", shadow: { cast: false } },
              { mesh: "flag", position: [-0.72, 0.87, 1], color: "#222222" },
              { mesh: "flag", position: [0.48, 0.87, 1], color: "#222222", ...(mixed ? { texture: "mask" } : {}) },
              {
                mesh: "line",
                position: [1.2, 0, -0.95],
                color: "#00FF00",
                material: { unlit: true },
                shadow: { cast: false },
              },
              {
                mesh: "glass",
                position: [1, 0, 0],
                rotation: [0, 35, 0],
                material: { ior, roughness: 0, volume: {} },
                shadow: { cast: false },
              },
            ],
          },
        )
        // Row 79 crosses both shadows and the green stripe behind the right one.
        return (x: number) => rgba.subarray((79 * width + x) * 4, (79 * width + x + 1) * 4)
      })
      const both = yield* draw(true, 1.5)
      const clear = yield* draw(false, 1.5)
      const straight = yield* draw(true, 1)
      const open = yield* draw(false, 1)
      const mixed = yield* draw(true, 1.5, "mixed")
      const fog = yield* draw(true, 1.5, "fog")
      const litFog = yield* draw(false, 1.5, "fog")
      // Scattering fills part of the shadow at the refracted contact.
      expect(fog(162)[0]).toBeGreaterThan(both(162)[0]!)
      expect(fog(162)[0]).toBeLessThan(litFog(162)[0]!)
      // The left shadow is in direct view. The right one is lit at a refracted contact.
      for (const x of [62, 162]) {
        expect(both(x)[0]).toBeLessThan(30)
        expect(clear(x)[0]).toBeGreaterThan(140)
        // The second panel shadows red via rays on the left and a map on the
        // right. The first panel still lights both in blue.
        expect(mixed(x)[0]).toBeLessThan(30)
        expect(mixed(x)[2]).toBeGreaterThan(140)
      }
      // Refraction moves the stripe from x=177 to x=185 with or without shadows.
      for (const flat of [straight, open]) {
        expect(flat(177)[1]).toBeGreaterThan(220)
        expect(flat(185)[1]).toBeLessThan(190)
      }
      for (const bent of [both, clear]) {
        expect(bent(177)[1]).toBeLessThan(190)
        expect(bent(185)[1]).toBeGreaterThan(220)
      }
    }).pipe(Effect.provide(services)),
  60_000,
)
