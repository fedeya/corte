import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const viewport = { width: 96, height: 96 }
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const gray = { width: 1, height: 1, rgba: new Uint8Array([128, 128, 128, 255]) }
const logo = Space.input.picture("logo", { read: "color" })
const height = Space.input.picture("height", { read: "data" })
const Sheet = Space.shader("Sheet", {
  params: Schema.Struct({ shift: Schema.Finite, ink: Schema.String }),
  vertex: {
    maxDisplacement: ({ shift }) => Math.abs(shift),
    wgsl: Space.wgsl`vertex.position.x += params.shift * ${height.sample}(vertex.uv).r;`,
  },
  cutout: Space.wgsl`if (input.uv.x < 0.5) { discard; }`,
  surface: Space.wgsl`surface.color = vec3f(${logo.sample}(input.uv).r, ${height.sample}(input.uv).r, params.ink.b);
    surface.color *= input.tint.rgb * dot(input.worldNormal, input.viewDirection);`,
})

it.effect.skipIf(!spaceReady)(
  "binds color and raw maps, moves and clips a sheet and reproduces its pixels after seeking",
  () =>
    Effect.gen(function* () {
      const Stage = Space.view({
        name: "Stage",
        slots: ["poster"],
        reads: { time: Video.Time },
        view: (h) =>
          h.world
            .camera(camera)
            .environment({ background: "black" })
            .children(
              h.plane
                .geometry({ width: 2, height: 2 })
                .material({ unlit: true })
                .material(
                  Sheet.with({
                    shift: h.reads.time.age * 2,
                    ink: "#000080",
                    logo: Video.texture({ width: 8, height: 8 }, h.slots.poster),
                    height: gray,
                  }),
                ),
            ),
      })
      const Shot = Video.view({
        name: "SheetTest",
        view: (h) =>
          h.space(Stage(h, { slots: { poster: h.rect.geometry({ width: 8, height: 8 }).style({ fill: "#808080" }) } })),
      })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      const draw = Effect.fnUntraced(function* (index: number) {
        const { layout, scene } = yield* Movie.inspect(film, Film.FrameIndex.make(index))
        const calls = layout.flatMap((n) => n.shaders ?? [])
        expect(calls).toMatchObject([
          {
            name: "Sheet",
            params: { shift: index / 12, ink: "#000080" },
            maxDisplacement: index / 12,
            data: {
              logo: { kind: "picture", picture: "drawing/0", read: "color" },
              height: { kind: "picture", picture: expect.stringMatching(/^normalMap\//), read: "data" },
            },
          },
        ])
        expect(layout.flatMap((n) => n.drawings ?? [])).toMatchObject([
          { name: "drawing/0", as: "texture", on: ["things[0].shader.logo"] },
        ])
        expect(JSON.stringify(scene.root)).not.toContain("vertex.position")
        return yield* look(scene)
      })
      const right = yield* draw(12)
      const start = yield* draw(0)
      expect(start.at(44, 48)).toEqual([0, 0, 0])
      expect(start.at(54, 48)).toEqual([128, 188, 128])
      expect(right.at(54, 48)).toEqual([0, 0, 0])
      expect(right.at(66, 48)).toEqual([128, 188, 128])
      expect((yield* draw(12)).pixels).toEqual(right.pixels)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "keeps the shadow in sync with vertex displacement and discard, including a return to plain paint",
  () =>
    Effect.gen(function* () {
      const Slide = Space.shader("Slide", {
        params: Schema.Struct({ offset: Schema.Finite, cut: Schema.Finite }),
        vertex: {
          maxDisplacement: ({ offset }) => Math.abs(offset),
          wgsl: Space.wgsl`vertex.position.x += params.offset;`,
        },
        cutout: Space.wgsl`if(input.uv.x < params.cut){discard;}`,
      })
      const Stage = Space.view({
        name: "Shadows",
        reads: { time: Video.Time },
        view: (h) => {
          const t = h.reads.time.age
          return h.world
            .camera(camera)
            .environment({ light: { direction: [0, 1, 1], ambient: 0.12, shadow: { softness: 0.01 } } })
            .children(
              h.plane.geometry({ width: 4, height: 4 }).shadow(false),
              h.plane
                .position([0, 0.5, 1.25])
                .material({ color: "red" })
                .material(Slide.with({ offset: t === 0 ? 0 : 1, cut: t > 0.6 ? 1 : 0 })),
            )
        },
      })
      const Shot = Video.view({ name: "ShadowTest", view: (h) => h.space(Stage(h, {})) })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      const draw = (index: number) => film.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
      const first = yield* draw(0)
      const moved = yield* draw(12)
      const gone = yield* draw(20)
      expect(first.at(48, 66)[0]).toBeLessThan(130)
      expect(moved.at(48, 66)[0]).toBeGreaterThan(165)
      expect(moved.at(72, 66)[0]).toBeLessThan(130)
      expect(gone.at(72, 66)[0]).toBeGreaterThan(165)
      expect(gone.at(72, 36)[1]).toBeGreaterThan(165)
    }).pipe(Effect.provide(services)),
)

it.effect("validates the final paint and drops overridden live inputs", () =>
  Effect.gen(function* () {
    const Stage = Space.view({
      name: "Edited",
      view: (h) =>
        h.world
          .camera(camera)
          .children(
            h.sphere
              .material(
                Sheet.with({
                  shift: 3,
                  ink: "red",
                  logo: Video.texture({ width: 8, height: 8 }, Video.tags.label.children("unused")),
                  height: gray,
                }),
              )
              .material({ shader: null }),
          ),
    })
    const Shot = Video.view({ name: "EditedPaint", view: (h) => h.space(Stage(h, {})) })
    const { scene } = yield* VideoUI.prerender(Shot, {}, viewport)
    expect(JSON.stringify(scene.root)).not.toContain("unused")
    const Bad = Space.view({
      name: "InvalidColor",
      view: (h) =>
        h.world
          .camera(camera)
          .children(h.box.material(Sheet.with({ shift: 3, ink: "transparent", logo: gray, height: gray }))),
    })
    const Invalid = Video.view({ name: "InvalidPaint", view: (h) => h.space(Bad(h, {})) })
    expect((yield* Effect.flip(VideoUI.prerender(Invalid, {}, viewport))).message).toMatch(/Sheet.*ink/)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports a compiler error against the film's own stage and line", () =>
  Effect.gen(function* () {
    const Broken = Space.shader("Broken", {
      surface: Space.wgsl`let x = 0.3;
surface.color = missingColor;`,
    })
    const Stage = Space.view({
      name: "Wrong",
      view: (h) => h.world.camera(camera).children(h.box.material(Broken.with())),
    })
    const Shot = Video.view({ name: "BrokenShot", view: (h) => h.space(Stage(h, {})) })
    const error = yield* Effect.flip(
      Effect.gen(function* () {
        const film = yield* Film.prepare(
          Film.make({
            video: { ...viewport, fps: 24 },
            defaultFont: Inter,
            timeline: () => Film.shot(Shot, { length: "1 second" }),
          }),
        )
        const { look } = yield* skiaOver(film.assets)
        yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      }),
    )
    expect(error.message).toContain("Broken surface line 2")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("can remove an inherited shader from one named run, keeping the other lit", () =>
  Effect.gen(function* () {
    const model = Space.combine([
      { name: "Left", mesh: Space.plane(), position: [-0.6, 0, 0] },
      { name: "Right", mesh: Space.plane(), position: [0.6, 0, 0] },
    ])
    const Red = Space.shader("Red", { surface: Space.wgsl`surface.color = vec3f(1.0,0.0,0.0);` })
    const Stage = Space.view({
      name: "Runs",
      view: (h) =>
        h.world.camera(camera).children(
          h
            .mesh(model)
            .material({ unlit: true, color: "blue" })
            .material(Red.with())
            .materials({ Right: { shader: null } }),
        ),
    })
    const Shot = Video.view({ name: "Parts", view: (h) => h.space(Stage(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { ...viewport, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((node) => node.shaders ?? [])).toMatchObject([{ name: "Red", surface: "Left" }])
    const { at } = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(at(34, 48)).toEqual([255, 0, 0])
    expect(at(62, 48)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("rejects conflicting shaders in one world and starts each capture with fresh resources", () =>
  Effect.gen(function* () {
    const red = Space.shader("Ink", { surface: Space.wgsl`surface.color = vec3f(1., 0., 0.);` })
    const blue = Space.shader("Ink", { surface: Space.wgsl`surface.color = vec3f(0., 0., 1.);` })
    const Props = Schema.Struct({ conflict: Schema.Boolean })
    const Stage = Space.view({
      name: "PaintedPair",
      props: Props,
      view: (h) =>
        h.world
          .camera(camera)
          .children(h.box.material(red.with()), h.plane.material((h.props.conflict ? blue : red).with({}))),
    })
    const Shot = Video.view({ name: "PairShot", props: Props, view: (h) => h.space(Stage(h, { props: h.props })) })
    const mounted = yield* VideoUI.mount(Shot, { conflict: false }, viewport)
    const { scene } = yield* mounted.capture()
    const exported = yield* Effect.flip(VideoUI.prerender(Shot, { conflict: true }, viewport))
    const previewed = yield* Effect.flip(mounted.capture({ props: { conflict: true } }))
    expect(exported.reason).toMatchObject({ _tag: "InvalidTreeError", view: "PairShot" })
    expect(exported.message).toContain("Two shaders are named Ink")
    expect(previewed.message).toBe(exported.message)
    expect((yield* mounted.capture({ props: { conflict: false } })).scene).toEqual(scene)
  }),
)

it.effect("shares shader and material drawings per shutter sample and separates raw channels and sampling", () =>
  Effect.gen(function* () {
    const Tick = Video.view({
      name: "Tick",
      reads: { time: Video.Time },
      view: (h) => h.label.children(h.reads.time.age.toFixed(3)),
    })
    const Screen = Space.view({
      name: "Screen",
      slots: ["picture"],
      view: (h) => {
        const drawing = Video.texture({ width: 32, height: 16 }, h.slots.picture)
        return h.world
          .camera(camera)
          .children(
            h.plane.material({ texture: drawing, normalMap: drawing }),
            h.plane.material(
              Sheet.with({ shift: 0, ink: "blue", logo: drawing, height: { source: drawing, sampling: "pixelated" } }),
            ),
          )
      },
    })
    const Shot = Video.view({
      name: "Sampling",
      view: (h) => h.space(Screen(h, { slots: { picture: Tick(h, {}) } })).shutter({ samples: 2, open: 1 }),
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, viewport, {
      shared: [[Video.Time, Video.makeNow({ age: 1, fps: 10, length: "4 seconds" })]],
    })
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected the exposed world")
    expect(screen.inputs).toMatchObject([
      { name: "drawing/0", children: [{ text: "0.975" }] },
      { name: "drawing/1", children: [{ text: "0.975" }] },
      { name: "drawing/2/pixelated", children: [{ text: "0.975" }] },
      { name: "drawing/3", children: [{ text: "1.025" }] },
      { name: "drawing/4", children: [{ text: "1.025" }] },
      { name: "drawing/5/pixelated", children: [{ text: "1.025" }] },
    ])
    const { exposures } = yield* Schema.decodeUnknownEffect(Space.Exposures)(screen.params)
    for (const [index, world] of exposures.entries()) {
      const logo = "drawing/" + 3 * index
      const normalMap = "drawing/" + (3 * index + 1)
      const height = "drawing/" + (3 * index + 2) + "/pixelated"
      expect(world.things).toMatchObject([
        { texture: logo, normalMap },
        { material: { shader: { data: { logo: { picture: logo }, height: { picture: height } } } } },
      ])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "loads a shader picture through Assets and shares the image with an ordinary material",
  () =>
    Effect.gen(function* () {
      const file = Assets.image("Wave", new URL("../../../examples/showcase/assets/wave.png", import.meta.url))
      const Copy = Space.shader("Copy", { surface: Space.wgsl`surface.color = ${logo.sample}(input.uv).rgb;` })
      const Shot = Video.view({
        name: "Image",
        view: (h) => {
          const image = { source: file, sampling: "pixelated" } as const
          const panel = Space.tags.plane.material({ unlit: true })
          return h.space(
            Space.tags.world
              .camera(camera)
              .children(
                panel.position([-1, 0, 0]).material({ texture: image }),
                panel.position([1, 0, 0]).material(Copy.with({ logo: image })),
              ),
          )
        },
      })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      )
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const { at } = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(film.assets.images.size).toBe(1)
      expect(layout.flatMap((node) => node.shaders ?? [])).toMatchObject([
        { data: { logo: { kind: "picture", picture: "texture/image:Wave/pixelated" } } },
      ])
      expect(JSON.stringify(scene.root)).not.toContain("wave.png")
      expect(at(24, 48)).toEqual(at(72, 48))
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "keeps six shader inputs on points with reflections, occlusion and a visible panorama",
  () =>
    Effect.gen(function* () {
      const a = Space.input.picture("a", { read: "color" })
      const b = Space.input.picture("b", { read: "color" })
      const c = Space.input.picture("c", { read: "color" })
      const d = Space.input.picture("d", { read: "color" })
      const e = Space.input.picture("e", { read: "color" })
      const f = Space.input.picture("f", { read: "color" })
      const Six = Space.shader("Six", {
        surface: Space.wgsl`surface.color = (${a.sample}(input.uv) + ${b.sample}(input.uv) + ${c.sample}(input.uv)
        + ${d.sample}(input.uv) + ${e.sample}(input.uv) + ${f.sample}(input.uv)).rgb / 6.0;`,
      })
      const panorama = { width: 2, height: 1, rgba: new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255]) }
      const h = Space.tags
      const cloud = h.points
        .geometry({ positions: new Float32Array([0, 0, 0]) })
        .material({ unlit: true })
        .material(Six.with({ a: gray, b: gray, c: gray, d: gray, e: gray, f: gray }))
      const room = h.world
        .camera(camera)
        .environment({ sky: { kind: "panorama", panorama }, occlusion: { radius: 0.2 } })
        .children(h.group.reflections("surroundings").children(cloud))
      const Shot = Video.view({ name: "SkyAndPoints", view: (v) => v.space(room) })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      expect(image.at(48, 48)).toEqual([128, 128, 128])
      expect(image.at(8, 8)).toEqual([0, 0, 255])
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("casts onto a rigid receiver from the displaced, cut surface of a panel blocker", () =>
  Effect.gen(function* () {
    const slide = Space.shader("PanelSlide", {
      params: Schema.Struct({ offset: Schema.Finite, cut: Schema.Finite }),
      vertex: {
        maxDisplacement: ({ offset }) => Math.abs(offset),
        wgsl: Space.wgsl`vertex.position.x += params.offset;`,
      },
      cutout: Space.wgsl`if (input.uv.x < params.cut) { discard; }`,
    })
    const Stage = Space.view({
      name: "PanelSlide",
      reads: { time: Video.Time },
      view: (h) => {
        const t = h.reads.time.age
        return h.world
          .camera({ position: [0, 1, 5], target: [0, 0, 0], projection: { kind: "orthographic", height: 0.1 } })
          .environment({ light: false })
          .children(
            h.rectAreaLight
              .position([0, 4, 0])
              .target({ world: [0, 0, 0] })
              .up([0, 0, 1])
              .style({ width: 2, height: 2, intensity: 0.9, color: "white" }),
            h.plane.geometry({ width: 4, height: 4 }).rotation([-90, 0, 0]).material({ color: "white" }),
            h.plane
              .geometry({ width: 2, height: 2 })
              .rotation([90, 0, 0])
              .position([4, 2, 0])
              .material(slide.with({ offset: t === 0 ? 0 : -4, cut: t > 0.6 ? 1 : 0 })),
          )
      },
    })
    const Shot = Video.view({ name: "PanelTest", view: (h) => h.space(Stage(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { ...viewport, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = (index: number) => film.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
    const clear = (yield* draw(0)).at(48, 48)[0]
    expect(clear).toBeGreaterThan(100)
    expect((yield* draw(12)).at(48, 48)[0]).toBe(0)
    expect((yield* draw(20)).at(48, 48)[0]).toBe(clear)
  }).pipe(Effect.provide(services)),
)
