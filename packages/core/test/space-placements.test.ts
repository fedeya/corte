import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import * as Inspect from "../src/render/inspect.ts"
import * as Metrics from "../src/text/metrics.ts"
import { services } from "../../../tests/support.ts"

const lens = Space.sphere()
const camera: Space.Camera = { position: [0, 0, 10], projection: { kind: "perspective", fov: 45 } }
const viewport = { width: 160, height: 90 }
const Head = Space.view({
  name: "Head",
  reads: { time: Video.Time },
  slots: ["body"],
  view: (h) =>
    h.group.position([h.reads.time.age, 0, 0]).children(
      h.slots.body,
      h.spotLight
        .position([0, 1, 0])
        .target({ local: [0, 2, 0] })
        .style({ range: 6, angle: 30, color: "white", intensity: 4 }),
      h.spotLight
        .position([0, 1, 0])
        .target({ world: [0, 0, 0] })
        .style({ range: 6, angle: 30, color: "white" }),
    ),
})
const copies: ReadonlyArray<Space.Instance> = [
  { position: [1, 0, 0], scale: 2, tint: "red", opacity: 0.5 },
  { position: [0, 2, 0] },
  { opacity: 0 },
  { tint: "transparent" },
]
const Lamps = Space.view({
  name: "Lamps",
  view: (h) =>
    h.world.camera(camera).children(
      h.instances
        .children(
          h.instances
            .placements([{ position: [0, 1, 0], opacity: 0.5 }, { position: [0, 3, 0] }])
            .children(Head(h, { slots: { body: h.mesh(lens) } })),
        )
        .placements([])
        .position([2, 0, 0])
        .placements(copies),
      h.instances.placements([]).children(h.pointLight.position([0, 1, 0]).style({ color: "red", range: 5 })),
    ),
})
const Shot = Video.view({
  name: "RigShot",
  props: Schema.Struct({ age: Schema.Finite, samples: Schema.Finite }),
  view: (h) =>
    Video.at(h, { now: Video.makeNow({ age: h.props.age, fps: 10, length: "4 seconds" }) }, () => {
      const screen = h.space(Lamps(h, {}))
      return h.props.samples === 1 ? screen : screen.shutter({ samples: h.props.samples, open: 1 })
    }),
})
it.effect("repeats one template including its slot and local lamps, and counts nested placements before fading", () =>
  Effect.gen(function* () {
    const { scene } = yield* VideoUI.prerender(Shot, { age: 1, samples: 1 }, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things).toMatchObject([
      { things: [{ things: [{ things: [{ mesh: expect.stringMatching(/^mesh\//) }] }] }] },
      { things: [], placements: [] },
    ])
    expect(world.lights).toHaveLength(8)
    expect(world.lights?.[0]).toMatchObject({ position: [5, 4, 0], target: [5, 6, 0], intensity: 1 })
    expect(world.lights?.[0]?.color.toLowerCase()).toBe("#ff0000")
    expect(world.lights?.[1]).toMatchObject({ position: [5, 8, 0], target: [5, 10, 0], intensity: 2 })
    expect(world.lights?.[2]).toMatchObject({ position: [3, 4, 0], target: [3, 5, 0] })
    expect(world.lights?.[4]).toMatchObject({ position: [5, 4, 0], target: [0, 0, 0] })
    expect(Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")?.spatialBatches).toEqual([
      { at: "things[0]", copies: 4 },
      { at: "things[0].things[0]", copies: 8 },
      { at: "things[1]", copies: 0 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("samples a repeated component at each shutter time and seeks without retaining previous placements", () =>
  Effect.gen(function* () {
    const live = yield* VideoUI.mount(Shot, { age: 0, samples: 2 }, viewport)
    for (const age of [1, 0, 1]) {
      const props = { age, samples: 2 }
      const { scene } = yield* live.capture({ props })
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      expect(screen).toEqual((yield* VideoUI.prerender(Shot, props, viewport)).scene.root.children[0])
      const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)(screen.params)
      expect(exposures).toHaveLength(2)
      expect(exposures[0].lights?.[0]?.position[0]).toBeLessThan(exposures[1]?.lights?.[0]?.position[0] ?? 0)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("rejects invalid rows at the spatial element, including excess fields from untyped callers", () =>
  Effect.gen(function* () {
    const wrong = { tint: "red", x: 1 }
    for (const row of [{ opacity: -1 }, { scale: Number.NaN }, { tint: "bad-color" }, wrong]) {
      const rows: ReadonlyArray<Space.Instance> = [{}, row]
      const Bad = Video.view({
        name: "BadRows",
        view: (h) =>
          h.space(
            Space.tags.world
              .camera(camera)
              .children(Space.tags.instances.placements(rows).children(Space.tags.mesh(lens))),
          ),
      })
      const error = yield* Effect.flip(VideoUI.prerender(Bad, {}, viewport))
      expect(String(error)).toContain("instances")
      expect(String(error)).toContain("[1]")
    }
  }).pipe(Effect.provide(services)),
)

it.effect("rejects oversized nested light batches before expanding them", () =>
  Effect.gen(function* () {
    const rows = Array.from({ length: 2048 }, () => ({}))
    const lamps = Space.tags.instances
      .placements(rows)
      .children(Space.tags.pointLight.position([0, 0, 0]).style({ range: 5, color: "white" }))
    const Bad = Video.view({
      name: "TooManyLights",
      view: (h) =>
        h.space(Space.tags.world.camera(camera).children(Space.tags.instances.placements(rows).children(lamps))),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Bad, {}, viewport))
    expect(String(error)).toContain("lamp placements")
  }).pipe(Effect.provide(services)),
)

it.effect("keeps one mesh template when a mounted batch grows to ten thousand copies and shrinks to zero", () =>
  Effect.gen(function* () {
    const Field = Video.view({
      name: "FieldOfLenses",
      props: Schema.Struct({ count: Schema.Finite }),
      view: (h) => {
        const rows = Array.from({ length: h.props.count }, (_, i): Space.Instance => ({ position: [i, 0, 0] }))
        return h.space(
          Space.tags.world
            .camera(camera)
            .children(Space.tags.instances.placements(rows).children(Space.tags.mesh(lens))),
        )
      },
    })
    const live = yield* VideoUI.mount(Field, { count: 0 }, viewport)
    for (const count of [10_000, 0, 1]) {
      const { scene } = yield* live.capture({ props: { count } })
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
      const [batch] = world.things
      if (batch === undefined || !("things" in batch)) return yield* Effect.die("Expected a repeated group")
      expect(world.things).toHaveLength(1)
      expect(batch.placements).toHaveLength(count)
      expect(batch.things).toEqual([{ mesh: expect.stringMatching(/^mesh\//), color: "#FFFFFF" }])
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("selects the named subtree including nested lights and updates repeated variants on a seek", () =>
  Effect.gen(function* () {
    const Lamp = Space.view({
      name: "VariantLight",
      props: Schema.Struct({ y: Schema.Finite }),
      reads: { time: Video.Time },
      view: (h) =>
        h.instances
          .placements([{ position: [0, 0, 1] }, { position: [0, 0, -1] }])
          .children(
            h.pointLight.position([h.reads.time.age, h.props.y, 0]).style({ range: 2, color: "white" }),
            h.mesh(lens).scale(h.props.y),
          ),
    })
    const LightShow = Video.view({
      name: "LightShow",
      props: Schema.Struct({ age: Schema.Finite }),
      view: (h) =>
        Video.at(h, { now: Video.makeNow({ age: h.props.age, fps: 10, length: "4 seconds" }) }, () => {
          const lights = Space.tags.instances
            .variants({ low: Lamp(h, { props: { y: 1 } }), high: Lamp(h, { props: { y: 2 } }) })
            .placements([
              { variant: "low", position: [2, 0, 0] },
              { variant: "high", position: [10, 0, 0] },
              { variant: "low", position: [4, 0, 0] },
            ])
          return h.space(Space.tags.world.camera(camera).children(lights)).shutter({ samples: 2, open: 1 })
        }),
    })
    const live = yield* VideoUI.mount(LightShow, { age: 0 }, viewport)
    for (const age of [1, 0, 1]) {
      const { scene } = yield* live.capture({ props: { age } })
      const pixels = scene.root.children[0]
      if (pixels?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)(pixels.params)
      for (const world of exposures) {
        expect(world.lights).toHaveLength(6)
        expect(world.lights?.filter((l) => l.position[1] === 2)).toHaveLength(2)
        expect(world.lights?.every((l) => (l.position[1] === 2 ? l.position[0] > 9 : l.position[0] < 6))).toBe(true)
      }
      expect(exposures[0].lights?.[0]?.position[0]).toBeLessThan(exposures[1]?.lights?.[0]?.position[0] ?? 0)
      const batches = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")?.spatialBatches
      expect(batches?.map((b) => b.copies)).toEqual([3, 4, 2])
      expect(batches?.[0]?.variants).toEqual([
        { name: "low", copies: 2 },
        { name: "high", copies: 1 },
      ])
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("reports an unknown spatial variant with the row index and available names", () =>
  Effect.gen(function* () {
    const Bad = Video.view({
      name: "BadVariant",
      view: (h) =>
        h.space(
          Space.tags.world.camera(camera).children(
            Space.tags.instances
              .variants({ lamp: Space.tags.mesh(lens) })
              // @ts-expect-error The spelling is checked again for untyped films.
              .placements([{ variant: "lamp" }, { variant: "lama" }]),
          ),
        ),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Bad, {}, viewport))
    expect(String(error)).toContain("Placement 1 needs a variant from lamp, got lama")
  }).pipe(Effect.provide(services)),
)

const Outlet = Space.view({
  name: "LensOutlet",
  slots: ["body"],
  view: (h) => h.instances.variants({ lamp: h.slots.body }).placements([{ variant: "lamp" }]),
})
const Row = Video.view({
  name: "RowOutlet",
  slots: ["body"],
  view: (h) => h.instances.variants({ cell: h.slots.body }).placements([{ x: 15, y: 15, variant: "cell" }]),
})
const Cell = Video.view({ name: "Cell", view: (h) => h.rect.geometry({ width: 4, height: 4 }) })
const Picture = Video.view({
  name: "SlotInstances",
  view: (h) =>
    h.group(
      Row(h, { slots: { body: Cell(h, {}) } }),
      h.space(Space.tags.world.camera(camera).children(Outlet(h, { slots: { body: Space.tags.mesh(lens) } }))),
    ),
})

it.effect("forwards the caller's slot across a named template in each vocabulary", () =>
  Effect.gen(function* () {
    const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
    expect(scene.root.children).toMatchObject([
      { _tag: "Instances", inputs: [{ name: "cell", children: [{ _tag: "Rect" }] }] },
      {
        _tag: "Pixels",
        params: { things: [{ variants: [{ name: "lamp", things: [{ mesh: expect.stringMatching(/^mesh\//) }] }] }] },
      },
    ])
  }).pipe(Effect.provide(services)),
)
