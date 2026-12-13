import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const viewport = { width: 96, height: 96 }
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const gray = { width: 1, height: 1, rgba: new Uint8Array([128, 128, 128, 255]) }
const Sheet = Space.shader("Sheet", {
  params: Schema.Struct({ shift: Schema.Finite, ink: Schema.String }),
  inputs: { logo: "color", height: "data" },
  vertex: {
    maxDisplacement: ({ shift }) => Math.abs(shift),
    wgsl: "vertex.position.x += params.shift * sample_height(vertex.uv).r;",
  },
  cutout: "if (input.uv.x < 0.5) { discard; }",
  surface: `surface.color = vec3f(sample_logo(input.uv).r, sample_height(input.uv).r, params.ink.b);
    surface.color *= input.tint.rgb * dot(input.worldNormal, input.viewDirection);`,
})

it.effect.skipIf(!spaceReady)(
  "binds color and raw maps, moves and clips a sheet and reproduces its pixels after seeking",
  () =>
    Effect.gen(function* () {
      const Stage = Space.view({
        name: "Stage",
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
                  Sheet.with(
                    { shift: h.reads.time.age * 2, ink: "#000080" },
                    { logo: Space.input("poster"), height: gray },
                  ),
                ),
            ),
      })
      const Shot = Video.view({
        name: "SheetTest",
        view: (h) =>
          h.space(Stage(h, {}), {
            poster: Video.texture(
              { width: 8, height: 8 },
              h.rect.geometry({ width: 8, height: 8 }).style({ fill: "#808080" }),
            ),
          }),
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
            inputs: { logo: "poster", height: expect.stringMatching(/^normalMap\//) },
          },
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
        vertex: { maxDisplacement: ({ offset }) => Math.abs(offset), wgsl: "vertex.position.x += params.offset;" },
        cutout: "if(input.uv.x < params.cut){discard;}",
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
              .material(Sheet.with({ shift: 3, ink: "red" }, { logo: Space.input("unused"), height: gray }))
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
          .children(h.box.material(Sheet.with({ shift: 3, ink: "transparent" }, { logo: gray, height: gray }))),
    })
    const Invalid = Video.view({ name: "InvalidPaint", view: (h) => h.space(Bad(h, {})) })
    expect((yield* Effect.flip(VideoUI.prerender(Invalid, {}, viewport))).message).toMatch(/Sheet.*ink/)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports a compiler error against the film's own stage and line", () =>
  Effect.gen(function* () {
    const Broken = Space.shader("Broken", {
      params: Schema.Struct({}),
      surface: "let x = 0.3;\nsurface.color = missingColor;",
    })
    const Stage = Space.view({
      name: "Wrong",
      view: (h) => h.world.camera(camera).children(h.box.material(Broken.with({}))),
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
    const Red = Space.shader("Red", { params: Schema.Struct({}), surface: "surface.color = vec3f(1.0,0.0,0.0);" })
    const Stage = Space.view({
      name: "Runs",
      view: (h) =>
        h.world.camera(camera).children(
          h
            .mesh(model)
            .material({ unlit: true, color: "blue" })
            .material(Red.with({}))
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
