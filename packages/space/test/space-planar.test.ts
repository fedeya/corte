import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Deform, Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const base = h.plane
  .geometry({ width: 40, height: 40 })
  .rotation([-90, 0, 0])
  .material({ color: "#000000", ior: 1.5, roughness: 0.02 })
const gray = "#BBBBBB"
const floor = base.reflections("planar")
const card = h.plane.position([0, 1, 0]).material({ unlit: true, color: gray })
const swell = Deform.field("Swell", {
  params: Schema.Struct({ rise: Schema.Finite }),
  map: ([x, y, z], { rise }) => [x, y, z + rise],
})
const water = Space.shader("Waves", {
  params: Schema.Struct({ rise: Schema.Finite }),
  vertex: { maxDisplacement: ({ rise }) => Math.abs(rise), wgsl: Space.wgsl`vertex.position.z += params.rise;` },
})
const prepare = (
  panel: Space.Content,
  target: Space.Content,
  position: Space.Vec3 = [0, 3, 8],
  sky = gray,
  fog = false,
  aim: Space.Vec3 = [0, -1, 0],
) =>
  Film.prepare(
    Film.make({
      video: { width: 192, height: 108, fps: 24 },
      defaultFont: Inter,
      timeline: () =>
        Film.shot(
          Video.view({
            name: "Reflection",
            view: (v) =>
              v.space(
                h.world
                  .camera({ position, target: aim, projection: { kind: "perspective", fov: 30 } })
                  .environment({
                    ...(fog ? { fog: { color: "#000000", near: 0, far: 18 } } : {}),
                    light: { direction: [0, 1, 0], color: "#000000", ambient: 0, sky, ground: sky, shadow: false },
                  })
                  .children(panel, target),
              ),
          }),
          { length: "1 second" },
        ),
    }),
  )
const look = Effect.fnUntraced(function* (...args: Parameters<typeof prepare>) {
  const film = yield* prepare(...args)
  const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
  const image = yield* (yield* skiaOver(film.assets)).look(scene)
  return {
    image,
    passes: layout.flatMap((n) => n.passes ?? []),
    reflections: layout.flatMap((n) => n.reflections ?? []),
    ambient: layout.flatMap((n) => n.ambient ?? []),
  }
})

it.effect.skipIf(!spaceReady)("replaces the covered sky once and keeps the material's Fresnel response", () =>
  Effect.gen(function* () {
    const empty = card.position([100, 1, 0])
    const sky = (yield* look(base, empty)).image.at(96, 54)
    expect(sky[0]).toBeGreaterThan(0)
    expect((yield* look(floor, empty)).image.at(96, 54)).toEqual(sky)
    expect((yield* look(floor, card)).image.at(96, 54)).toEqual(sky)
    expect((yield* look(floor, card.material({ color: "#000000" }))).image.at(96, 54)).toEqual([0, 0, 0])
    const grazing = yield* look(floor, card, [0, 1, 14], "#000000")
    const front = yield* look(floor, card, [0, 8, 4], "#000000")
    expect(grazing.image.at(96, 54)[0]).toBeGreaterThan((front.image.at(96, 54)[0] ?? 0) * 2)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares a view across tilted tiles, overriding only inherited specular light", () =>
  Effect.gen(function* () {
    const tiles = h
      .group(
        h.plane.position([-0.5, 0, 0]).reflections("planar").material({ roughness: 0.1 }),
        h
          .mesh(Space.plane({ width: 1, height: 1 }))
          .position([0.5, 0, 0])
          .material(water.with({ rise: 0.02 }))
          .reflections("planar"),
      )
      .rotation([-90, 0, 6])
      .reflections("surroundings")
    for (const ambient of [false, true]) {
      const shot = yield* look(ambient ? tiles.ambient("surroundings") : tiles, card)
      expect(shot.passes.map((p) => p.outputs)).toEqual([["color", "depth"]])
      expect(shot.reflections.map((r) => r.reflects)).toEqual(["planar", "planar"])
      expect(shot.ambient).toHaveLength(ambient ? 1 : 0)
    }
    const plain = h.plane.material({ color: gray }).reflections("planar")
    for (const surface of [floor.material({ unlit: true }), plain, floor.material({ matte: true })]) {
      const shot = yield* look(surface, card)
      expect(shot.passes).toHaveLength(0)
      expect(shot.reflections).toHaveLength(0)
    }
    expect((yield* look(plain.material({ matte: true, coat: { strength: 1 } }), card)).passes).toHaveLength(1)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("projects the displaced point instead of sampling the rest plane", () =>
  Effect.gen(function* () {
    const metal = floor.material({ color: "#FFFFFF", metalness: 1 })
    const panel = card.geometry({ width: 1, height: 0.25 })
    for (const rise of [0.25, -0.25, 0.6]) {
      const shot = yield* look(metal.material(water.with({ rise })), panel, [0, 3, 8], "#000000")
      const rows = shot.image.inkRows().filter((y) => y > 18)
      const center = ((rows[0] ?? -1000) + (rows.at(-1) ?? -1000) + 1) / 2
      // Project the card reflected about y = rise with the 30 degree lens.
      const expected = 54 - ((54 / Math.tan(Math.PI / 12)) * 16 * rise) / (80 - 8 * rise)
      expect(Math.abs(center - expected)).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a high card in view when a deformation field lifts the floor", () =>
  Effect.gen(function* () {
    const panel = card.position([0, 4.5, 0]).geometry({ width: 1, height: 0.31 })
    const finish = { color: "#FFFFFF", metalness: 1, roughness: 0.02 }
    const lift = swell.with({ rise: 0.6 })
    const reflected = Effect.fnUntraced(function* (plane: Space.Content) {
      const shot = yield* look(plane, panel, [0, 3, 8], "#000000")
      expect(shot.passes).toHaveLength(1)
      return shot.image.inkRows().filter((y) => y > 80)
    })
    const control = yield* reflected(floor.material(finish).position([0, 0.6, 0]))
    expect(control.length).toBeGreaterThan(0)
    for (const plane of [
      floor.material(finish).deform(lift),
      h
        .mesh(Space.plane({ width: 40, height: 40 }))
        .rotation([-90, 0, 0])
        .material(finish)
        .deform(lift)
        .reflections("planar"),
    ]) {
      const rows = yield* reflected(plane)
      expect(Math.abs((rows[0] ?? -10) - (control[0] ?? -100))).toBeLessThanOrEqual(1)
      expect(Math.abs((rows.at(-1) ?? -10) - (control.at(-1) ?? -100))).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("orders a separate monitor before the reflection that sees it", () =>
  Effect.gen(function* () {
    const feed = Space.input.pass("feed", "color")
    const camera = Space.pass("Monitor", {
      camera: { position: [0, 4, 2], target: [0, 4, 0], projection: { kind: "orthographic", height: 2 } },
    })
    const copy = Space.shader("Display", { surface: Space.wgsl`surface.color = ${feed.sample}(vec2f(0.5)).rgb;` })
    const monitor = h.group(
      card.material(copy.with({ feed: camera.color })),
      card.position([0, 4, 0]).material({ color: "#FF0000" }),
    )
    for (const reversed of [true, false]) {
      const shot = reversed ? yield* look(monitor, floor) : yield* look(floor, monitor)
      expect(shot.passes.map((p) => p.outputs)).toEqual([["color"], ["color", "depth"]])
      const [red, , blue = 0] = shot.image.at(96, 54)
      expect(red).toBeGreaterThan(blue + 10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("fogs the path to the floor only once", () =>
  Effect.gen(function* () {
    const metal = floor.material({ color: "#FFFFFF", metalness: 1 })
    const position: Space.Vec3 = [0, 3, 8]
    const direct = card.position([0, -1, 0])
    const hidden = card.position([100, 1, 0])
    for (const fog of [false, true]) {
      const reflected = (yield* look(metal, card, position, "#000000", fog)).image.at(96, 54)[0]
      const reference = (yield* look(hidden, direct, position, "#000000", fog)).image.at(96, 54)[0]
      expect(Math.abs((reflected ?? -1) - (reference ?? -100))).toBeLessThanOrEqual(3)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("can cross the rest plane away from the displaced sheet", () =>
  Effect.gen(function* () {
    const pool = floor.geometry({ width: 4, height: 4 }).material(water.with({ rise: 0.1 }))
    for (const y of [0.13, 0.11, 0.101, 0, -0.101, -0.11, -0.13]) {
      for (const tilt of [0, 5]) {
        const aim: Space.Vec3 = [0, y + 30 * Math.tan((tilt * Math.PI) / 180), 0]
        const shot = yield* look(pool, card.position(aim).scale(3), [0, y, 30], gray, false, aim)
        expect(shot.passes).toHaveLength(1)
        expect(shot.image.at(96, 54)[0]).toBeGreaterThan(0)
      }
    }
    const far = floor.position([90, 3, 0])
    for (const surface of [far, far.material(water.with({ rise: 0.1 }))]) {
      const shot = yield* look(surface, card)
      expect(shot.image.inkRows().length).toBeGreaterThan(0)
    }
  }).pipe(Effect.provide(services)),
)

export const checkPlanar = () => {
  // @ts-expect-error A group has no single rest plane.
  h.group(base).reflections("planar")
  // @ts-expect-error A box is not a sheet.
  h.box.reflections("planar")
  // @ts-expect-error An ordinary mesh has no known rest plane.
  h.mesh(Space.box({})).reflections("planar")
  // @ts-expect-error A wall gives the sheet a second face.
  floor.wall({ thickness: 1 })
  floor.material(water.with({ rise: 0.1 }))
  base.material(water.with({ rise: 0.1 })).reflections("planar")
}
