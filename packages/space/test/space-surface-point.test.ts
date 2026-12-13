import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Kinematics, Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

type Vec3 = Space.Vec3
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const length = (a: Vec3) => Math.hypot(...a)

// A keyboard turned, raised and squashed, and a key hinged at its back edge on it.
const keyboard: Space.Placement = { position: [0.3, 0.8, -0.2], rotation: [12, 30, -5], scale: [1.2, 0.8, 1.1] }
const key = (angle: number): Space.Placement => ({
  position: [0.2, 0.1, -0.7],
  hinge: { axis: [1, 0, 0], angle, min: 0, max: 4 },
})
const top: Space.SurfacePoint = { point: [0, 0, 1.1], normal: [0, 1, 0] }

it("places a surface's point as Space.placement does and keeps its normal square to the placed surface", () => {
  const placements = [
    [keyboard, key(3)],
    [{ rotation: [0, 0, 0], scale: [1, 3, 0.2] }],
    [{ rotation: [30, -10, 70], scale: [2, 0.5, 1] }, { anchor: [0.1, 0, 0], hinge: { axis: [0, 1, 1], angle: 50, min: 0, max: 90 } }],
    [{ target: [1, 2, 3], position: [0.5, 0, 0] }, { slide: { axis: [1, 0, 0], travel: 0.3, min: 0, max: 1 } }],
  ] satisfies ReadonlyArray<ReadonlyArray<Space.Placement>>
  const surfaces: ReadonlyArray<Space.SurfacePoint> = [top, { point: [0.2, -0.4, 0.3], normal: [1, 2, -0.5] }]
  for (const chain of placements) {
    const place = Space.placement(chain)
    for (const surface of surfaces) {
      const placed = Space.surfacePoint(chain)(surface)
      expect(length(subtract(placed.point, place(surface.point)))).toBeLessThan(1e-12)
      expect(length(placed.normal)).toBeCloseTo(1, 12)
      // Two directions along the surface, placed, stay square to the placed normal.
      const across: Vec3 = [surface.normal[1], -surface.normal[0], 0]
      const along: Vec3 = [
        surface.normal[1] * across[2] - surface.normal[2] * across[1],
        surface.normal[2] * across[0] - surface.normal[0] * across[2],
        surface.normal[0] * across[1] - surface.normal[1] * across[0],
      ]
      for (const tangent of [across, along]) {
        const moved = subtract(place(add(surface.point, tangent)), placed.point)
        expect(dot(moved, placed.normal) / length(moved)).toBeCloseTo(0, 12)
      }
      // It stays on the side of the surface it was on.
      expect(dot(subtract(place(add(surface.point, surface.normal, 1e-3)), placed.point), placed.normal)).toBeGreaterThan(0)
    }
  }
})

it("keeps a mirrored surface's normal on the side it was on, and gives no normal for one of no length", () => {
  const mirror = [{ scale: [-1, 1, 1] }] satisfies ReadonlyArray<Space.Placement>
  expect(Space.surfacePoint(mirror)({ point: [1, 0, 0], normal: [1, 0, 0] })).toEqual({
    point: [-1, 0, 0],
    normal: [-1, 0, 0],
  })
  expect(Space.surfacePoint([keyboard])({ point: [0, 0, 0], normal: [0, 0, 0] }).normal).toEqual([0, 0, 0])
})

it.effect.skipIf(!spaceReady)(
  "draws a fingertip held on a pressed key where the contact says, under a turned, squashed keyboard",
  () =>
    Effect.gen(function* () {
      const stage = spaceSource("Contact", { meshes: { cube: Space.box() } })
      const drawer = yield* stage[PrepareId]
      const size = 64
      const centre = (rgba: Uint8Array) => {
        const at = 4 * ((size / 2) * size + size / 2)
        return [...rgba.subarray(at, at + 3)]
      }
      const marker = (position: Vec3, color: string) => ({
        mesh: "cube",
        scale: 0.012,
        position,
        color,
        material: { unlit: true },
      })
      const draw = Effect.fnUntraced(function* (angle: number, aim: "key" | "tip") {
        const surface = Space.surfacePoint([keyboard, key(angle)])(top)
        const finger = Kinematics.reach3D({
          root: add(surface.point, [0.1, 0.35, 0.3]),
          links: [{ length: 0.25 }, { length: 0.16, jointAngle: { min: 0, max: 105 } }, { length: 0.12 }],
          bend: [0, 1, 0.4],
          target: { ...surface, clearance: 0.05 },
        })
        expect(finger.reached).toBe(true)
        const last = finger.links.at(-1)
        if (last === undefined) throw new Error("a finger has links")
        const target = add(surface.point, surface.normal, 0.05)
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill(
          { width: size, height: size, rgba },
          {
            camera: {
              // From off to the side, so the two markers never cover each other.
              position: add(aim === "key" ? surface.point : target, [2, 1.5, 2.5]),
              target: aim === "key" ? surface.point : target,
              projection: { kind: "perspective", fov: 1.5 },
            },
            background: "#000000",
            things: [
              { ...keyboard, things: [{ ...key(angle), things: [marker(top.point, "#FF0000")] }] },
              {
                position: last.position,
                rotation: last.rotation,
                things: [marker([0, last.length, 0], "#0000FF")],
              },
            ],
          },
        )
        return centre(rgba)
      })
      // Drawn out of order and between stops, the key's point and the tip are where the contact says.
      for (const angle of [3, 0, 1.25, 4, 0.5]) {
        expect(yield* draw(angle, "key")).toEqual([255, 0, 0])
        expect(yield* draw(angle, "tip")).toEqual([0, 0, 255])
      }
    }).pipe(Effect.provide(services)),
)
