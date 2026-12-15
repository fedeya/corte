import { timed } from "../src/engine/gpu.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// A headlight aimed across the camera into fog, its lamp outside the frame: the light it shows in
// the air, what blocks it, what hides it, and the same frame drawn in any order.

const meshes = { cube: Space.box(), ball: Space.sphere({ radius: 1 }), floor: Space.plane({ width: 80, height: 80 }) }
const World = spaceSource("World", { meshes, textures: {} })

const drawn = (shot: Space.World | Space.Exposures, width = 160, height = 90) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
    const brightness = (x: number, y: number) => {
      const [r = 0, g = 0, b = 0] = at(x, y)
      return r + g + b
    }
    return { canvas, at, brightness }
  })

const fog = { color: "#0C1018", near: 0, far: 30 } as const
type Spot = Space.SpotLight
const lamp = (style: Partial<Spot> = {}): Spot => ({
  kind: "spot",
  position: [-14, 1.2, 1],
  target: [10, 1.4, -3],
  color: "#FFE7B8",
  intensity: 6,
  range: 40,
  angle: 14,
  softness: 0.4,
  shadow: true,
  ...style,
})
const night = (world: Partial<Space.World> = {}): Space.World => ({
  camera: { position: [0, 1.6, 9], target: [0, 1.4, 0], projection: { kind: "perspective", fov: 50 } },
  light: false,
  background: "#0C1018",
  fog: { ...fog, scatter: {} },
  things: [{ mesh: "floor", rotation: [-90, 0, 0], color: "#55585E" }],
  lights: [lamp()],
  ...world,
})
const clearFog = { ...night(), fog }
// A point of empty air in the beam, on the far side of where the barrier stands from the lamp, and
// one nearer the lamp.
const beyond: [number, number] = [120, 40]
const nearer: [number, number] = [10, 41]

it.effect.skipIf(!spaceReady)("shows a lamp's light in the fog it crosses, the lamp out of the frame", () =>
  Effect.gen(function* () {
    const plain = yield* drawn(clearFog)
    const lit = yield* drawn(night())
    // Empty air where the beam runs is brighter than the fog without it; above the beam, the same.
    expect(lit.brightness(...beyond)).toBeGreaterThan(plain.brightness(...beyond) + 150)
    expect(lit.brightness(80, 5)).toBe(plain.brightness(80, 5))
    // Seen more along the light, it shows brighter: the lamp is to the left, the beam goes away.
    const ahead = yield* drawn(night({ fog: { ...fog, scatter: { forward: 0.8 } } }))
    expect(ahead.brightness(...nearer)).toBeGreaterThan(0)
    const strong = yield* drawn(night({ fog: { ...fog, scatter: { strength: 2 } } }))
    expect(strong.brightness(...beyond)).toBeGreaterThan(lit.brightness(...beyond))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("spreads a single lit fog block across all four columns of the filter", () =>
  Effect.gen(function* () {
    // The 18 by 18 picture has nine fog blocks on each axis, one world unit apart.
    // Only the middle block sees the lamp. Each of the four columns spans two pixels.
    const room = night({
      camera: { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "orthographic", height: 9 } },
      background: "black",
      fog: { color: "black", near: 0, far: 10, scatter: { forward: 0 } },
      lights: [{ kind: "point", position: [0, 0, 0], color: "white", intensity: 10, range: 0.75 }],
      things: [],
    })
    const { brightness } = yield* drawn(room, 18, 18)
    expect(brightness(4, 9)).toBe(0)
    expect(brightness(13, 9)).toBe(0)
    for (let x = 5; x <= 8; x++) {
      expect(brightness(x, 9)).toBeGreaterThan(0)
      expect(Math.abs(brightness(x, 9) - brightness(17 - x, 9))).toBeLessThan(4)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the same sunlit fog at a wall and in empty air across world scales", () =>
  Effect.gen(function* () {
    // The wall cuts the fog interval in half on the left. In smaller units both its depth
    // and the fog's far end exceed the largest finite half float in the scattering texture.
    const room = (unit: number) =>
      night({
        camera: { position: [0, 0, 0], target: [0, 0, -1], projection: { kind: "perspective", fov: 50 } },
        light: { direction: [0, 1, 0], ambient: 0, color: "#FFFFFF" },
        lights: [],
        fog: { ...fog, near: 16 * unit, far: 32 * unit, scatter: { forward: 0, strength: 0.5 } },
        things: [
          {
            mesh: "cube",
            position: [-8 * unit, 0, -25 * unit],
            scale: [16 * unit, 16 * unit, 2 * unit],
            color: "black",
            material: { unlit: true },
          },
        ],
      })
    const small = yield* drawn(room(1))
    const large = yield* drawn(room(4096))
    expect(small.brightness(50, 45)).toBeGreaterThan(100)
    expect(small.brightness(110, 45)).toBeGreaterThan(small.brightness(50, 45) + 40)
    for (const x of [50, 78, 81, 110]) {
      expect(Math.abs(large.brightness(x, 45) - small.brightness(x, 45))).toBeLessThan(5)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the beam when scattering starts partway through the shutter", () =>
  Effect.gen(function* () {
    const lit = night()
    const dim = (yield* drawn(clearFog)).brightness(...beyond)
    const bright = (yield* drawn(lit)).brightness(...beyond)
    const late = yield* drawn({ exposures: [clearFog, lit] })
    const early = yield* drawn({ exposures: [lit, clearFog] })
    expect(late.brightness(...beyond)).toBeGreaterThan(dim)
    expect(late.brightness(...beyond)).toBeLessThan(bright)
    expect(late.at(...beyond)).toEqual(early.at(...beyond))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("occludes the ambient light at a wall without dimming the headlight in the fog", () =>
  Effect.gen(function* () {
    const wall: Space.Thing = { mesh: "cube", position: [0, 1, 0], scale: [1, 2, 1], color: "#AAAAAA" }
    const road = night({ things: [...night().things, wall] })
    const occlusion = { radius: 1 }
    for (const antialias of [true, false]) {
      // The spot alone lights the road and fog. Neither receives any ambient light to lose.
      const direct = yield* drawn({ ...road, antialias })
      const same = yield* drawn({ ...road, antialias, occlusion })
      expect(Buffer.from(same.canvas.rgba).equals(Buffer.from(direct.canvas.rgba))).toBe(true)
      // With ambient light the wall darkens its footing, while the beam in empty air stays bright.
      const scene = { ...road, antialias, light: { direction: [0, 1, 0], ambient: 1, scatter: 0 } } as const
      const plain = yield* drawn(scene)
      const shaded = yield* drawn({ ...scene, occlusion })
      expect(shaded.brightness(80, 59)).toBeLessThan(plain.brightness(80, 59) - 30)
      expect(shaded.at(...nearer)).toEqual(plain.at(...nearer))
      expect(shaded.brightness(...nearer)).toBeGreaterThan(150)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a spot inside the fog interval when the cone surrounds the ray", () =>
  Effect.gen(function* () {
    // Along the axis, the spot and the point light illuminate the same air from depth 10 to 20.
    // Starting the march before 10 would also count the brighter air nearest the lamp.
    const light = { position: [0, 0, 0], color: "#FFFFFF", intensity: 0.8, range: 25 } as const
    const room = night({
      camera: { position: light.position, target: [0, 0, -1], projection: { kind: "perspective", fov: 50 } },
      fog: { ...fog, near: 10, far: 20, scatter: { forward: 0 } },
      things: [],
    })
    const point = yield* drawn({ ...room, lights: [{ ...light, kind: "point" }] })
    const spot = yield* drawn({ ...room, lights: [lamp({ ...light, target: [0, 0, -1], angle: 40, shadow: false })] })
    expect(point.brightness(80, 45)).toBeGreaterThan(100)
    expect(spot.at(80, 45)).toEqual(point.at(80, 45))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("is shadowed in the air by what's in the way, and hidden by what's in front", () =>
  Effect.gen(function* () {
    const plain = yield* drawn(clearFog)
    const barrier: Space.Thing = { mesh: "cube", position: [-6, 1.25, -0.6], scale: [0.4, 2.5, 2.6], color: "#8A8F99" }
    const blocked = yield* drawn(night({ things: [...night().things, barrier] }))
    // Behind the barrier, from the lamp, the air is the fog's alone.
    expect(Math.abs(blocked.brightness(...beyond) - plain.brightness(...beyond))).toBeLessThan(6)
    // Without its shadow the spot's light goes through the barrier, as it does onto things.
    const through = yield* drawn(night({ things: [...night().things, barrier], lights: [lamp({ shadow: false })] }))
    expect(through.brightness(...beyond)).toBeGreaterThan(plain.brightness(...beyond) + 150)
    // A thing between the camera and the beam hides the beam behind it, and only there.
    const front: Space.Thing = { mesh: "cube", position: [0.5, 1, 4.5], scale: [1, 2, 0.3], color: "#8A8F99" }
    const hidden = yield* drawn(night({ things: [...night().things, front] }))
    const covered = yield* drawn({ ...clearFog, things: [...clearFog.things, front] })
    expect(Math.abs(hidden.brightness(84, 40) - covered.brightness(84, 40))).toBeLessThan(6)
    expect(hidden.brightness(...beyond)).toBeGreaterThan(plain.brightness(...beyond) + 150)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "leaves the fog as it was with the lamp off or kept out, and the lamp's light without fog",
  () =>
    Effect.gen(function* () {
      // The same frame as with fog that doesn't scatter, the lamp lighting the road as it did.
      for (const lights of [[lamp({ intensity: 0 })], [lamp({ scatter: 0 })], []]) {
        const plain = yield* drawn({ ...clearFog, lights })
        expect((yield* drawn(night({ lights }))).canvas.rgba).toEqual(plain.canvas.rgba)
      }
      // No fog, no light in the air: the lamp lights the road where it falls, as it did before.
      const { fog: _, ...clear } = night()
      const dark = yield* drawn({ ...clear, lights: [lamp({ intensity: 0 })] })
      const road = yield* drawn(clear)
      expect(road.brightness(...beyond)).toBe(dark.brightness(...beyond))
      expect(road.brightness(95, 57)).toBeGreaterThan(dark.brightness(95, 57) + 20)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws a frame the same alone and in any order, the camera and barrier moving", () =>
  Effect.gen(function* () {
    const at = (t: number) =>
      night({
        camera: {
          position: [-3 + 6 * t, 1.6, 9],
          target: [-1 + 6 * t, 1.3, 0],
          projection: { kind: "perspective", fov: 50 },
        },
        things: [...night().things, { mesh: "cube", position: [-8 + 16 * t, 1.25, -0.6], scale: [0.4, 2.5, 2.6] }],
      })
    const times = [0, 0.25, 0.5, 0.75, 1]
    const forward = []
    for (const t of times) forward.push([...(yield* drawn(at(t))).canvas.rgba])
    const backward = []
    for (const t of [...times].reverse()) backward.unshift([...(yield* drawn(at(t))).canvas.rgba])
    expect(backward).toEqual(forward)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("veils only the light behind each translucent surface", () =>
  Effect.gen(function* () {
    // The beam crosses the camera ray at z = 0. Black panes let us measure just the light in air.
    const pane = (z: number, material: Space.Material = { opacity: 0.9, unlit: true }): Space.Thing => ({
      mesh: "floor",
      position: [0, 0, z],
      color: "black",
      material,
    })
    for (const antialias of [true, false]) {
      const room = night({
        antialias,
        camera: { position: [0, 0, 10], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
        background: "black",
        sky: { kind: "gradient", shown: false, zenith: "black", horizon: "black", ground: "black" },
        fog: { color: "black", near: 0, far: 20, scatter: { forward: 0 } },
        lights: [lamp({ position: [-6, 0, 0], target: [6, 0, 0], angle: 20, range: 24, shadow: false })],
      })
      const read = (...things: Array<Space.Thing>) =>
        drawn({ ...room, things }).pipe(Effect.map((image) => image.brightness(80, 45)))
      const beam = yield* read()
      const behind = yield* read(pane(-4))
      const front = yield* read(pane(4))
      const middle = yield* read(pane(0))
      expect(beam).toBeGreaterThan(150)
      expect(Math.abs(behind - beam)).toBeLessThan(12)
      expect(front).toBeLessThan(beam * 0.5)
      expect(middle).toBeGreaterThan(front + 30)
      expect(middle).toBeLessThan(beam - 30)
      expect(Math.abs((yield* read(pane(-4), pane(4))) - front)).toBeLessThan(12)
      // A dark glass pane can't tint the light on the camera's side of it either.
      const glass = { transmission: 1, ior: 1.5, roughness: 0, thickness: 0 }
      expect(Math.abs((yield* read(pane(-4, glass))) - beam)).toBeLessThan(12)
      // Untinted glass behind the beam must not add its light twice.
      const window = { ...pane(-4, { ...glass, ior: 1, thickness: 0.5 }), color: "white" }
      expect(Math.abs((yield* read(window)) - beam)).toBeLessThan(12)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("frosts a beam behind each pane without blurring the light in front", () =>
  Effect.gen(function* () {
    const room = night({
      camera: { position: [0, 0, 10], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
      background: "black",
      sky: { kind: "gradient", shown: false, zenith: "black", horizon: "black", ground: "black" },
      fog: { color: "black", near: 0, far: 20, scatter: { forward: 0 } },
      lights: [lamp({ position: [-6, 0, 0], target: [6, 0, 0], angle: 10, range: 24 })],
    })
    const pane = (z: number, mesh = "floor"): Space.Thing => ({
      mesh,
      position: [0, 0, z],
      color: "white",
      shadow: false,
      material: { transmission: 1, roughness: 1, ior: 1.5, thickness: 0 },
    })
    for (const antialias of [true, false]) {
      const read = (...things: Array<Space.Thing>) => drawn({ ...room, antialias, things }, 321, 181)
      const beam = yield* read()
      const behind = yield* read(pane(-4))
      const front = yield* read(pane(4))
      const pair = yield* read(pane(-4), pane(4))
      const curved = yield* read(pane(-4, "ball"))
      // Just outside the cone, only a pane between camera and light spreads the beam.
      expect(beam.brightness(160, 64)).toBeLessThan(10)
      expect(behind.brightness(160, 64)).toBeLessThan(30)
      expect(front.brightness(160, 64)).toBeGreaterThan(40)
      expect(pair.brightness(160, 64)).toBeGreaterThan(40)
      expect(Math.abs(curved.brightness(160, 90) - beam.brightness(160, 90))).toBeLessThan(15)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows through clear things and over a clear background", () =>
  Effect.gen(function* () {
    const plain = yield* drawn(clearFog)
    const pane: Space.Thing = {
      mesh: "cube",
      position: [0, 1.4, 3],
      scale: [3, 2, 0.05],
      color: "#88CCFF",
      material: { opacity: 0.5 },
    }
    for (const antialias of [true, false]) {
      const veiled = yield* drawn(night({ antialias, things: [...night().things, pane] }))
      const fogged = yield* drawn({ ...clearFog, antialias, things: [...clearFog.things, pane] })
      expect(veiled.brightness(80, 40)).toBeGreaterThan(fogged.brightness(80, 40) + 40)
    }
    // Where nothing covers and nothing's painted, the light covers as much as it's bright.
    const { background: _, ...bare } = night()
    const over = yield* drawn(bare)
    expect(over.at(...beyond)[3]).toBeGreaterThan(20)
    expect(over.at(80, 5)[3]).toBe(0)
    expect(plain.at(80, 5)[3]).toBe(255)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows the sun's light in the fog, shadowed in shafts by what blocks it", () =>
  Effect.gen(function* () {
    const posts = Array.from({ length: 6 }, (_, i): Space.Thing => ({
      mesh: "cube",
      position: [-6 + i * 2.4, 3, -4],
      scale: [0.6, 6, 0.6],
    }))
    const sun: Space.Light = { direction: [0, 1.2, -1], color: "#FFFFFF", ambient: 0, shadow: {} }
    const world = night({ light: sun, lights: [], things: [...night().things, ...posts] })
    const hazy = yield* drawn(world)
    const plain = yield* drawn({ ...world, fog })
    const kept = yield* drawn({ ...world, light: { ...sun, scatter: 0 } })
    expect(kept.canvas.rgba).toEqual(plain.canvas.rgba)
    // Along a row of air above the road, the fog shows lit between the posts' shadows, and darker
    // in them, where it's the same without scattering.
    const row = Array.from({ length: 160 }, (_, x) => hazy.brightness(x, 30) - plain.brightness(x, 30))
    expect(Math.max(...row)).toBeGreaterThan(30)
    expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(20)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the sun out of the fog below thin panels and lets it through their gap", () =>
  Effect.gen(function* () {
    // The camera sees only fog. Both panels are above the frame, with a gap at x = 0.
    const panels = [-1.5, 1.5].map((x): Space.Thing => ({ mesh: "cube", position: [x, 3, 0], scale: [1.5, 0.02, 10] }))
    const room = night({
      camera: { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
      light: { direction: [0, 1, 0], color: "#FFFFFF", ambient: 0, shadow: {} },
      lights: [],
      fog: { ...fog, near: 1, far: 9, scatter: { forward: 0 } },
      things: panels,
    })
    const thin = yield* drawn(room)
    // A distant mesh changes the sun's depth range without changing what blocks its light.
    const deep = yield* drawn({ ...room, things: [...panels, { mesh: "cube", position: [0, -15, 0], shadow: false }] })
    expect(thin.brightness(80, 45)).toBeGreaterThan(thin.brightness(46, 45) + 200)
    expect(thin.at(46, 45)).toEqual(deep.at(46, 45))
    expect(thin.at(80, 45)).toEqual(deep.at(80, 45))
  }).pipe(Effect.provide(services)),
)

const feedInput = Space.input.pass("feed", "color")
it.effect.skipIf(!spaceReady)("keeps the air behind a mirror out of its reflection", () =>
  Effect.gen(function* () {
    const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
    const reflected = Space.pass("Floor", { mirror: { placements: [floor] } })
    const copy = Space.shader("Copy", { surface: Space.wgsl`surface.color=${feedInput.sample}(input.screenUV).rgb;` })
    // A beam wholly under the floor, which the floor hides from the camera and the mirror can't see:
    // the same frame whether the fog shows it or not.
    const frame = (lit: boolean) => {
      const Stage = Space.view({
        name: "Mirror",
        view: (h) =>
          h.world
            .camera({ position: [0, 4, 6], target: [0, 0, 0], projection: { kind: "perspective", fov: 50 } })
            .environment({
              light: false,
              background: "#000000",
              fog: { color: "#000000", near: 0, far: 20, scatter: {} },
            })
            .children(
              h.plane
                .geometry({ width: 30, height: 30 })
                .placement(floor)
                .material({ unlit: true })
                .material(copy.with({ feed: reflected.color })),
              h.spotLight
                .position([-12, -2, 3])
                .target({ world: [12, -2, 3] })
                .style({ color: "#FFFFFF", intensity: 8, range: 40, angle: 10, scatter: lit ? 1 : 0 }),
            ),
      })
      const Shot = Video.view({ name: "Shot", view: (h) => h.space(Stage(h, {})) })
      return Film.prepare(
        Film.make({
          video: { width: 64, height: 64, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      ).pipe(
        Effect.flatMap((film) =>
          Effect.flatMap(skiaOver(film.assets), ({ look }) =>
            Effect.flatMap(film.sceneAt(Film.FrameIndex.make(0)), look),
          ),
        ),
      )
    }
    expect((yield* frame(true)).pixels).toEqual((yield* frame(false)).pixels)
  }).pipe(Effect.provide(services)),
)

it("refuses a scatter that isn't one, saying what it takes", () => {
  const decode = Schema.decodeUnknownExit(Space.World)
  const world = { ...night(), fog: { ...fog, scatter: { forward: 1 } } }
  expect(String(decode(world))).toMatch(/between 0 and 0\.9[\s\S]*"fog"[\s\S]*"scatter"[\s\S]*"forward"/)
  expect(String(decode({ ...night(), lights: [lamp({ scatter: -1 })] }))).toMatch(/"lights"[\s\S]*"scatter"/)
})

it.effect.skipIf(!spaceReady)("counts surviving layers across panes without changing the picture", () =>
  Effect.gen(function* () {
    for (const antialias of [true, false]) {
      const pane = (z: number, material: Space.Material): Space.Thing => ({
        mesh: "floor",
        position: [0, 0, z],
        color: "white",
        material,
      })
      const shot = night({
        antialias,
        camera: { position: [0, 0, 10], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
        things: [
          pane(-3, { unlit: true, opacity: 0.7 }),
          pane(-2, { unlit: true }),
          pane(0, { unlit: true, opacity: 0.25 }),
          pane(1, { transmission: 1, roughness: 0.4, ior: 1.5, thickness: 0.2 }),
          pane(2, { unlit: true, opacity: 0.5 }),
        ],
      })
      const draw = drawn(shot, 65, 33)
      const plain = yield* draw
      const [times, measured] = yield* timed(draw, true)
      expect(measured.canvas.rgba).toEqual(plain.canvas.rgba)
      if (times.untimed) continue
      const world = times.worlds[0]
      expect(world?.steps.some((step) => step.step === "fog volume")).toBe(true)
      expect(world?.work).toMatchObject({
        coveredPixels: 65 * 33,
        transparentLayers: 65 * 33 * 3,
        peakLayers: 3,
        readbackBytes: 65 * 33 * 4,
      })
    }
  }).pipe(Effect.provide(services)),
)
