import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Space, Video, VideoUI } from "corte-video"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"
import { services } from "../../../tests/support.ts"

const lens = Space.sphere()
const board = Space.plane()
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
// The harbor's sign is whatever its caller draws, at the size the board shows it.
const Harbor = Space.view({
  name: "Harbor",
  slots: ["sign"],
  view: (h) =>
    h.world
      .camera(camera)
      .environment({ background: "#08172B" })
      .children(
        Lighthouse(h, { key: "west", props: { x: -3 } }),
        Lighthouse(h, { key: "east", props: { x: 3 } }),
        h.mesh(board).material({ texture: Video.texture({ width: 64, height: 32 }, h.slots.sign), unlit: true }),
      ),
})
const Shot = Video.view({
  name: "Shot",
  props: Schema.Struct({ samples: Schema.Finite }),
  view: (h) => {
    const screen = h.space(Harbor(h, { slots: { sign: h.label.children("PORT") } }))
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
      { mesh: expect.stringMatching(/^mesh\//), scale: 2 },
      { mesh: expect.stringMatching(/^mesh\//) },
      { mesh: expect.stringMatching(/^mesh\//) },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the same clock across keyed spatial components and outlets on a seek", () =>
  Effect.gen(function* () {
    const screen = yield* draw(1)
    expect(screen.source).toBe("corte/Space")
    expect(screen.inputs).toMatchObject([{ name: "drawing/0", width: 64, height: 32 }])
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
    const screen = yield* draw(0, 2)
    const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)(screen.params)
    expect(exposures).toHaveLength(2)
    // The sign draws the same at both samples, so it's one texture for both.
    expect(screen.inputs).toHaveLength(1)
    expect(exposures.map((world) => world.things[2])).toMatchObject([
      { texture: "drawing/0" },
      { texture: "drawing/0" },
    ])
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
              Space.tags.world.camera(camera).children(
                Space.tags.group(
                  Space.tags
                    .mesh(board)
                    .position([x, 0, 0])
                    .material({ texture: Video.texture({ width: 32, height: 16 }, h.label.children(key)) }),
                ),
              ),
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
            { things: [{ mesh: expect.stringMatching(/^mesh\//), texture: "drawing/0", position: [2 * i - 1, 0, 0] }] },
          ],
        },
        inputs: [{ name: "drawing/0", width: 32, height: 16, children: [{ _tag: "Text", text: key }] }],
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
          .space(Harbor(h, { slots: { sign: h.label.children("PORT") } }))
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
          .children(h.space(Harbor(h, { slots: { sign: h.rect } })).geometry({ width: 40, height: 40 })),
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
        {
          children: [{ _tag: "Pixels", source: "corte/Space", width: 40, height: 40, inputs: [{ name: "drawing/0" }] }],
        },
      ],
    })
  }).pipe(Effect.provide(services)),
)

const inline = (name: string, parts: (h: Video.H) => ReadonlyArray<Space.Content<Video.Timed>>) =>
  Video.view({ name, view: (h) => h.space(Space.tags.world.camera(camera).children(...parts(h))) })
const captured = Effect.fnUntraced(function* (view: ReturnType<typeof inline>) {
  const { scene } = yield* VideoUI.prerender(view, {}, viewport, {
    shared: [[Video.Time, Video.makeNow({ age: 1, fps: 10, length: "4 seconds" })]],
  })
  const screen = scene.root.children[0]
  if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
  const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
  return { scene, inputs: screen.inputs ?? [], things: world.things }
})
const panel = Space.tags.plane

it.effect("shares the resource key of rebuilt meshes and distinguishes different surface names", () =>
  Effect.gen(function* () {
    const pane = (name: string) => Space.tags.mesh(Space.combine([{ name, mesh: Space.plane() }]))
    const { things } = yield* captured(inline("Panes", () => [pane("Glass"), pane("Frame"), pane("Glass")]))
    const keys = things.flatMap((thing) => ("mesh" in thing ? [thing.mesh] : []))
    expect(keys).toHaveLength(3)
    expect(keys[0]).toMatch(/^mesh\//)
    expect(keys[0]).toBe(keys[2])
    expect(keys[0]).not.toBe(keys[1])
  }).pipe(Effect.provide(services)),
)

it.effect("draws once a drawing that paints several surfaces, and apart what differs", () =>
  Effect.gen(function* () {
    const shared = yield* captured(
      inline("Shared", (h) => {
        const logo = Video.texture({ width: 32, height: 16 }, h.label.children("A"))
        return [
          panel.material({ texture: logo }),
          panel.material({ texture: logo }),
          // Made apart, and the same picture.
          panel.material({ texture: Video.texture({ width: 32, height: 16 }, h.label.children("A")) }),
          // Another picture, and the same one at another size.
          panel.material({ texture: Video.texture({ width: 32, height: 16 }, h.label.children("B")) }),
          panel.material({ texture: Video.texture({ width: 64, height: 16 }, h.label.children("A")) }),
        ]
      }),
    )
    expect(shared.inputs.map(({ name, width }) => [name, width])).toEqual([
      ["drawing/0", 32],
      ["drawing/1", 32],
      ["drawing/2", 64],
    ])
    expect(shared.things.map((thing) => "texture" in thing && thing.texture)).toEqual([
      "drawing/0",
      "drawing/0",
      "drawing/0",
      "drawing/1",
      "drawing/2",
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("gives colors, normals and square texels each a texture of their own", () =>
  Effect.gen(function* () {
    const { inputs, things } = yield* captured(
      inline("Roles", (h) => {
        const relief = Video.texture({ width: 8, height: 8 }, h.rect)
        return [
          panel.material({ texture: relief, normalMap: relief }),
          panel.material({ texture: { source: relief, sampling: "pixelated" } }),
          panel.material({ texture: { source: relief, sampling: "smooth" } }),
        ]
      }),
    )
    expect(inputs.map(({ name }) => name)).toEqual(["drawing/0", "drawing/1", "drawing/2/pixelated"])
    expect(things).toMatchObject([
      { texture: "drawing/0", normalMap: "drawing/1" },
      { texture: "drawing/2/pixelated" },
      { texture: "drawing/0" },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("paints a mesh's named surfaces and leaves out a picture given as undefined", () =>
  Effect.gen(function* () {
    const screen = Space.combine([{ name: "Glass", mesh: board }])
    const { inputs, things } = yield* captured(
      inline("Surfaces", (h) => {
        const program = Video.texture({ width: 16, height: 8 }, h.rect)
        return [
          Space.tags
            .mesh(screen)
            .material({ texture: undefined, color: "#00FF00" })
            .materials({ Glass: { texture: program, unlit: true } }),
        ]
      }),
    )
    expect(inputs).toMatchObject([{ name: "drawing/0", width: 16, height: 8 }])
    expect(things[0]).toMatchObject({ color: "#00FF00", materials: { Glass: { texture: "drawing/0", unlit: true } } })
    expect(things[0]).not.toHaveProperty("texture")
  }).pipe(Effect.provide(services)),
)

it.effect("releases a color at either scope without clearing the other material edits", () =>
  Effect.gen(function* () {
    const screen = Space.combine([{ name: "Glass", mesh: board }])
    const { things } = yield* captured(
      inline("Repaint", (h) => {
        const program = Video.texture({ width: 16, height: 8 }, h.rect)
        const sign = Space.tags
          .mesh(screen)
          .material({ color: "red", roughness: 0.3 })
          .materials({ Glass: { color: "white", texture: program } })
        const restored = sign.materials({ Glass: { color: undefined } })
        return [sign, restored, restored.material({ color: undefined })]
      }),
    )
    expect(things[0]).toMatchObject({ color: "#FF0000", materials: { Glass: { color: "#FFFFFF" } } })
    expect(things[1]).toMatchObject({ color: "#FF0000" })
    expect(things[1]).not.toHaveProperty("materials.Glass.color")
    expect(things[2]).not.toHaveProperty("color")
    expect(things[2]).toMatchObject({ material: { roughness: 0.3 }, materials: { Glass: { texture: "drawing/0" } } })
  }).pipe(Effect.provide(services)),
)

it.effect("draws what a surface shows at each sample of an exposure, and once when it holds still", () =>
  Effect.gen(function* () {
    const Tick = Video.view({
      name: "Tick",
      reads: { time: Video.Time },
      view: (h) => h.label.children(h.reads.time.age.toFixed(3)),
    })
    const Screen = Space.view({
      name: "Screen",
      slots: ["picture", "still"],
      reads: { time: Video.Time },
      view: (h) =>
        h.world
          .camera({ ...camera, position: [h.reads.time.age, 2, 8] })
          .children(
            h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, h.slots.picture) }),
            h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, h.slots.still) }),
          ),
    })
    const Exposed = Video.view({
      name: "Exposed",
      view: (h) =>
        h
          .space(Screen(h, { slots: { picture: Tick(h, {}), still: h.label.children("ON AIR") } }))
          .shutter({ samples: 2, open: 1 }),
    })
    const { scene } = yield* VideoUI.prerender(Exposed, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 1, fps: 10, length: "4 seconds" })]],
    })
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)(screen.params)
    // The clock is drawn at each sample's moment, a quarter of a frame either side of the frame's.
    expect(screen.inputs).toMatchObject([
      { name: "drawing/0", children: [{ text: "0.975" }] },
      { name: "drawing/1", children: [{ text: "ON AIR" }] },
      { name: "drawing/2", children: [{ text: "1.025" }] },
    ])
    expect(exposures.map((world) => world.things.map((thing) => "texture" in thing && thing.texture))).toEqual([
      ["drawing/0", "drawing/1"],
      ["drawing/2", "drawing/1"],
    ])
    // Inspection resolves only the first sample against this node's decoded inputs.
    const layout = Inspect.layout(scene, Metrics.empty(), new Map())
    expect(layout.flatMap((node) => node.drawings ?? [])).toMatchObject([
      { name: "drawing/0", width: 32, height: 16, on: ["things[0]"] },
      { name: "drawing/1", width: 32, height: 16, on: ["things[1]"] },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps only the picture a surface ends with, and an image file by its name", () =>
  Effect.gen(function* () {
    const Poster = Assets.image("Poster", "poster.png")
    const { scene, inputs, things } = yield* captured(
      inline("Poster", (h) => [
        panel.material({ texture: Video.texture({ width: 8, height: 8 }, h.rect) }).material({ texture: Poster }),
        panel.material({ texture: { source: Poster, sampling: "pixelated" } }),
      ]),
    )
    expect(inputs).toEqual([])
    expect(things).toMatchObject([{ texture: "texture/image:Poster" }, { texture: "texture/image:Poster/pixelated" }])
    expect(JSON.stringify(scene)).not.toContain("poster.png")
  }).pipe(Effect.provide(services)),
)

it.effect("holds what a tree's surfaces are painted with at its root, through groups, lists and slots", () =>
  Effect.gen(function* () {
    const Tick = Video.view({
      name: "Tick",
      reads: { time: Video.Time },
      props: Schema.Struct({ word: Schema.String }),
      view: (h) => h.label.children(h.props.word + h.reads.time.age),
    })
    const Shelf = Space.view({ name: "Shelf", slots: ["goods"], view: (h) => h.group(h.slots.goods) })
    // Every drawing holds the same component without a key, as two screens in one room do.
    const show = (h: Video.H, word: string) => Video.texture({ width: 32, height: 16 }, Tick(h, { props: { word } }))
    const { inputs, things } = yield* captured(
      inline("Places", (h) => [
        panel.material({ texture: show(h, "a") }),
        Space.tags.group(panel.material({ texture: show(h, "b") }), panel.material({ texture: show(h, "c") })),
        Space.tags.group(panel.material({ texture: show(h, "d") })),
        ...["e", "f"].map((word) =>
          Space.tags.group(panel.key("screen").material({ texture: show(h, word) })).key(word),
        ),
        Shelf(h, {
          slots: { goods: [panel.material({ texture: show(h, "g") }), panel.material({ texture: show(h, "h") })] },
        }),
      ]),
    )
    expect(inputs.map(({ children }) => children)).toMatchObject(
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((word) => [{ text: word + "1" }]),
    )
    expect(JSON.stringify(things).match(/drawing\/\d/g)).toEqual(inputs.map(({ name }) => name))
  }).pipe(Effect.provide(services)),
)

it.effect("asks two painted inline worlds in one view for a key each", () =>
  Effect.gen(function* () {
    const room = (h: Video.H, word: string) =>
      h.space(
        Space.tags.world
          .camera(camera)
          .children(panel.material({ texture: Video.texture({ width: 32, height: 16 }, h.label.children(word)) })),
      )
    const Twins = Video.view({ name: "Twins", view: (h) => h.group(room(h, "a"), room(h, "b")) })
    const failed = yield* VideoUI.prerender(Twins, {}, viewport).pipe(Effect.flip)
    expect(failed.message).toContain(
      "/Twins renders two children at PaintedSpace[]. A child without a key must be the only PaintedSpace where it is rendered: give each PaintedSpace its own `key`",
    )
    const Keyed = Video.view({ name: "Keyed", view: (h) => h.group(room(h, "a").key("a"), room(h, "b").key("b")) })
    const { scene } = yield* VideoUI.prerender(Keyed, {}, viewport)
    expect(scene.root.children).toMatchObject([
      { inputs: [{ children: [{ text: "a" }] }] },
      { inputs: [{ children: [{ text: "b" }] }] },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("paints several surfaces with one drawing of a slot, and asks for one when there are two", () =>
  Effect.gen(function* () {
    const Wall = Space.view({
      name: "Wall",
      slots: ["picture"],
      view: (h) => {
        const program = Video.texture({ width: 32, height: 16 }, h.slots.picture)
        return h.world
          .camera(camera)
          .children(
            h.plane.material({ texture: program }),
            h.group(h.plane.material({ texture: program, normalMap: program })),
          )
      },
    })
    const Shown = Video.view({ name: "Shown", view: (h) => h.space(Wall(h, { slots: { picture: h.rect } })) })
    const { scene } = yield* VideoUI.prerender(Shown, {}, viewport)
    expect(scene.root.children[0]).toMatchObject({
      inputs: [{ name: "drawing/0" }, { name: "drawing/1" }],
      params: { things: [{ texture: "drawing/0" }, { things: [{ texture: "drawing/0", normalMap: "drawing/1" }] }] },
    })

    const Twice = Space.view({
      name: "Twice",
      slots: ["picture"],
      view: (h) =>
        h.world
          .camera(camera)
          .children(
            h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, h.slots.picture) }),
            h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, h.slots.picture) }),
          ),
    })
    const Failing = Video.view({ name: "Failing", view: (h) => h.space(Twice(h, { slots: { picture: h.rect } })) })
    const failed = yield* VideoUI.prerender(Failing, {}, viewport).pipe(Effect.flip)
    expect(failed.message).toBe(
      'Twice (/Failing/Twice[]) failed in view: The slot "picture" is placed in two drawings. A slot is placed once: make one drawing of it with Video.texture and paint each surface with that drawing.',
    )
  }).pipe(Effect.provide(services)),
)

// A monitor owns its casing. Its caller gives it the screen, painted with whatever it shows.
const Monitor = Space.view({
  name: "Monitor",
  props: Schema.Struct({ x: Schema.Finite }),
  slots: ["screen"],
  view: (h) => h.group.position([h.props.x, 0, 0]).children(h.box, h.slots.screen),
})
const Tick = Video.view({
  name: "Tick",
  reads: { time: Video.Time },
  view: (h) => h.label.children(h.reads.time.age.toFixed(4)),
})
const at = (age: number) => ({ shared: [[Video.Time, Video.makeNow({ age, fps: 10, length: "4 seconds" })]] as const })

it.effect("draws once a drawing that paints the parts a view gives to other views", () =>
  Effect.gen(function* () {
    const Showroom = Space.view({
      name: "Showroom",
      slots: ["program"],
      view: (h) => {
        const program = Video.texture({ width: 32, height: 16 }, h.slots.program)
        const glass = h.plane.material({ texture: program, unlit: true })
        return h.world
          .camera(camera)
          .children(
            h.plane.material({ texture: program }),
            Monitor(h, { key: "left", props: { x: -2 }, slots: { screen: glass } }),
            Monitor(h, { key: "right", props: { x: 0 }, slots: { screen: glass.scale(2) } }),
            Monitor(h, {
              key: "pixels",
              props: { x: 2 },
              slots: { screen: h.plane.material({ texture: { source: program, sampling: "pixelated" } }) },
            }),
          )
      },
    })
    const Shop = Video.view({ name: "Shop", view: (h) => h.space(Showroom(h, { slots: { program: Tick(h, {}) } })) })
    const { scene } = yield* VideoUI.prerender(Shop, {}, viewport, at(1))
    // The slot is placed once, in the showroom's drawing: its own surface and every monitor show it.
    expect(scene.root.children[0]).toMatchObject({
      inputs: [
        { name: "drawing/0", children: [{ text: "1.0000" }] },
        { name: "drawing/1/pixelated", children: [{ text: "1.0000" }] },
      ],
      params: {
        things: [
          { texture: "drawing/0" },
          { things: [{}, { texture: "drawing/0" }] },
          { things: [{}, { texture: "drawing/0" }] },
          { things: [{}, { texture: "drawing/1/pixelated" }] },
        ],
      },
    })
  }).pipe(Effect.provide(services)),
)

it.effect("holds a drawing where it was written, through handed slots, repeated parts and a view's call", () =>
  Effect.gen(function* () {
    // A wall hands its own slot on, a floor repeats what it's given, and a room is another view's call.
    const Wall = Space.view({
      name: "Wall",
      slots: ["screen"],
      view: (h) => h.group(Monitor(h, { props: { x: 1 }, slots: { screen: h.slots.screen } })),
    })
    const Floor = Space.view({
      name: "Floor",
      slots: ["tile"],
      view: (h) => h.instances.placements([{}, { position: [1, 0, 0] }]).children(h.slots.tile),
    })
    const Stage = Space.view({
      name: "Stage",
      slots: ["set"],
      view: (h) => h.world.camera(camera).children(h.slots.set),
    })
    const Room = Space.view({
      name: "Room",
      slots: ["program"],
      view: (h) => {
        const program = Video.texture({ width: 32, height: 16 }, h.slots.program)
        const glass = h.plane.material({ texture: program })
        return Stage(h, {
          slots: {
            set: [
              Wall(h, { slots: { screen: glass } }),
              Floor(h, { slots: { tile: glass } }),
              h.instances
                .variants({ a: glass, b: h.box.material({ texture: program }) })
                .placements([{ variant: "a" }, { variant: "b", position: [1, 0, 0] }]),
            ],
          },
        })
      },
    })
    const Shown = Video.view({ name: "Shown", view: (h) => h.space(Room(h, { slots: { program: Tick(h, {}) } })) })
    const { scene } = yield* VideoUI.prerender(Shown, {}, viewport, at(1))
    const screen = scene.root.children[0]
    expect(screen).toMatchObject({ inputs: [{ name: "drawing/0", children: [{ text: "1.0000" }] }] })
    expect(screen).not.toHaveProperty("inputs.1")
    expect(JSON.stringify(screen).match(/"texture":"drawing\/\d"/g)).toHaveLength(4)
  }).pipe(Effect.provide(services)),
)

it.effect("holds a view's drawings whatever its root is, still or under a shutter", () =>
  Effect.gen(function* () {
    const Inter = Assets.font(
      "Inter",
      new URL("../../../examples/hello-video/assets/Inter-SemiBold.otf", import.meta.url),
    )
    const Shelf = Space.view({ name: "Shelf", slots: ["goods"], view: (h) => h.group(h.slots.goods) })
    const glass = (h: Space.H) => h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, Tick(h, {})) })
    // Every kind of element a view can end in, and another view's call.
    const roots = {
      surface: glass,
      text: (h) =>
        h.text
          .geometry({ font: Inter })
          .material({ texture: Video.texture({ width: 32, height: 16 }, Tick(h, {})) })
          .children("ON"),
      group: (h) => h.group(glass(h)),
      copies: (h) => h.instances.placements([{}, { position: [1, 0, 0] }]).children(glass(h)),
      variants: (h) => h.instances.variants({ screen: glass(h) }).placements([{ variant: "screen" }]),
      call: (h) => Shelf(h, { slots: { goods: glass(h) } }),
    } satisfies Record<string, (h: Space.H) => Space.Content<Video.Timed, true>>
    for (const [name, make] of Object.entries(roots)) {
      const Part = Space.view({ name: "Part", view: make })
      const World = Space.view({ name: "World", view: (h) => h.world.camera(camera).children(Part(h, {})) })
      for (const samples of [1, 2]) {
        const Shown = Video.view({
          name: "Shown",
          view: (h) => (samples === 1 ? h.space(World(h, {})) : h.space(World(h, {})).shutter({ samples })),
        })
        const { scene } = yield* VideoUI.prerender(Shown, {}, viewport, at(1))
        const screen = scene.root.children[0]
        expect(screen?._tag === "Pixels" ? screen.inputs?.map((input) => input.name) : [], name).toEqual(
          Array.from({ length: samples }, (_, index) => "drawing/" + index),
        )
        expect(JSON.stringify(screen).match(/"texture":"drawing\/\d"/g), name).toHaveLength(samples)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("draws a drawing made outside its world at each sample of an exposure", () =>
  Effect.gen(function* () {
    const Stage = Space.view({
      name: "Stage",
      slots: ["set"],
      view: (h) => h.world.camera(camera).children(h.slots.set),
    })
    // The video view makes the drawing: the part it paints goes into a world's view two levels down,
    const Handed = Video.view({
      name: "Handed",
      view: (h) => {
        const glass = Space.tags.plane.material({ texture: Video.texture({ width: 32, height: 16 }, Tick(h, {})) })
        return h
          .space(Stage(h, { slots: { set: Monitor(h, { props: { x: 0 }, slots: { screen: glass } }) } }))
          .shutter({ samples: 2 })
      },
    })
    // and a world written in place paints with it directly.
    const Inline = Video.view({
      name: "Inline",
      view: (h) =>
        h
          .space(
            Space.tags.world
              .camera(camera)
              .children(Space.tags.plane.material({ texture: Video.texture({ width: 32, height: 16 }, Tick(h, {})) })),
          )
          .shutter({ samples: 2 }),
    })
    for (const view of [Handed, Inline]) {
      const { scene } = yield* VideoUI.prerender(view, {}, viewport, at(1))
      // A clock on a surface is drawn at each sample's moment, an eighth of a frame either side.
      expect(scene.root.children[0]).toMatchObject({
        inputs: [
          { name: "drawing/0", children: [{ text: "0.9875" }] },
          { name: "drawing/1", children: [{ text: "1.0125" }] },
        ],
      })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("says where each drawing shows, for a frame read as text", () =>
  Effect.gen(function* () {
    const screen = Space.combine([{ name: "Glass", mesh: board }])
    const { scene } = yield* captured(
      inline("Read", (h) => {
        const program = Video.texture({ width: 16, height: 8 }, h.label.children("ON AIR"))
        return [
          panel.material({ texture: program }),
          Space.tags.group(
            Space.tags
              .mesh(screen)
              .materials({ Glass: { texture: program, normalMap: { source: program, sampling: "pixelated" } } }),
          ),
        ]
      }),
    )
    const laid = Inspect.layout(scene, Metrics.empty(), new Map())
    expect(laid.find((node) => node.kind === "Pixels")?.drawings).toEqual([
      {
        name: "drawing/0",
        width: 16,
        height: 8,
        as: "texture",
        sampling: "smooth",
        on: ["things[0]", "things[1].things[0].materials.Glass"],
      },
      {
        name: "drawing/1/pixelated",
        width: 16,
        height: 8,
        as: "normalMap",
        sampling: "pixelated",
        on: ["things[1].things[0].materials.Glass"],
      },
    ])
    // What a drawing draws is laid out in its own pixels, after the world it's in.
    expect(laid.filter((node) => node.texture?.name === "drawing/0").map((node) => node.kind)).toContain("Text")
  }).pipe(Effect.provide(services)),
)

it.effect("says what a slot takes when its content is the wrong kind", () =>
  Effect.gen(function* () {
    // A slot inside another element of a drawing isn't seen by the call's types, so the frame says
    // what to change.
    const Wrapped = Space.view({
      name: "Wrapped",
      slots: ["picture", "stand"],
      view: (h) =>
        h.world
          .camera(camera)
          .children(
            h.plane.material({ texture: Video.texture({ width: 32, height: 16 }, Video.tags.group(h.slots.picture)) }),
            h.group([h.slots.stand]),
          ),
    })
    const Part = Video.view({
      name: "Part",
      view: (h) => h.space(Wrapped(h, { slots: { picture: Space.tags.plane } })),
    })
    const part = yield* VideoUI.prerender(Part, {}, viewport).pipe(Effect.flip)
    expect(part.message).toContain(
      "A video drawing can't contain the 3D part space-mesh. Draw 3D parts in a world with h.space. A slot sized with Video.texture takes a video drawing",
    )
    const Flat = Video.view({
      name: "Flat",
      // @ts-expect-error A slot placed among parts takes spatial parts.
      view: (h) => h.space(Wrapped(h, { slots: { stand: h.rect } })),
    })
    const flat = yield* VideoUI.prerender(Flat, {}, viewport).pipe(Effect.flip)
    expect(flat.message).toContain(
      "A Space group can't contain rect. Use a spatial part, light or group. To show a video drawing on a surface, size it with Video.texture and give it to the material",
    )
  }).pipe(Effect.provide(services)),
)

it.effect("composes animation and node setters with reusable poses without changing siblings", () =>
  Effect.gen(function* () {
    const model = Assets.model("hinged.glb")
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
