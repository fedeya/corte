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
    [
      { rotation: [30, -10, 70], scale: [2, 0.5, 1] },
      { anchor: [0.1, 0, 0], hinge: { axis: [0, 1, 1], angle: 50, min: 0, max: 90 } },
    ],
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
      expect(
        dot(subtract(place(add(surface.point, surface.normal, 1e-3)), placed.point), placed.normal),
      ).toBeGreaterThan(0)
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

it("gives a point and its normal in another part's coordinates, to be placed back as that part places them", () => {
  const hand: ReadonlyArray<Space.Placement> = [
    { position: [0.4, 1.2, 0.9], rotation: [-20, 15, 5], scale: [1.1, 0.9, 1] },
    { anchor: [0, 0, 0.3], hinge: { axis: [1, 0, 0], angle: 12, min: -30, max: 30 } },
  ]
  for (const angle of [0, 2.5, 4]) {
    const keyChain = [keyboard, key(angle)]
    const world = Space.surfacePoint(keyChain)(top)
    const inHand = Space.surfacePoint(keyChain, { in: hand })(top)
    // Placed back by the hand, the point is where the key's is, and the normal turns back to the world's.
    const back = Space.surfacePoint(hand)(inHand)
    expect(length(subtract(back.point, world.point))).toBeLessThan(1e-12)
    expect(length(subtract(back.normal, world.normal))).toBeLessThan(1e-12)
    expect(length(subtract(Space.placement(keyChain, { in: hand })(top.point), inHand.point))).toBe(0)
  }
  // In its own coordinates a part's points stay where they are.
  const own = Space.placement([keyboard], { in: [keyboard] })([0.3, -0.2, 0.7])
  expect(length(subtract(own, [0.3, -0.2, 0.7]))).toBeLessThan(1e-12)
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
      // The finger hangs from a hand that is turned and squashed too, and is solved and drawn in
      // the hand's coordinates, as a finger nested in a hand is.
      const hand: Space.Placement = { position: [0.5, 1.3, 0.6], rotation: [-15, 30, 4], scale: [1, 0.85, 1.1] }
      const draw = Effect.fnUntraced(function* (angle: number, aim: "key" | "tip") {
        const surface = Space.surfacePoint([keyboard, key(angle)], { in: [hand] })(top)
        const finger = Kinematics.reach3D({
          root: add(surface.point, [0.1, 0.35, 0.3]),
          lengths: [0.25, 0.16, 0.12],
          joints: [{ min: 0, max: 105 }, {}],
          bend: [0, 1, 0.4],
          target: { ...surface, clearance: 0.05 },
        })
        expect(finger.reached).toBe(true)
        const last = finger.links.at(-1)
        if (last === undefined) throw new Error("a finger has links")
        const key3 = Space.placement([keyboard, key(angle)])(top.point)
        const tip = Space.placement([hand])(add(surface.point, surface.normal, 0.05))
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill(
          { width: size, height: size, rgba },
          {
            camera: {
              // From off to the side, so the two markers never cover each other.
              position: add(aim === "key" ? key3 : tip, [2, 1.5, 2.5]),
              target: aim === "key" ? key3 : tip,
              projection: { kind: "perspective", fov: 1.5 },
            },
            background: "#000000",
            things: [
              { ...keyboard, things: [{ ...key(angle), things: [marker(top.point, "#FF0000")] }] },
              {
                ...hand,
                things: [
                  {
                    position: last.position,
                    rotation: last.rotation,
                    things: [{ ...marker([0, last.length, 0], "#0000FF"), scale: [0.012, 0.012 / 0.85, 0.012 / 1.1] }],
                  },
                ],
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
