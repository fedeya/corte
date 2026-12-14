import * as Detail from "../src/engine/detail.ts"
import * as M from "../src/engine/math.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import * as Gpu from "../src/engine/gpu.ts"
import { INSTANCE_FLOATS, InstanceFlags } from "../src/internal/generated/space-native.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import type { WorldFrame } from "../../core/src/space/gpu.ts"

type Vec3 = Space.Vec3

// Three versions of one ball: fine and red near, coarser and green farther, a blue box past that.
const fine = Space.sphere({ segments: 64, rings: 32 })
const middle = Space.sphere({ segments: 12, rings: 6 })
const coarse = Space.box({ width: 0.8, height: 0.8, depth: 0.8 })
const meshes = { fine, middle, coarse }
const triangles = (mesh: Space.Mesh) => mesh.triangles.length / 3
const flat = (color: string) => ({ color, material: { unlit: true } })
const ball = (place: Space.Placement = {}): Space.Group<keyof typeof meshes> => ({
  ...place,
  levels: [
    { within: 10, things: [{ mesh: "fine", ...flat("#FF0000") }] },
    { within: 30, things: [{ mesh: "middle", ...flat("#00FF00") }] },
    { things: [{ mesh: "coarse", ...flat("#0000FF") }] },
  ],
})
const red = [255, 0, 0]
const green = [0, 255, 0]
const blue = [0, 0, 255]
const black = [0, 0, 0]

it("chooses the first level a view is nearer than, the next at exactly its within, and none past the last", () => {
  const levels = [{ within: 10 }, { within: 30 }, {}]
  expect([0, 9.999, 10, 10.001, 29.999, 30, 1e9].map((d) => Detail.levelAt(levels, d))).toEqual([0, 0, 1, 1, 1, 2, 2])
  const bounded = [{ within: 10 }, { within: 30 }]
  expect([5, 30, 31].map((d) => Detail.levelAt(bounded, d))).toEqual([0, -1, -1])
  expect(Detail.levelAt(levels, Number.NaN)).toBe(-1)
})

it("measures from the part's origin in its own axes and units, through every group round it", () => {
  const groups: ReadonlyArray<Space.Placement> = [
    { position: [3, -1, 2], rotation: [20, 35, -10], scale: 2 },
    { position: [0.5, 0, 0], scale: [1, 4, 1] },
  ]
  const matrix = groups.reduce<M.Affine>(M.placeIn, M.identity)
  // A point the part sees 5 of its units ahead along its own z.
  const eye = Space.placement(groups)([0, 0, 5])
  expect(Detail.distance(matrix, eye)).toBeCloseTo(5, 9)
  // Scaled up twice, a part switches at twice the distance in the world.
  const doubled = M.placeIn(M.identity, { scale: 2 })
  expect(Detail.distance(doubled, [0, 0, 20])).toBe(10)
  // A part flattened to no size draws no level that has a within.
  const flattened = M.placeIn(M.identity, { scale: [0, 1, 1] })
  expect(Detail.levelAt([{ within: 10 }], Detail.distance(flattened, [0, 0, 1]))).toBe(-1)
})

it("refuses levels out of order, a within that isn't a distance, and an open level before the last", () => {
  expect(Detail.issue([])).toBe("Give h.detail at least one level")
  expect(Detail.issue([{ within: 30 }, { within: 10 }])).toContain("list the levels nearest first")
  expect(Detail.issue([{ within: 10 }, { within: 10 }])).toContain("no farther than level 0's 10")
  expect(Detail.issue([{}, { within: 10 }])).toContain("Only the last level can go without within")
  expect(Detail.issue([{ within: 0 }])).toContain("above zero")
  const decode = Schema.decodeUnknownResult(Space.Group)
  expect(Result.isSuccess(decode(ball()))).toBe(true)
  const wrong = decode({
    levels: [
      { within: 30, things: [] },
      { within: 10, things: [] },
    ],
  })
  expect(Result.isFailure(wrong) && wrong.failure.message).toContain("nearest first")
})

// What a level of detail is written as, and what the types refuse.
export const checkLevels = () => {
  const h = Space.tags
  const part: Space.Content = h.detail.levels([
    { within: 10, show: h.sphere },
    { within: 30, show: [h.box, h.sphere.position([0, 1, 0])] },
    { show: h.box },
  ])
  // A level with no within is drawn from there on, so it can only be the last.
  // @ts-expect-error An open level before a bounded one would hide it.
  h.detail.levels([{ show: h.box }, { within: 10, show: h.sphere }])
  // @ts-expect-error A part needs at least one level.
  h.detail.levels([])
  // @ts-expect-error Until its levels are given it isn't a part.
  const unready: Space.Content = h.detail.position([0, 1, 0])
  return [part, unready]
}

const camera = (eye: Vec3): Space.Camera => ({
  position: eye,
  // The ball keeps its size whatever the distance: only its level changes.
  projection: { kind: "perspective", fov: (2 * Math.atan(0.8 / Math.hypot(...eye)) * 180) / Math.PI },
})
const size = 32
const centre = (rgba: Uint8Array) => [...rgba.subarray(4 * (size / 2) * (size + 1), 4 * (size / 2) * (size + 1) + 3)]

/** The real GPU, counting what each frame draws: triangles a row's mesh has, and each row's views. */
const counting = Effect.gen(function* () {
  const real = yield* Gpu.current
  const sizes: Array<number> = []
  const frames: Array<ReadonlyArray<WorldFrame>> = []
  const gpu = Gpu.Gpu.of({
    solidText: real.solidText,
    stage: Effect.map(real.stage, (stage) => ({
      ...(stage.addShader === undefined
        ? {}
        : { addShader: (definition: string) => stage.addShader?.(definition) ?? Effect.die("No shaders") }),
      addTexture: (texture, pixelated, color) => stage.addTexture(texture, pixelated, color),
      addPanorama: (width, height, rgb) => stage.addPanorama(width, height, rgb),
      addMesh: (vertices, indices, surface, tangents) =>
        Effect.map(stage.addMesh(vertices, indices, surface, tangents), (index) => {
          sizes[index] = indices.length / 3
          return index
        }),
      render: (canvas, worlds, textures) =>
        Effect.suspend(() => {
          frames.push(worlds)
          return stage.render(canvas, worlds, textures)
        }),
    })),
  })
  // What a sample of the last frame drew, as a view sees it, by the view's bit: triangles, rows and
  // the rows that cast shadows.
  const drawn = (bit = 1, sample = 0) => {
    const rows = frames.at(-1)?.[sample]?.rows ?? new Float32Array()
    let count = 0
    let shown = 0
    let casting = 0
    for (let at = 0; at < rows.length; at += INSTANCE_FLOATS) {
      const views = rows[at + 6] ?? 0
      if (views !== 0 && (views & bit) === 0) continue
      shown++
      count += sizes[rows[at] ?? -1] ?? 0
      if (((rows[at + 2] ?? 0) & InstanceFlags.castsShadow) !== 0) casting++
    }
    return { triangles: count, rows: shown, casting }
  }
  return { gpu, drawn }
})

it.effect.skipIf(!spaceReady)(
  "draws one level a copy as the camera comes and goes, the same pixels alone, in order and shuffled",
  () =>
    Effect.gen(function* () {
      const { gpu, drawn } = yield* counting
      const distances = [2, 9.999, 10, 10.001, 29.999, 30, 31, 80]
      const expected = [red, red, green, green, green, blue, blue, blue]
      const cost = [fine, fine, middle, middle, middle, coarse, coarse, coarse].map(triangles)
      // The ball moves too: what counts is the camera's distance from where it is.
      const world = (index: number): Space.World<keyof typeof meshes> => {
        const at: Vec3 = [index * 0.37 - 1, 0.2 * index, -0.5 * index]
        const distance = distances[index] ?? 0
        return {
          camera: { ...camera([0, 0, distance]), position: [at[0], at[1], at[2] + distance], target: at },
          background: "#000000",
          things: [ball({ position: at })],
        }
      }
      const kept = yield* spaceSource("Kept", { meshes })[PrepareId].pipe(Effect.provideService(Gpu.Gpu, gpu))
      const draw = Effect.fnUntraced(
        function* (index: number, fresh: boolean) {
          const drawer = fresh ? yield* spaceSource(`Alone ${index}`, { meshes })[PrepareId] : kept
          const rgba = new Uint8Array(size * size * 4)
          yield* drawer.fill({ width: size, height: size, rgba }, world(index))
          return { rgba, ...drawn() }
        },
        Effect.provideService(Gpu.Gpu, gpu),
      )
      const order = distances.map((_, index) => index)
      const alone = new Map<number, Uint8Array>()
      for (const index of order) {
        const { rgba, triangles: count, rows } = yield* draw(index, true)
        expect(centre(rgba)).toEqual(expected[index])
        expect(count).toBe(cost[index])
        expect(rows).toBe(1)
        alone.set(index, rgba)
      }
      // Toward the ball and away again, then in a shuffled order, on one source.
      for (const index of [...order, ...order.toReversed(), 5, 0, 7, 2, 6, 1, 4, 3]) {
        expect((yield* draw(index, false)).rgba).toEqual(alone.get(index))
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("chooses for each copy of a batch and each group round it on its own", () =>
  Effect.gen(function* () {
    const { gpu, drawn } = yield* counting
    yield* Effect.gen(function* () {
      const drawer = yield* spaceSource("Row", { meshes })[PrepareId]
      const rgba = new Uint8Array(size * size * 4)
      // Copies 4, 12 and 17 units off in the world, in a group scaled down by half: 8, 24 and 34 of
      // their own, which is what their levels say. In the world's units the last would be green.
      yield* drawer.fill(
        { width: size, height: size, rgba },
        {
          camera: { position: [0, 0, 0], target: [0, 0, -1], projection: { kind: "perspective", fov: 40 } },
          background: "#000000",
          things: [
            {
              scale: 0.5,
              placements: [{ position: [0, 0, -8] }, { position: [0, 0, -24] }, { position: [0, 0, -34] }],
              things: [ball()],
            },
          ],
        },
      )
      expect(drawn().triangles).toBe(triangles(fine) + triangles(middle) + triangles(coarse))
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
  }).pipe(Effect.provide(services)),
)

const copy = Space.shader("Copy", {
  params: Schema.Struct({}),
  inputs: { feed: "passColor" },
  surface: "surface.color=sample_feed(input.screenUV).rgb;",
})
// The ball near the camera, and a screen showing it from a pass's own camera, far away.
const Monitor = Space.view({
  name: "Monitor",
  props: Schema.Struct({ far: Schema.Finite }),
  view: (h) => {
    const wide = Space.pass("Wide", { camera: camera([0, 0, h.props.far]) })
    return h.world.camera(camera([0, 0, 5])).children(
      h.detail.levels([
        { within: 10, show: h.sphere.material({ unlit: true, color: "#FF0000" }) },
        { within: 30, show: h.sphere.geometry({ segments: 12, rings: 6 }).material({ unlit: true, color: "#00FF00" }) },
        { show: h.box.material({ unlit: true, color: "#0000FF" }) },
      ]),
      // A screen over the picture's left half: what the pass sees there.
      h.plane
        .geometry({ width: 0.64, height: 1.4 })
        .position([-0.32, 0, 1])
        .material({ unlit: true })
        .material(copy.with({}, { feed: wide.color })),
    )
  },
})
const prepare = (far: number) => {
  const Shot = Video.view({ name: "Shot", view: (h) => h.space(Monitor(h, { props: { far } })) })
  return Film.prepare(
    Film.make({
      video: { width: size, height: size, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

it.effect.skipIf(!spaceReady)(
  "lets a pass with its own camera choose its own level, and casts shadows from what the camera chose",
  () =>
    Effect.gen(function* () {
      const { gpu, drawn } = yield* counting
      yield* Effect.gen(function* () {
        const film = yield* prepare(50)
        const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
        expect(layout.flatMap((n) => n.details ?? [])).toEqual([
          {
            at: "things[0]",
            copies: 1,
            levels: [10, 30, null],
            views: [
              { view: "camera", drawn: [1, 0, 0], none: 0, nearest: 5, farthest: 5 },
              { view: "Wide", drawn: [0, 0, 1], none: 0, nearest: 50, farthest: 50 },
            ],
          },
        ])
        const part = scene.root.children[0]
        if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
        const drawer = film.assets.sources.get(part.source)
        if (drawer === undefined) return yield* Effect.die("Expected a prepared world")
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill({ width: size, height: size, rgba }, part.params)
        // The camera sees the red ball on the right, and the screen on the left the pass's blue box.
        const at = (x: number) => [...rgba.subarray(4 * ((size / 2) * size + x), 4 * ((size / 2) * size + x) + 3)]
        expect(at(21)).toEqual(red)
        expect(at(11)).toEqual(blue)
        // Each view drew its own level once: the screen, and the ball it chose.
        const screen = 2
        const camera = drawn(1)
        const pass = drawn(2)
        expect(camera.triangles).toBe(triangles(Space.sphere()) + screen)
        expect(pass.triangles).toBe(triangles(coarse) + screen)
        // Only what the camera drew casts a shadow: the pass's box doesn't, the camera's ball does.
        expect(camera.casting).toBe(2)
        expect(pass.casting).toBe(1)
      }).pipe(Effect.provideService(Gpu.Gpu, gpu))
    }).pipe(Effect.provide(services)),
)

it.effect("compiles h.detail's levels into the world, and refuses a light inside one", () =>
  Effect.gen(function* () {
    const viewport = { width: 16, height: 16, fps: 24 }
    const h = Space.tags
    const lens: Space.Camera = { position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }
    const Ball = Video.view({
      name: "Ball",
      view: (v) =>
        v.space(
          h.world
            .camera(lens)
            .children(
              h.detail
                .position([1, 0, 0])
                .levels([
                  { within: 10, show: h.sphere.material({ color: "red" }) },
                  { show: [h.box, h.box.position([0, 1, 0])] },
                ]),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Ball, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things).toMatchObject([
      { position: [1, 0, 0], levels: [{ within: 10, things: [{ color: "#FF0000" }] }, { things: [{}, {}] }] },
    ])
    const Lit = Video.view({
      name: "Lit",
      view: (v) =>
        v.space(
          h.world
            .camera(lens)
            .children(
              h.detail.levels([
                {
                  within: 10,
                  show: h.pointLight.position([0, 1, 0]).style({ color: "white", intensity: 1, range: 4 }),
                },
                { show: h.box },
              ]),
            ),
        ),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Lit, {}, viewport))
    expect(error.message).toContain("place the light outside h.detail")
    const Backward = Video.view({
      name: "Backward",
      view: (v) =>
        v.space(
          h.world.camera(lens).children(
            h.detail.levels([
              { within: 30, show: h.box },
              { within: 10, show: h.sphere },
            ]),
          ),
        ),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Backward, {}, viewport))).message).toContain(
      "list the levels nearest first",
    )
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("chooses again at each shutter sample, so a switch during the shutter blends", () =>
  Effect.gen(function* () {
    const { gpu, drawn } = yield* counting
    yield* Effect.gen(function* () {
      const drawer = yield* spaceSource("Shutter", { meshes })[PrepareId]
      const at = (distance: number): Space.World<keyof typeof meshes> => ({
        camera: camera([0, 0, distance]),
        background: "#000000",
        things: [ball()],
      })
      const rgba = new Uint8Array(size * size * 4)
      yield* drawer.fill({ width: size, height: size, rgba }, { exposures: [at(9.5), at(10.5)] })
      // Half the shutter red, half green: the two levels averaged, each drawn once by its sample.
      const [r = 0, g = 0, b = 0] = centre(rgba)
      expect(Math.abs(r - g)).toBeLessThanOrEqual(2)
      expect(r).toBeGreaterThan(100)
      expect(b).toBe(0)
      expect(drawn(1, 0).triangles).toBe(triangles(fine))
      expect(drawn(1, 1).triangles).toBe(triangles(middle))
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
  }).pipe(Effect.provide(services)),
)

it.effect("measures a mirror's view from the camera reflected in it", () =>
  Effect.gen(function* () {
    // The camera 5 from the ball and a mirror 20 behind it: the reflected camera is 45 away.
    const floor = { position: [0, 0, -20] } satisfies Space.Placement
    const mirror = Space.pass("Mirror", { mirror: { placements: [floor] } })
    const Hall = Space.view({
      name: "Hall",
      view: (h) =>
        h.world.camera(camera([0, 0, 5])).children(
          h.detail.levels([
            { within: 10, show: h.sphere },
            { within: 30, show: h.box },
          ]),
          h.plane
            .placement(floor)
            .scale(40)
            .material({ unlit: true })
            .material(copy.with({}, { feed: mirror.color })),
        ),
    })
    const Shot = Video.view({ name: "Shot", view: (h) => h.space(Hall(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: size, height: size, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.details ?? [])).toEqual([
      {
        at: "things[0]",
        copies: 1,
        levels: [10, 30],
        views: [
          { view: "camera", drawn: [1, 0], none: 0, nearest: 5, farthest: 5 },
          { view: "Mirror", drawn: [0, 0], none: 1, nearest: 45, farthest: 45 },
        ],
      },
    ])
  }).pipe(Effect.provide(services)),
)
