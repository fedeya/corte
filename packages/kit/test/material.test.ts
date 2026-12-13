import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Material } from "corte-video/kit"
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
    ] satisfies Array<[Material.Reflector, Array<number>]>) {
      const film = yield* prepare(floor.material(Material.reflector(options)))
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
      const film = yield* prepare(floor.material(Material.reflector(options)))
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
        tile.position([-1, 0, 0]).material(Material.reflector()),
        tile.position([1, 0, 0]).material(Material.reflector({ exclude: [label] })),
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
      const error = yield* Effect.flip(VideoUI.prerender(shot(floor.material(Material.reflector(options))), {}, frame))
      expect(error.message).toContain("Reflector")
      expect(error.message).toMatch(/strength|roughness|blur/)
    }
  }).pipe(Effect.provide(services)),
)

const h = Space.tags
const flatCamera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const receiver = h.plane.geometry({ width: 6, height: 4 }).material({ unlit: true, color: "blue" })
const caster = h.plane.position([0, 0.5, 1.25]).material({ color: "red", unlit: true })
const renderShadow = Effect.fnUntraced(function* (world: Space.Picture) {
  const picture = Video.view({ name: "OverFootage", view: (v) => v.space(world) })
  const film = yield* Film.prepare(
    Film.make({
      video: { ...frame, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(picture, { length: "1 second" }),
    }),
  )
  const { look } = yield* skiaOver(film.assets)
  const { pixels } = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
  return (x: number, y: number) => {
    const start = (x + y * frame.width) * 4
    return [...pixels.subarray(start, start + 4)]
  }
})

it.effect.skipIf(!spaceReady)("leaves the background clear outside the shadow and weights it by fill and opacity", () =>
  Effect.gen(function* () {
    for (const [ambient, opacity, alpha] of [
      [0, 1, 255],
      [0, 0.5, 128],
      [1, 1, 0],
      [0, 0, 0],
      // Half ambient, half sun at 45 degrees.
      [0.5, 1, 255 / (1 + Math.SQRT2)],
    ] satisfies Array<[number, number, number]>) {
      const at = yield* renderShadow(
        h.world
          .camera(flatCamera)
          .environment({ light: { direction: [0, 1, 1], ambient, shadow: { softness: 0.01 } } })
          .children(caster, receiver.material(Material.shadowCatcher({ opacity, color: "green" }))),
      )
      expect(at(72, 36)).toEqual([255, 0, 0, 255])
      expect(at(22, 66)).toEqual([0, 0, 0, 0])
      const shade = at(72, 66)
      expect(shade[3]).toBeGreaterThanOrEqual(alpha - 1)
      expect(shade[3]).toBeLessThanOrEqual(alpha + 1)
      if (alpha === 255) expect(shade).toEqual([0, 128, 0, 255])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("catches a spotlight and stays clear when it casts no shadow", () =>
  Effect.gen(function* () {
    for (const enabled of [true, false]) {
      const at = yield* renderShadow(
        h.world
          .camera(flatCamera)
          .environment({ light: false })
          .children(
            caster,
            receiver.material(Material.shadowCatcher()),
            h.spotLight
              .position([0, 3, 3.75])
              .target({ world: [0, -0.75, 0] })
              .style({ color: "white", range: 10, angle: 65, shadow: enabled }),
          ),
      )
      expect(at(72, 66)).toEqual([0, 0, 0, enabled ? 255 : 0])
      expect(at(112, 66)).toEqual([0, 0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("reports invalid shadow colors and opacity at the owning view", () =>
  Effect.gen(function* () {
    for (const options of [{ opacity: -1 }, { opacity: 1.01 }, { opacity: 0, color: "transparent" }]) {
      const error = yield* Effect.flip(
        VideoUI.prerender(shot(floor.material(Material.shadowCatcher(options))), {}, frame),
      )
      expect(error.message).toContain("ShadowCatcher")
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("a catcher only casts when requested, and its coverage follows instance opacity", () =>
  Effect.gen(function* () {
    const invisible = caster.material(Material.shadowCatcher())
    const backdrop = h.instances
      .placements([{ opacity: 0.5 }])
      .children(receiver.material({ opacity: 0.5, coat: { strength: 1 } }).material(Material.shadowCatcher()))
    for (const casts of [true, false]) {
      const at = yield* renderShadow(
        h.world
          .camera(flatCamera)
          .environment({ light: { direction: [0, 1, 1], ambient: 0, shadow: {} } })
          .children(casts ? invisible.shadow(true) : invisible, backdrop),
      )
      expect(at(72, 66)).toEqual([0, 0, 0, casts ? 64 : 0])
      expect(at(72, 36)).toEqual([0, 0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)
