import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const glass = { transmission: 1, roughness: 0, thickness: 1, ior: 1.5 }
const pane = h.plane
  .geometry({ width: 3, height: 3 })
  .rotation([0, 45, 0])
  .material({ color: "white", ...glass })
const left = h.plane.geometry({ width: 3, height: 5 }).position([-1.5, 0, -2]).material({ unlit: true, color: "blue" })
const right = left.position([1.5, 0, -2]).material({ color: "red" })
const world = h.world
  .camera(camera)
  .environment({ light: false, sky: { kind: "gradient", zenith: "black", horizon: "black", ground: "black" } })
const prepare = (scene: Space.Picture) => {
  const Shot = Video.view({ name: "Glass", view: (v) => v.space(scene) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
const render = Effect.fnUntraced(function* (scene: Space.Picture) {
  const film = yield* prepare(scene)
  const { look } = yield* skiaOver(film.assets)
  return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
})

it.effect.skipIf(!spaceReady)("bends a camera image by IOR and scaled local distance, independent of coverage", () =>
  Effect.gen(function* () {
    for (const antialias of [false, true]) {
      const shot = world.environment({ antialias })
      const draw = (material: Space.Material, scale = 1) =>
        render(shot.children(left, right, pane.material(material).scale(scale)))
      const bent = yield* draw({})
      expect(bent.at(52, 48)[2]).toBeGreaterThan(220)
      expect(bent.at(52, 48)[0]).toBeLessThan(20)
      for (const edit of [{ ior: 1 }, { thickness: 0 }, { opacity: 0 }]) {
        const straight = yield* draw(edit)
        expect(straight.at(52, 48)[0]).toBeGreaterThan(220)
      }
      const faded = yield* draw({ opacity: 0.5 })
      expect(faded.at(52, 48)[0]).toBeGreaterThan(130)
      expect(faded.at(52, 48)[2]).toBeGreaterThan(130)
      const scaled = yield* draw({ thickness: 0.5 }, 2)
      expect(scaled.at(52, 48)).toEqual(bent.at(52, 48))
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("samples earlier glass, excludes foreground solids and supports secondary cameras", () =>
  Effect.gen(function* () {
    const other = Space.pass("Other", { camera })
    const see = Space.post("See", {
      params: Schema.Struct({}),
      inputs: { image: "passColor" },
      wgsl: "pixel = sample_image(input.screenUV);",
    })
    const foreground = h.plane
      .geometry({ width: 0.22, height: 2 })
      .position([-0.14, 0, 1])
      .material({ color: "lime", unlit: true })
    for (const antialias of [true, false]) {
      const shot = world.environment({ antialias })
      const plain = yield* render(shot.children(left, right, pane).post(see.with({}, { image: other.color })))
      expect(plain.at(52, 48)[2]).toBeGreaterThan(220)
      const blocked = yield* render(shot.children(left, right, pane, foreground))
      expect(blocked.at(52, 48)[1]).toBe(0)
      expect(blocked.at(52, 48)[0]).toBeGreaterThan(220)
      // The same mesh appears twice. Each angled pane shifts the seam about eight pixels.
      const twice = yield* render(
        shot.children(
          left,
          right,
          h.instances.placements([{ position: [0, 0, 0.5] }, { position: [0, 0, -0.5] }]).children(pane),
        ),
      )
      expect(plain.at(59, 48)[0]).toBeGreaterThan(220)
      expect(twice.at(59, 48)[2]).toBeGreaterThan(210)
      const frosted = shot.children(left, right, pane.material({ roughness: 1, thickness: 0 }))
      const frost = yield* render(frosted)
      expect(frost.at(48, 48)[2]).toBeGreaterThan(80)
      expect(frost.at(48, 48)[0]).toBeGreaterThan(80)
      expect((yield* render(frosted)).pixels).toEqual(frost.pixels)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fades highlights, emission and clear coat along with the base", () =>
  Effect.gen(function* () {
    const lit = world.environment({ sky: { kind: "gradient", zenith: "white", horizon: "white", ground: "white" } })
    const background = yield* render(lit.children(left, right))
    for (const transmission of [0, 1]) {
      const hidden = pane.material({ transmission, opacity: 0, emission: 1, coat: {} })
      expect((yield* render(lit.children(left, right, hidden))).pixels).toEqual(background.pixels)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("preserves scaled optical distance when a part is baked into a combined mesh", () =>
  Effect.gen(function* () {
    const mesh = Space.plane({ width: 3, height: 3 })
    const transform = { rotation: [0, 45, 0], scale: [1, 2, 0.25] } as const
    const baked = Space.combine([{ mesh, ...transform, material: glass }])
    const separate = yield* render(
      world.children(left, right, h.mesh(mesh).rotation(transform.rotation).scale(transform.scale).material(glass)),
    )
    const combined = yield* render(world.children(left, right, h.mesh(baked)))
    for (const x of [48, 49, 50, 51, 52, 53]) expect(combined.at(x, 48)).toEqual(separate.at(x, 48))
    expect(combined.at(52, 48)[0]).toBeGreaterThan(220)
  }).pipe(Effect.provide(services)),
)

it.effect("inspects inherited optics, restored edits and surfaces that cannot transmit", () =>
  Effect.gen(function* () {
    const mesh = Space.combine([{ mesh: Space.plane(), name: "Visor", material: glass }])
    const edited = h
      .mesh(mesh)
      .material({ ior: 1.3 })
      .materials({ Visor: { transmission: 0, roughness: 0.3 } })
    const restored = edited.material({ ior: undefined }).materials({ Visor: { transmission: undefined } })
    const film = yield* prepare(
      world.children(
        edited,
        restored,
        restored.material({ matte: true }),
        restored.material({ metalness: 1 }),
        restored.material({ unlit: true }),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      { surface: "Visor", transmission: 0, ior: 1.3, effectiveTransmission: 0 },
      { surface: "Visor", transmission: 1, ior: 1.5, roughness: 0.3, effectiveTransmission: 1 },
      { transmission: 1, matte: true, effectiveTransmission: 0 },
      { transmission: 1, metalness: 1, effectiveTransmission: 0 },
      { transmission: 1, unlit: true, effectiveTransmission: 0 },
    ])
  }).pipe(Effect.provide(services)),
)

it("rejects invalid optical parameters at the material boundary", () => {
  for (const bad of [
    { transmission: 1.01 },
    { transmission: -1 },
    { ior: 0.9 },
    { ior: Infinity },
    { thickness: -1 },
    { thickness: Number.NaN },
  ]) {
    expect(Schema.is(Space.Material)(bad)).toBe(false)
  }
})
