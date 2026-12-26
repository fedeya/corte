import * as Shadows from "../src/engine/shadows.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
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
const lamp = (position: Space.Vec3, shadow?: Space.Shadow): Space.PointLight => ({
  kind: "point",
  position,
  color: "white",
  intensity: 3,
  range: 8,
  ...(shadow === undefined ? {} : { shadow }),
})
const drawn = (shot: Space.World | Space.Exposures) =>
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
    const room = (x: number, shadow: Space.Shadow = true): Space.World => ({
      camera,
      light: false,
      background: "black",
      lights: [lamp([x, 0, 0], shadow)],
      fog: { color: "black", near: 0, far: 20, scatter: { forward: 0 } },
      things: [{ mesh: "cube", position: [-1.5, 0, 0], scale: [0.2, 20, 20] }],
    })
    const blocked = yield* drawn(room(-3))
    expect(blocked.red()).toBeLessThan(5)
    const bright = (yield* drawn(room(-3, false))).red()
    expect(bright).toBeGreaterThan(50)
    const dim = (yield* drawn(room(-3, { intensity: 0.5, softness: 0.1, resolution: 256 }))).red()
    expect(dim).toBeGreaterThan(blocked.red() + 10)
    expect(dim).toBeLessThan(bright - 10)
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
    const shadowed = bulb.style({ shadow: { resolution: 256, softness: 0.1, intensity: 0.5 } })
    const floor = h.plane.shadow(false).shadow({ receive: false })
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
            .children(
              h.group.position([1, 0, 0]).children(shadowed),
              bulb,
              shadowed.style({ shadow: false }),
              spot,
              floor,
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, { width: 96, height: 96 })
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.lights?.[0]).toMatchObject({
      range: 4,
      shadow: { resolution: 256, softness: 0.1, intensity: 0.5 },
      position: [1, 1, 0],
    })
    expect(world.lights?.[1]).not.toHaveProperty("shadow")
    const view = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    expect(view?.scattering).toBeUndefined()
    expect(view?.lights?.[0]?.shadow).toEqual({
      resolution: 256,
      softness: 0.1,
      intensity: 0.5,
      bias: 0,
      normalBias: "auto",
    })
    expect(view?.shadowSurfaces).toEqual([{ at: "things[1]", cast: false, receive: false }])
    expect(view?.lights?.map(({ kind, shadowed }) => [kind, shadowed])).toEqual([
      ["point", true],
      ["point", true],
      ["point", false],
      ["spot", true],
    ])
  }).pipe(Effect.provide(services)),
)

const key = (kind: "sun" | "point" | "spot", shadow?: Space.Shadow, receive = true, cast = true): Space.World => {
  const source = { ...lamp([3, 0, 3.5], shadow), intensity: 1.5 }
  return {
    camera,
    light: kind === "sun" ? { direction: [1, 0, 1], ambient: 0, ...(shadow === undefined ? {} : { shadow }) } : false,
    lights:
      kind === "sun" ? [] : kind === "spot" ? [{ ...source, kind: "spot", target: [0, 0, 0.5], angle: 70 }] : [source],
    things: [
      { mesh: "cube", color: "white", shadow: { cast: false, receive } },
      { mesh: "cube", position: [1.5, 0, 2], scale: 0.35, shadow: { cast, receive: false } },
    ],
  }
}

it.effect.skipIf(!spaceReady)("controls what casts and receives and dims only the blocked share of each light", () =>
  Effect.gen(function* () {
    for (const kind of ["sun", "point", "spot"] as const) {
      const preset = { resolution: 256, softness: 0, intensity: 1, bias: 0, normalBias: 0.01 }
      const dark = yield* drawn(key(kind, preset))
      const lit = yield* drawn(key(kind, false))
      const automatic = yield* drawn(key(kind))
      expect(automatic.red()).toBeLessThan(10)
      expect(automatic.rgba).toEqual((yield* drawn(key(kind, true))).rgba)
      expect(dark.red()).toBeLessThan(10)
      expect(lit.red()).toBeGreaterThan(95)
      expect((yield* drawn(key(kind, preset, false))).red()).toBe(lit.red())
      expect((yield* drawn(key(kind, preset, true, false))).red()).toBe(lit.red())
      expect((yield* drawn(key(kind, { ...preset, intensity: 0 }))).red()).toBe(lit.red())
      const half = (yield* drawn(key(kind, { ...preset, intensity: 0.5 }))).red()
      expect(half).toBeGreaterThan(30)
      expect(half).toBeLessThan(lit.red() - 15)
      expect((yield* drawn(key(kind, { ...preset, bias: -1 }))).red()).toBe(lit.red())
      expect((yield* drawn(key(kind, { ...preset, normalBias: 4 }))).red()).toBe(lit.red())
      const soft = yield* drawn(key(kind, { ...preset, softness: 0.55 }))
      expect(soft.red()).toBeGreaterThan(dark.red() + 10)
      expect(soft.red()).toBeLessThan(lit.red() - 10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("preserves each map's resolution alongside larger maps and across shutter samples", () =>
  Effect.gen(function* () {
    for (const kind of ["point", "spot", "sun"] as const) {
      const small = key(kind, { resolution: 43, softness: 0 })
      const large = key(kind, { resolution: 1024, softness: 0 })
      const low = yield* drawn(small)
      const high = yield* drawn(large)
      expect(low.rgba.some((v, i) => Math.abs(v - (high.rgba[i] ?? 0)) > 5)).toBe(true)
      const other = { ...lamp([50, 0, 0], true), shadow: { resolution: 128 } }
      const mixed = yield* drawn({
        ...small,
        lights: [other, ...(small.lights ?? []), { ...other, shadow: { resolution: 1024 } }],
      })
      expect(mixed.rgba.every((v, i) => Math.abs(v - (low.rgba[i] ?? 0)) <= 1)).toBe(true)
      const one = yield* drawn({ exposures: [small, large] })
      const two = yield* drawn({ exposures: [large, small] })
      expect(one.rgba.every((v, i) => Math.abs(v - (two.rgba[i] ?? 0)) <= 1)).toBe(true)
      expect(one.red()).toBeLessThan(10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fits the implicit sun to the same casters as an explicit sun in perspective", () =>
  Effect.gen(function* () {
    const room: Space.World = {
      camera: { position: [0, 0, 6], projection: { kind: "perspective", fov: 30 } },
      things: [
        { mesh: "cube", color: "white" },
        { mesh: "cube", position: [-0.5, 1, 1.25], scale: 0.5 },
      ],
    }
    const direction: Space.Vec3 = [-1, 2, 1.5]
    const automatic = yield* drawn(room)
    const explicit = yield* drawn({ ...room, light: { direction, shadow: true } })
    const open = yield* drawn({ ...room, light: { direction, shadow: false } })
    expect(automatic.rgba).toEqual(explicit.rgba)
    expect(automatic.red()).toBeLessThan(open.red() - 60)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("needs no array layers for lamps without casters or receivers", () =>
  Effect.gen(function* () {
    const lights = Array.from({ length: 300 }, () => lamp([2, 0, 4]))
    for (const shadow of [false, { receive: false }]) {
      const result = yield* drawn({ camera, light: false, lights, things: [{ mesh: "cube", color: "white", shadow }] })
      expect(result.red()).toBeGreaterThan(100)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("reports resolved participation per material run, shader and visible batch", () =>
  Effect.gen(function* () {
    const h = Space.tags
    const model = Space.combine([
      { name: "Glass", mesh: Space.box(), material: { transmission: 1 } },
      { name: "Metal", mesh: Space.box(), material: { transmission: 1 } },
      { name: "Trim", mesh: Space.box() },
    ])
    const blend = Space.shader("Veil", { composite: { alpha: "blend", wgsl: Space.wgsl`pixel.a *= 0.8;` } })
    const Shot = Video.view({
      name: "Finishes",
      view: (v) =>
        v.space(
          h.world.camera(camera).children(
            h
              .mesh(model)
              .materials({ Metal: { metalness: 1 }, Trim: { opacity: 0.49 } })
              .shadow({ receive: false }),
            h.box.material({ opacity: 0.5 }),
            h.box.material({ unlit: true }),
            h.box.material(blend.with()),
            h.box.material(blend.with()).shadow(true),
            h.sprite,
            h.instances.placements([{ opacity: 0 }, { opacity: 0.4 }]).children(h.box),
            h.instances.placements([{ opacity: 0.4 }, {}]).children(h.box),
          ),
        ),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.lights ?? [])).toMatchObject([{ kind: "sun", shadowed: true }])
    expect(layout.flatMap((n) => n.shadowSurfaces ?? [])).toEqual([
      { at: "things[0].materials.Glass", cast: false, receive: false },
      { at: "things[0].materials.Metal", cast: true, receive: false },
      { at: "things[0].materials.Trim", cast: false, receive: false },
      { at: "things[1]", cast: true, receive: true },
      { at: "things[2]", cast: true, receive: false },
      { at: "things[3]", cast: false, receive: true },
      { at: "things[4]", cast: true, receive: true },
      { at: "things[5]", cast: false, receive: true },
      { at: "things[6].things[0]", cast: false, receive: true },
      { at: "things[7].things[0]", cast: "material", receive: true },
    ])
  }).pipe(Effect.provide(services)),
)

it("keeps each reason with the choice that wins for this surface", () => {
  const material = { blends: false, transmission: 1, unlit: false }
  const glass = Shadows.participation({ mesh: "glass", shadow: { receive: false } }, material)
  expect(glass.casting(1)).toEqual({ cast: false, reason: "transmission" })
  expect(glass.receiveReason).toBe("mesh")
  const painted = Shadows.participation({ mesh: "glass", shadow: true }, material)
  expect(painted.casting(0.2)).toEqual({ cast: true, reason: "mesh" })
  expect(painted.receiveReason).toBe("default")
  const unlit = Shadows.participation(
    { mesh: "card", shadow: { receive: true } },
    { ...material, unlit: true, transmission: 0 },
  )
  expect(unlit.receiveReason).toBe("unlit")
  expect(unlit.casting(0.49).reason).toBe("opacity < 0.5")
  expect(unlit.casting(0.5).reason).toBe("opacity >= 0.5")
})

it("validates the shared light preset and keeps mesh participation separate", () => {
  const accepts = Schema.is(Space.Shadow)
  for (const good of [
    false,
    true,
    {},
    { intensity: 0.7, softness: 0.05, normalBias: 0, bias: -0.001, resolution: 1024 },
  ]) {
    expect(accepts(good)).toBe(true)
  }
  for (const bad of [
    { cast: false },
    { receive: true },
    { intensity: 1.1 },
    { intensity: -1 },
    { softness: -1 },
    { resolution: 0 },
    { resolution: 1.5 },
    { resolution: 4097 },
    { normalBias: -1 },
    { bias: Number.NaN },
  ]) {
    expect(accepts(bad)).toBe(false)
  }
  const preset = { resolution: 256, softness: 0.2, intensity: 0.5 }
  expect(Schema.is(Space.Thing)({ mesh: "cube", shadow: preset })).toBe(false)
  // @ts-expect-error Shadow settings belong inside a lamp's shadow field.
  Space.tags.spotLight.style({ color: "white", range: 4, angle: 30 }).style(preset)
  // @ts-expect-error Surfaces only say whether they cast or receive.
  Space.tags.box.shadow(preset)
})
