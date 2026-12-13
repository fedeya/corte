import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"

const World = spaceSource("Point shadows", { meshes: { cube: Space.box() }, textures: {} })
const camera: Space.Camera = {
  position: [0, 0, 10],
  target: [0, 0, 0],
  projection: { kind: "orthographic", height: 4 },
}
const lamp = (position: Space.Vec3, shadow: boolean): typeof Space.PointLight.Type => ({
  kind: "point",
  position,
  color: "white",
  intensity: 3,
  range: 8,
  shadow,
})
const drawn = (shot: Space.World) =>
  Effect.gen(function* () {
    const canvas = { width: 96, height: 96, rgba: new Uint8Array(96 * 96 * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    return { rgba: canvas.rgba, red: (x = 48, y = 48) => canvas.rgba[(y * 96 + x) * 4] ?? 0 }
  })

it.effect.skipIf(!spaceReady)("blocks a point light on all six sides and respects each caster's shadow flag", () =>
  Effect.gen(function* () {
    const axes: ReadonlyArray<Space.Vec3> = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ]
    for (const [x, y, z] of axes) {
      const along = (s: number): Space.Vec3 => [s * x, s * y, s * z]
      // Look past the blocker at the centre of the face pointing at the light.
      const room = (shadow: boolean, caster = true): Space.World => ({
        camera: {
          position: [4 * x + (x ? 0 : 2.5), 4 * y, 4 * z + (x ? 2.5 : 0)],
          target: along(0.5),
          projection: { kind: "perspective", fov: 20 },
        },
        light: false,
        lights: [lamp(along(4), shadow)],
        things: [
          { mesh: "cube", color: "white" },
          { mesh: "cube", position: along(2), scale: 0.7, shadow: caster },
        ],
      })
      const lit = (yield* drawn(room(false))).red()
      expect(lit).toBeGreaterThan(100)
      expect((yield* drawn(room(true))).red()).toBeLessThan(10)
      expect((yield* drawn(room(true, false))).red()).toBe(lit)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a diagonal shadow continuous across faces and independent of other maps", () =>
  Effect.gen(function* () {
    const spot = { kind: "spot", position: [0, 3, 3], range: 1, angle: 45, color: "white", shadow: true } as const
    const room = (shadow: boolean): Space.World => ({
      camera,
      light: false,
      lights: [spot, lamp([3, 0, 3.5], shadow), lamp([20, 0, 0], false), lamp([-20, 0, 0], true), spot],
      things: [
        { mesh: "cube", color: "white" },
        { mesh: "cube", position: [1.5, 0, 2], scale: 0.6 },
      ],
    })
    const lit = yield* drawn(room(false))
    const blocked = yield* drawn(room(true))
    // A long reach must not move the near plane past a nearby caster.
    const distant = yield* drawn({ ...room(true), lights: [{ ...lamp([3, 0, 3.5], true), range: 100_000 }] })
    for (let x = 44; x <= 52; x++) {
      expect(lit.red(x)).toBeGreaterThan(100)
      expect(blocked.red(x)).toBeLessThan(10)
      expect(distant.red(x)).toBeLessThan(10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("blocks light in fog behind a wall and follows the bulb when seeking", () =>
  Effect.gen(function* () {
    const room = (x: number, shadow = true): Space.World => ({
      camera,
      light: false,
      background: "black",
      lights: [lamp([x, 0, 0], shadow)],
      fog: { color: "black", near: 0, far: 20, scatter: { forward: 0 } },
      things: [{ mesh: "cube", position: [-1.5, 0, 0], scale: [0.2, 20, 20] }],
    })
    const blocked = yield* drawn(room(-3))
    expect(blocked.red()).toBeLessThan(5)
    expect((yield* drawn(room(-3, false))).red()).toBeGreaterThan(50)
    expect((yield* drawn(room(3))).red()).toBeGreaterThan(50)
    expect((yield* drawn(room(-3))).rgba).toEqual(blocked.rgba)
  }).pipe(Effect.provide(services)),
)

it.effect("edits a configured lamp immutably and reports shadows in clear air", () =>
  Effect.gen(function* () {
    const h = Space.tags
    // @ts-expect-error A first style needs a range and color.
    h.pointLight.position([0, 0, 0]).style({ shadow: true })
    // @ts-expect-error A spot still needs its cone angle.
    h.spotLight.style({ color: "white", range: 4, shadow: true })
    const bulb = h.pointLight.style({ color: "white", range: 4 }).position([0, 1, 0])
    const shadowed = bulb.style({ shadow: true })
    const spot = h.spotLight
      .position([2, 0, 0])
      .target({ world: [0, 0, 0] })
      .style({ color: "red", range: 5, angle: 45 })
      .style({ shadow: true })
    const Shot = Video.view({
      name: "Lamps",
      view: (v) =>
        v.space(
          h.world
            .camera(camera)
            .environment({ light: false })
            .children(h.group.position([1, 0, 0]).children(shadowed), bulb, shadowed.style({ shadow: false }), spot),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, { width: 96, height: 96 })
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.lights?.[0]).toMatchObject({ range: 4, shadow: true, position: [1, 1, 0] })
    expect(world.lights?.[1]?.shadow).toBeUndefined()
    const view = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    expect(view?.scattering).toBeUndefined()
    expect(view?.lights?.map(({ kind, shadowed }) => [kind, shadowed])).toEqual([
      ["point", true],
      ["point", false],
      ["point", false],
      ["spot", true],
    ])
  }).pipe(Effect.provide(services)),
)
