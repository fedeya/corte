import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"

const Port = Space.make("Port", { meshes: { lens: Space.sphere(), board: Space.plane() }, inputs: { sign: "texture" } })
const camera: Space.Camera = { position: [0, 2, 8], projection: { kind: "perspective", fov: 40 } }
const Lens = (h: Space.H<typeof Port>) => h.mesh.source("lens").material({ color: "#FFBB00" }).material({ emission: 3 })
const Swivel = Port.view({
  name: "Swivel",
  slots: ["body"],
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .position([0, 2, 0])
      .rotation([0, h.reads.time.age * 90, 0])
      .scale([2, 1, 1])
      .children(h.slots.body),
})
const Lighthouse = Port.view({
  name: "Lighthouse",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) =>
    h.group.position([h.props.x, 0, 0]).children(
      Swivel(h, {
        slots: {
          body: h.group(
            Lens(h),
            h.pointLight.position([1, 0, 0]).style({ range: 5, color: "#FFFFFF" }),
            h.spotLight
              .position([1, 0, 0])
              .target({ local: [2, 0, 0] })
              .style({ range: 6, color: "#FFFFFF", angle: 32 }),
            h.spotLight
              .position([1, 0, 0])
              .target({ world: [0, 0, 0] })
              .style({ range: 7, color: "#FFFFFF", angle: 30 }),
          ),
        },
      }),
    ),
})
const Harbor = Port.view({
  name: "Harbor",
  view: (h) =>
    h.world
      .camera(camera)
      .environment({ background: "#08172B" })
      .children(
        Lighthouse(h, { key: "west", props: { x: -3 } }),
        Lighthouse(h, { key: "east", props: { x: 3 } }),
        h.mesh.source("board").material({ texture: "sign", unlit: true }),
      ),
})
const Shot = Video.view({
  name: "Shot",
  props: Schema.Struct({ samples: Schema.Finite }),
  view: (h) => {
    const screen = h.space.source(Harbor(h, {}), {
      sign: Video.texture({ width: 64, height: 32 }, h.label.children("PORT")),
    })
    return h.props.samples === 1 ? screen : screen.shutter({ samples: h.props.samples, open: 1 })
  },
})
const viewport = { width: 160, height: 90 }
const draw = Effect.fnUntraced(function* (age: number, samples = 1) {
  const { scene } = yield* VideoUI.prerender(Shot, { samples }, viewport, {
    shared: [[Video.Time, Video.makeNow({ age, fps: 10, length: "4 seconds" })]],
  })
  const screen = scene.root.children[0]
  if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
  return screen
})
it.effect("keeps the same clock across keyed spatial components and outlets on a seek", () =>
  Effect.gen(function* () {
    const screen = yield* draw(1)
    expect(screen.source).toBe("Port")
    expect(screen.inputs?.[0]).toMatchObject({ name: "sign", width: 64, height: 32 })
    const a = screen.params
    const b = (yield* draw(0)).params
    const again = (yield* draw(1)).params
    expect(a).toEqual(again)
    const world = yield* Schema.decodeUnknownEffect(Space.World)(a)
    expect(world.lights).toHaveLength(6)
    expect(world.lights?.[0]?.position).toEqual([-3, 2, -2])
    expect(world.lights?.[1]).toMatchObject({ target: [expect.closeTo(-3), 2, -4], range: 6 })
    expect(world.lights?.[2]).toMatchObject({ target: [0, 0, 0] })
    expect(world.lights?.[3]?.position).toEqual([3, 2, -2])
    expect(b).toMatchObject({
      lights: [
        { position: [-1, 2, 0] },
        { target: [1, 2, 0] },
        { target: [0, 0, 0] },
        { position: [5, 2, 0] },
        { target: [7, 2, 0] },
        { target: [0, 0, 0] },
      ],
    })
    expect(world.things[0]).toMatchObject({
      things: [{ things: [{ things: [{ mesh: "lens", color: "#FFBB00", material: { emission: 3 } }] }] }],
    })
  }).pipe(Effect.provide(services)),
)
it.effect("samples moving worlds inside a cut before turning them into pixels", () =>
  Effect.gen(function* () {
    const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)((yield* draw(0, 2)).params)
    expect(exposures).toHaveLength(2)
    for (const [i, w] of exposures.entries()) {
      expect(w.lights?.[0]?.position[2]).toBeCloseTo(-2 * Math.sin(((i + 0.5) * 0.025 * Math.PI) / 2), 7)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("matches a mounted world and its shutter to fresh renders after seeking", () =>
  Effect.gen(function* () {
    const Preview = Video.view({
      name: "HarborPreview",
      props: Schema.Struct({ age: Schema.Finite }),
      view: (h) =>
        Video.at(h, { now: Video.makeNow({ age: h.props.age, fps: 10, length: "4 seconds" }) }, () =>
          Shot(h, { props: { samples: 2 } }),
        ),
    })
    const live = yield* VideoUI.mount(Preview, { age: 0 }, viewport)
    for (const age of [1, 0, 1]) {
      const { scene } = yield* live.capture({ props: { age } })
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a mounted world")
      expect(screen.params).toEqual((yield* draw(age, 2)).params)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("leaves an empty outlet when a caller omits a spatial slot", () =>
  Effect.gen(function* () {
    const Empty = Port.view({ name: "EmptyHarbor", view: (h) => h.world.camera(camera).children(Swivel(h, {})) })
    const Frame = Video.view({ name: "EmptyHarborFrame", view: (h) => h.space.source(Empty(h, {}), { sign: h.rect }) })
    const { scene } = yield* VideoUI.prerender(Frame, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 0, fps: 10, length: "1 second" })]],
    })
    expect(scene.root.children[0]).toMatchObject({ params: { things: [{ things: [] }] } })
  }).pipe(Effect.provide(services)),
)
