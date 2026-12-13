import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"

const lens = Space.sphere()
const board = Space.plane()
const sign = Space.input("sign")
const camera: Space.Camera = { position: [0, 2, 8], projection: { kind: "perspective", fov: 40 } }
const Lens = (h: Space.H) => h.mesh(lens).material({ color: "#FFBB00" }).material({ emission: 3 })
const Swivel = Space.view({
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
const Lighthouse = Space.view({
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
const Harbor = Space.view({
  name: "Harbor",
  view: (h) =>
    h.world
      .camera(camera)
      .environment({ background: "#08172B" })
      .children(
        Lighthouse(h, { key: "west", props: { x: -3 } }),
        Lighthouse(h, { key: "east", props: { x: 3 } }),
        h.mesh(board).material({ texture: sign, unlit: true }),
      ),
})
const Shot = Video.view({
  name: "Shot",
  props: Schema.Struct({ samples: Schema.Finite }),
  view: (h) => {
    const screen = h.space(Harbor(h, {}), { sign: Video.texture({ width: 64, height: 32 }, h.label.children("PORT")) })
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
it.effect("keeps sibling transforms and materials separate when they start from the same mesh", () =>
  Effect.gen(function* () {
    const Lenses = Space.view({
      name: "Lenses",
      view: (h) =>
        h.world
          .camera(camera)
          .children(
            h.mesh(lens).position([1, 0, 0]).material({ color: "#FF0000" }),
            h.mesh(lens).scale(2),
            h.mesh(lens),
            h.mesh(lens),
          ),
    })
    const Picture = Video.view({ name: "Picture", view: (h) => h.space(Lenses(h, {})) })
    const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things).toEqual([
      { mesh: expect.stringMatching(/^mesh\//), position: [1, 0, 0], color: "#FF0000", material: {} },
      { mesh: expect.stringMatching(/^mesh\//), scale: 2, color: "#FFFFFF" },
      { mesh: expect.stringMatching(/^mesh\//), color: "#FFFFFF" },
      { mesh: expect.stringMatching(/^mesh\//), color: "#FFFFFF" },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the same clock across keyed spatial components and outlets on a seek", () =>
  Effect.gen(function* () {
    const screen = yield* draw(1)
    expect(screen.source).toBe("corte/Space")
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
      things: [
        {
          things: [
            { things: [{ mesh: expect.stringMatching(/^mesh\//), color: "#FFBB00", material: { emission: 3 } }] },
          ],
        },
      ],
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
    const Empty = Space.view({ name: "EmptyHarbor", view: (h) => h.world.camera(camera).children(Swivel(h, {})) })
    const Frame = Video.view({ name: "EmptyHarborFrame", view: (h) => h.space(Empty(h, {})) })
    const { scene } = yield* VideoUI.prerender(Frame, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 0, fps: 10, length: "1 second" })]],
    })
    expect(scene.root.children[0]).toMatchObject({ params: { things: [{ things: [] }] } })
  }).pipe(Effect.provide(services)),
)

it.effect("keeps inline worlds, keyed textures and layout independent across calls", () =>
  Effect.gen(function* () {
    const Pair = Video.view({
      name: "Pair",
      view: (h) => {
        const panel = (key: string, x: number) =>
          h
            .space(
              Space.tags.world
                .camera(camera)
                .children(Space.tags.group(Space.tags.mesh(board).position([x, 0, 0]).material({ texture: sign }))),
              { sign: Video.texture({ width: 32, height: 16 }, h.label.children(key)) },
            )
            .key(key)
            .geometry({ width: 80, height: 60 })
            .style({ resolution: 0.5 })
        return h.group(panel("west", -1), panel("east", 1))
      },
    })
    const { scene } = yield* VideoUI.prerender(Pair, {}, viewport)
    const pair = scene.root
    expect(pair.children).toHaveLength(2)
    for (const [i, key] of ["west", "east"].entries()) {
      const screen = pair.children[i]
      expect(screen).toMatchObject({
        _tag: "Pixels",
        key,
        source: "corte/Space",
        width: 80,
        height: 60,
        resolution: 0.5,
        params: {
          things: [
            { things: [{ mesh: expect.stringMatching(/^mesh\//), texture: "sign", position: [2 * i - 1, 0, 0] }] },
          ],
        },
        inputs: [{ name: "sign", width: 32, height: 16 }],
      })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a moving world's shutter when a layout helper wraps the drawing", () =>
  Effect.gen(function* () {
    const Wrapped = Video.view({
      name: "WrappedHarbor",
      view: (h) =>
        h
          .space(Harbor(h, {}), { sign: h.rect })
          .geometry({ width: 100, height: 80 })
          .forward((node) => h.group(node))
          .shutter({ samples: 2, open: 1 }),
    })
    const { scene } = yield* VideoUI.prerender(Wrapped, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 1, fps: 10, length: "4 seconds" })]],
    })
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected the wrapped world")
    expect(screen.params).toEqual((yield* draw(1, 2)).params)
  }).pipe(Effect.provide(services)),
)

it.effect("uses a spatial world as a texture for repeated video drawings", () =>
  Effect.gen(function* () {
    const Copies = Video.view({
      name: "HarborCopies",
      view: (h) =>
        h.instances
          .placements([
            { x: 20, y: 20 },
            { x: 60, y: 20 },
          ])
          .children(h.space(Harbor(h, {}), { sign: h.rect }).geometry({ width: 40, height: 40 })),
    })
    const { scene } = yield* VideoUI.prerender(Copies, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 1, fps: 10, length: "4 seconds" })]],
    })
    expect(scene.root.children[0]).toMatchObject({
      _tag: "Instances",
      placements: [
        { x: 20, y: 20 },
        { x: 60, y: 20 },
      ],
      inputs: [
        { children: [{ _tag: "Pixels", source: "corte/Space", width: 40, height: 40, inputs: [{ name: "sign" }] }] },
      ],
    })
  }).pipe(Effect.provide(services)),
)

it.effect("checks computed drawing names and roles at capture and forgets replaced textures", () =>
  Effect.gen(function* () {
    const show = (name: string) =>
      Video.view({
        name: "Screen",
        view: (h) => {
          const panel = Space.tags.plane.material({ texture: Space.input(name, { dynamic: true }) })
          const bump = Space.tags.box.material({ normalMap: Space.input("relief") })
          return h.space(Space.tags.world.camera(camera).children(panel, bump), { relief: h.rect, screen: h.rect })
        },
      })
    yield* VideoUI.prerender(show("screen"), {}, viewport)
    const missing = yield* Effect.flip(VideoUI.prerender(show("other"), {}, viewport))
    expect(missing.message).toContain('Supply drawing "other"')
    const conflict = yield* Effect.flip(VideoUI.prerender(show("relief"), {}, viewport))
    expect(conflict.message).toContain("both colors and normals")
    const poster = Space.tags.plane.material({ texture: sign }).material({ texture: Space.image("poster.png") })
    const Still = Video.view({ name: "Poster", view: (h) => h.space(Space.tags.world.camera(camera).children(poster)) })
    const { scene } = yield* VideoUI.prerender(Still, {}, viewport)
    const captured = JSON.stringify(scene)
    expect(captured).not.toContain("poster.png")
    expect(captured).not.toContain('"sign"')
    expect(captured).toContain("texture/")
  }).pipe(Effect.provide(services)),
)

it.effect("composes animation and node setters with reusable poses without changing siblings", () =>
  Effect.gen(function* () {
    const model = Space.file("hinged.glb")
    const Hinges = Space.view({
      name: "Hinges",
      view: (h) => {
        const rest: Space.Pose = {
          animation: { clip: "Open", time: 0, loop: false },
          nodes: { Hinge: { position: [1, 0, 0] } },
        }
        const closed = h.mesh(model).pose(rest)
        const animation = { clip: "Close", time: 1 }
        const nodes = { Hinge: { rotation: [0, 0, 90] }, Base: { visible: false } } as const
        const opened = closed.nodes(nodes).animation(animation)
        return h.world.camera(camera).children(
          opened,
          closed.pose({ animation, nodes }),
          h
            .mesh(model)
            .animation({ clip: "Open", time: 0, loop: false })
            .nodes({ Hinge: { position: [1, 0, 0] }, Base: { visible: true } })
            .pose({ animation })
            .pose({ nodes }),
          closed,
          opened.nodes({ Hinge: { rotation: undefined }, Base: undefined }),
          closed.animation(undefined).nodes({ Hinge: { position: undefined } }),
          h.mesh(model),
          closed.nodes({ Hinge: { animation: [animation] } }).nodes({ Hinge: { animation: undefined } }),
          opened.animation([animation, animation]).animation(animation),
        )
      },
    })
    const Picture = Video.view({ name: "Picture", view: (h) => h.space(Hinges(h, {})) })
    const { scene } = yield* VideoUI.prerender(Picture, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    const [direct, combined, mixed, original, released, reset, plain, inherited, replaced] = world.things
    expect(inherited).toEqual(original)
    expect(replaced).toEqual(direct)
    expect(released && "nodes" in released && released.nodes).toEqual({ Hinge: { position: [1, 0, 0] } })
    expect(released && "animation" in released && released.animation).toEqual({ clip: "Close", time: 1 })
    expect(reset).toEqual(plain)
    expect(direct).toEqual(combined)
    expect(direct).toEqual(mixed)
    expect(direct && "animation" in direct && direct.animation).toEqual({ clip: "Close", time: 1 })
    expect(direct && "nodes" in direct && direct.nodes).toEqual({
      Hinge: { position: [1, 0, 0], rotation: [0, 0, 90] },
      Base: { visible: false },
    })
    expect(original && "animation" in original && original.animation).toEqual({ clip: "Open", time: 0, loop: false })
    expect(original && "nodes" in original && original.nodes).toEqual({ Hinge: { position: [1, 0, 0] } })
  }).pipe(Effect.provide(services)),
)
