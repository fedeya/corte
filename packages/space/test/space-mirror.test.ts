import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 4, 4], projection: { kind: "orthographic", height: 4 } }
const frame = { width: 144, height: 96 }
const floor = Space.tags.plane
  .geometry({ width: 10, height: 10 })
  .rotation([-90, 0, 0])
  .material({ unlit: true, color: "blue" })
const label = Space.layer("Label")
const object = Space.tags.box
  .position([0, 1, 0])
  .geometry({ width: 0.5, height: 0.5, depth: 0.5 })
  .material({ unlit: true, color: "red", layer: label })

const shot = (panel: Space.Content) =>
  Video.view({ name: "Display", view: (h) => h.space(Space.tags.world.camera(camera).children(object, panel)) })
const prepare = (panel: Space.Content) =>
  Film.prepare(
    Film.make({
      video: { ...frame, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(shot(panel), { length: "1 second" }),
    }),
  )

it.effect.skipIf(!spaceReady)("reflects in linear light, preserves the base on misses and honors exclusions", () =>
  Effect.gen(function* () {
    for (const [options, center] of [
      [{}, [255, 0, 0]],
      [{ strength: 0.5 }, [188, 0, 188]],
      [{ strength: 0 }, [0, 0, 255]],
      [{ exclude: [label] }, [0, 0, 255]],
    ] satisfies Array<[Omit<Extract<Space.Reflections, { kind: "mirror" }>, "kind">, Array<number>]>) {
      const film = yield* prepare(floor.reflections({ kind: "mirror", ...options }))
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const passes = layout.flatMap((n) => n.passes ?? [])
      if (options.strength === 0) expect(passes).toEqual([])
      else expect(passes).toMatchObject([{ outputs: ["color"], excluded: options.exclude ? ["Label"] : [] }])
      const image = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(image.at(72, 65)).toEqual(center)
      expect(image.at(10, 65)).toEqual([0, 0, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("spreads reflected light in pixels and requests distance only for roughness", () =>
  Effect.gen(function* () {
    for (const options of [{ blur: 6 }, { roughness: 1, blur: 5 }]) {
      const film = yield* prepare(floor.reflections({ kind: "mirror", ...options }))
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.outputs)).toEqual([
        options.roughness ? ["color", "depth"] : ["color"],
      ])
      const image = yield* (yield* skiaOver(film.assets)).look(scene)
      const edge = image.at(79, 65)
      expect(edge[0]).toBeGreaterThan(0)
      expect(edge[2]).toBeGreaterThan(0)
      expect(image.at(90, 65)).toEqual([0, 0, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("separates different exclusions for two coplanar mirrors", () =>
  Effect.gen(function* () {
    const tile = floor.geometry({ width: 2, height: 10 })
    const film = yield* prepare(
      Space.tags.group(
        tile.position([-1, 0, 0]).reflections("mirror"),
        tile.position([1, 0, 0]).reflections({ kind: "mirror", exclude: [label] }),
      ),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.excluded)).toEqual([[], ["Label"]])
    const image = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(image.at(69, 65)).toEqual([255, 0, 0])
    expect(image.at(75, 65)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("reports invalid reflector settings on the owning component", () =>
  Effect.gen(function* () {
    for (const options of [{ strength: 2 }, { roughness: -1 }, { blur: -1 }, { strength: 0, blur: Number.NaN }]) {
      const error = yield* Effect.flip(
        VideoUI.prerender(shot(floor.reflections({ kind: "mirror", ...options })), {}, frame),
      )
      expect(error.message).toContain("reflections")
      expect(error.message).toMatch(/strength|roughness|blur/)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("selects named mirror surfaces and lets a named finish override the mesh", () =>
  Effect.gen(function* () {
    const tile = Space.plane({ width: 2, height: 10 })
    const sign = Space.combine([
      { mesh: tile, position: [-1, 0, 0], name: "Glass" },
      { mesh: tile, position: [1, 0, 0], name: "Border" },
    ])
    const panel = Space.tags.mesh(sign).rotation([-90, 0, 0]).material({ color: "blue", unlit: true })
    for (const mirror of [
      panel.materials({ Glass: { reflections: "mirror" } }),
      panel.reflections("mirror").materials({ Border: { reflections: "sky" } }),
    ]) {
      const film = yield* prepare(mirror)
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      expect(layout.flatMap((n) => n.reflections ?? []).filter((r) => r.reflects === "mirror")).toEqual([
        {
          at: "things[1].materials.Glass",
          reflects: "mirror",
          copies: 1,
          things: 1,
          strength: 1,
          blur: 0,
          roughness: 0,
          excluded: [],
        },
      ])
      const image = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(image.at(69, 65)).toEqual([255, 0, 0])
      expect(image.at(75, 65)).toEqual([0, 0, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares one view across visible coplanar copies", () =>
  Effect.gen(function* () {
    const tiles = Space.tags.instances
      .reflections("mirror")
      .placements([{ position: [-1, 0, 0] }, { position: [1, 0, 0] }, { position: [0, 1, 0], opacity: 0 }])
      .children(floor.geometry({ width: 2, height: 10 }))
    const film = yield* prepare(tiles)
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? [])).toHaveLength(1)
    expect(layout.flatMap((n) => n.reflections ?? [])).toMatchObject([{ reflects: "mirror", copies: 2 }])
    const image = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(image.at(69, 65)).toEqual([255, 0, 0])
    expect(image.at(75, 65)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

export const checkMirrorGeometry = (bend: Parameters<typeof floor.deform>[0]) => {
  // @ts-expect-error A sphere can reflect its surroundings, but has no reflection plane.
  Space.tags.sphere.reflections("mirror")
  // @ts-expect-error A box has no single reflection plane.
  const box: Space.Thing = { mesh: { kind: "box" }, reflections: "mirror" }
  // @ts-expect-error Bending a plane removes its reflection plane.
  floor.deform(bend).reflections("mirror")
  // @ts-expect-error A mirror must stay flat.
  floor.reflections("mirror").deform(bend)
  floor.reflections("mirror").reflections("sky").deform(bend)
  return box
}

it.effect("counts visible reflection receivers separately for each instance variant", () =>
  Effect.gen(function* () {
    const h = Space.tags
    const batch = h.instances
      .reflections("surroundings")
      .variants({ single: h.sphere, triple: h.group(h.box, h.sphere, h.cylinder), sky: h.sphere.reflections("sky") })
      .placements([
        { variant: "single" },
        { variant: "single", opacity: 0 },
        { variant: "triple" },
        { variant: "triple" },
        { variant: "sky" },
      ])
    const film = yield* prepare(batch)
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.reflections ?? []).filter((entry) => entry.reflects === "surroundings")).toEqual([
      { at: "things[1].variants[0]", reflects: "surroundings", copies: 1, things: 1 },
      { at: "things[1].variants[1]", reflects: "surroundings", copies: 2, things: 3 },
    ])
  }).pipe(Effect.provide(services)),
)
