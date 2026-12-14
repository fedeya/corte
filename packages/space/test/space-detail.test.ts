import * as Detail from "../src/engine/detail.ts"
import * as M from "../src/engine/math.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import * as Gpu from "../src/engine/gpu.ts"
import { INSTANCE_FLOATS, InstanceFlags, InstanceOffsets } from "../src/internal/generated/space-native.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import type { WorldFrame } from "../../core/src/space/gpu.ts"

type Vec3 = Space.Vec3

// Three versions of one ball: fine and red while it looks big, coarser and green smaller, a blue
// box smaller still. Their content can be scaled up to show however tall the picture is: what
// chooses a level is the size of the part, its group, not of what it holds.
const fine = Space.sphere({ segments: 64, rings: 32 })
const middle = Space.sphere({ segments: 12, rings: 6 })
const coarse = Space.box({ width: 0.8, height: 0.8, depth: 0.8 })
const meshes = { fine, middle, coarse }
const triangles = (mesh: Space.Mesh) => mesh.triangles.length / 3
const flat = (color: string, size = 1) => ({ color, scale: size, material: { unlit: true } })
const ball = (place: Space.Placement = {}, size = 1): Space.Group<keyof typeof meshes> => ({
  ...place,
  levels: [
    { pictureHeight: 8, things: [{ mesh: "fine", ...flat("#FF0000", size) }] },
    { pictureHeight: 32, things: [{ mesh: "middle", ...flat("#00FF00", size) }] },
    { things: [{ mesh: "coarse", ...flat("#0000FF", size) }] },
  ],
})
const red = [255, 0, 0]
const green = [0, 255, 0]
const blue = [0, 0, 255]
// A lens whose picture is as tall as it is far: 2·tan(fov/2) = 1.
const unit = (2 * Math.atan(0.5) * 180) / Math.PI
const looking = (eye: Vec3, fov = unit): Space.Camera => ({ position: eye, projection: { kind: "perspective", fov } })

it("chooses the first level its picture is shorter than, the next at exactly its height, and none past the last", () => {
  const levels = [{ pictureHeight: 8 }, { pictureHeight: 32 }, {}]
  expect([0, 7.999, 8, 8.001, 31.999, 32, 1e9].map((h) => Detail.levelAt(levels, h))).toEqual([0, 0, 1, 1, 1, 2, 2])
  const bounded = [{ pictureHeight: 8 }, { pictureHeight: 32 }]
  expect([5, 32, 33].map((h) => Detail.levelAt(bounded, h))).toEqual([0, -1, -1])
  expect(Detail.levelAt(levels, Number.NaN)).toBe(-1)
})

it("measures the picture where the part stands, through the lens, in the part's units", () => {
  const at = (camera: Space.Camera, place: ReadonlyArray<Space.Placement> = []) =>
    Detail.pictureHeight(
      place.reduce<M.Affine>(M.placeIn, M.identity),
      M.viewOf({ ...camera, target: camera.target ?? [0, 0, 0] }, 16 / 9),
    )
  // As tall as it is far through this lens; a long lens at the same place sees a quarter as much.
  expect(at(looking([0, 0, 20]))).toBeCloseTo(20, 9)
  expect(at(looking([0, 0, 20], (2 * Math.atan(0.125) * 180) / Math.PI))).toBeCloseTo(5, 9)
  // A dolly zoom keeps the part the same size in the picture, and so its level.
  for (const distance of [5, 20, 80]) {
    expect(at(looking([0, 0, distance], (2 * Math.atan(10 / distance / 2) * 180) / Math.PI))).toBeCloseTo(10, 9)
  }
  // Lateral travel at constant depth keeps the same projected height.
  expect(at(looking([0, 0, 10], 90), [{ position: [10, 0, 0] }])).toBeCloseTo(20, 9)
  // An orthographic camera's picture is its height, wherever it stands along the way it looks.
  for (const z of [3, 300]) {
    expect(at({ position: [0, 0, z], projection: { kind: "orthographic", height: 12 } })).toBe(12)
  }
  // Groups round the part count: scaled up twice it sees the picture half as tall in its units,
  // turned, moved and stretched they still measure along the picture's height.
  const groups: ReadonlyArray<Space.Placement> = [
    { position: [3, -1, 2], rotation: [0, 35, 0], scale: 2 },
    { position: [0.5, 0, 0], scale: [1, 4, 1] },
  ]
  const ortho: Space.Camera = { position: [0, 0, 50], projection: { kind: "orthographic", height: 16 } }
  expect(at(ortho, groups)).toBeCloseTo(16 / 8, 9)
  // A part flattened to no size has no finite height, and draws no level that has one.
  expect(Detail.levelAt([{ pictureHeight: 8 }], at(ortho, [{ scale: [1, 0, 1] }]))).toBe(-1)
})

it("refuses levels out of order, a height that isn't one, and an open level before the last", () => {
  expect(Detail.issue([])).toBe("Give h.detail at least one level")
  expect(Detail.issue([{ pictureHeight: 30 }, { pictureHeight: 10 }])).toContain("list the levels finest first")
  expect(Detail.issue([{ pictureHeight: 10 }, { pictureHeight: 10 }])).toContain("no greater than level 0's 10")
  expect(Detail.issue([{}, { pictureHeight: 10 }])).toContain("Only the last level can go without pictureHeight")
  expect(Detail.issue([{ pictureHeight: 0 }])).toContain("above zero")
  const decode = Schema.decodeUnknownResult(Space.Group)
  expect(Result.isSuccess(decode(ball()))).toBe(true)
  const wrong = decode({
    levels: [
      { pictureHeight: 30, things: [] },
      { pictureHeight: 10, things: [] },
    ],
  })
  expect(Result.isFailure(wrong) && wrong.failure.message).toContain("finest first")
})

// What a level of detail is written as, and what the types refuse.
export const checkLevels = () => {
  const h = Space.tags
  const part: Space.Content = h.detail.levels([
    { pictureHeight: 10, children: h.sphere },
    { pictureHeight: 30, children: [h.box, h.sphere.position([0, 1, 0])] },
    { children: h.box },
  ])
  // A level with no pictureHeight is drawn however small the part looks, so it can only be last.
  // @ts-expect-error An open level before a bounded one would hide it.
  h.detail.levels([{ children: h.box }, { pictureHeight: 10, children: h.sphere }])
  // @ts-expect-error A part needs at least one level.
  h.detail.levels([])
  // @ts-expect-error Until its levels are given it isn't a part.
  const unready: Space.Content = h.detail.position([0, 1, 0])
  return [part, unready]
}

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
      const views = rows[at + InstanceOffsets.views] ?? 0
      if (views !== 0 && (views & bit) === 0) continue
      shown++
      count += sizes[rows[at + InstanceOffsets.mesh] ?? -1] ?? 0
      if (((rows[at + InstanceOffsets.flags] ?? 0) & InstanceFlags.castsShadow) !== 0) casting++
    }
    return { triangles: count, rows: shown, casting }
  }
  return { gpu, drawn }
})

it.effect.skipIf(!spaceReady)(
  "draws one level a copy as the picture grows and shrinks, the same pixels alone, in order and shuffled",
  () =>
    Effect.gen(function* () {
      const { gpu, drawn } = yield* counting
      // An orthographic camera's picture is exactly its height: exact thresholds, exact pictures.
      const heights = [2, 7.999999, 8, 8.000001, 31.999999, 32, 33, 80]
      const expected = [red, red, green, green, green, blue, blue, blue]
      const cost = [fine, fine, middle, middle, middle, coarse, coarse, coarse].map(triangles)
      // The ball moves too, and the camera with it: what counts is the picture where it stands.
      const world = (index: number): Space.World<keyof typeof meshes> => {
        const at: Vec3 = [index * 0.37 - 1, 0.2 * index, -0.5 * index]
        return {
          camera: {
            position: [at[0], at[1], at[2] + 40 + index],
            target: at,
            projection: { kind: "orthographic", height: heights[index] ?? 1 },
          },
          background: "#000000",
          things: [ball({ position: at }, 20)],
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
      const order = heights.map((_, index) => index)
      const alone = new Map<number, Uint8Array>()
      for (const index of order) {
        const { rgba, triangles: count, rows } = yield* draw(index, true)
        expect(centre(rgba)).toEqual(expected[index])
        expect(count).toBe(cost[index])
        expect(rows).toBe(1)
        alone.set(index, rgba)
      }
      // Toward the ball and away again, then in a shuffled order, on one source.
      for (const index of [...order, ...[...order].reverse(), 5, 0, 7, 2, 6, 1, 4, 3]) {
        expect((yield* draw(index, false)).rgba).toEqual(alone.get(index))
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("chooses through the lens: a long lens draws the fine level from far away", () =>
  Effect.gen(function* () {
    const { gpu, drawn } = yield* counting
    yield* Effect.gen(function* () {
      const drawer = yield* spaceSource("Lens", { meshes })[PrepareId]
      const shoot = Effect.fnUntraced(function* (camera: Space.Camera) {
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill(
          { width: size, height: size, rgba },
          { camera, background: "#000000", things: [ball({}, 4)] },
        )
        return { colour: centre(rgba), triangles: drawn().triangles }
      })
      // Twenty away through a lens as tall as far: a picture 20 tall, the middle level.
      expect(yield* shoot(looking([0, 0, 20]))).toEqual({ colour: green, triangles: triangles(middle) })
      // The same place through a lens four times as long: a picture 5 tall, the fine level.
      const long = (2 * Math.atan(0.125) * 180) / Math.PI
      expect(yield* shoot(looking([0, 0, 20], long))).toEqual({ colour: red, triangles: triangles(fine) })
      // A dolly zoom from 4 to 400: the ball stays its size in the picture, and so its level.
      for (const distance of [4, 40, 400]) {
        const fov = (2 * Math.atan(6 / distance / 2) * 180) / Math.PI
        expect(yield* shoot(looking([0, 0, distance], fov))).toEqual({ colour: red, triangles: triangles(fine) })
      }
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("chooses for each copy of a batch and each group round it on its own", () =>
  Effect.gen(function* () {
    const { gpu, drawn } = yield* counting
    yield* Effect.gen(function* () {
      const drawer = yield* spaceSource("Row", { meshes })[PrepareId]
      const rgba = new Uint8Array(size * size * 4)
      // Copies 3, 10 and 20 away through a lens as tall as far, in a group scaled down by half:
      // pictures 6, 20 and 40 of their own units tall. In the world's units the last would be green.
      yield* drawer.fill(
        { width: size, height: size, rgba },
        {
          camera: { ...looking([0, 0, 0]), target: [0, 0, -1] },
          background: "#000000",
          things: [
            {
              scale: 0.5,
              placements: [{ position: [0, 0, -6] }, { position: [0, 0, -20] }, { position: [0, 0, -40] }],
              things: [ball()],
            },
          ],
        },
      )
      expect(drawn().triangles).toBe(triangles(fine) + triangles(middle) + triangles(coarse))
    }).pipe(Effect.provideService(Gpu.Gpu, gpu))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("chooses again at each shutter sample, so a switch during the shutter blends", () =>
  Effect.gen(function* () {
    const { gpu, drawn } = yield* counting
    yield* Effect.gen(function* () {
      const drawer = yield* spaceSource("Shutter", { meshes })[PrepareId]
      const at = (height: number): Space.World<keyof typeof meshes> => ({
        camera: { position: [0, 0, 40], projection: { kind: "orthographic", height } },
        background: "#000000",
        things: [ball({}, 20)],
      })
      const rgba = new Uint8Array(size * size * 4)
      yield* drawer.fill({ width: size, height: size, rgba }, { exposures: [at(7.5), at(8.5)] })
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

const copy = Space.shader("Copy", {
  params: Schema.Struct({}),
  inputs: { feed: "passColor" },
  surface: "surface.color=sample_feed(input.screenUV).rgb;",
})
// The ball 8 away through a lens as tall as far, and a screen in the middle of the picture showing
// it from a pass's own orthographic camera, whose picture is 40 tall.
const Monitor = Space.view({
  name: "Monitor",
  view: (h) => {
    const wide = Space.pass("Wide", {
      camera: { position: [0, 0, 50], projection: { kind: "orthographic", height: 40 } },
    })
    return h.world.camera(looking([0, 0, 8])).children(
      h.detail.levels([
        { pictureHeight: 10, children: h.sphere.scale(6).material({ unlit: true, color: "#FF0000" }) },
        {
          pictureHeight: 32,
          children: h.sphere.geometry({ segments: 12, rings: 6 }).scale(6).material({ unlit: true, color: "#00FF00" }),
        },
        { children: h.box.scale(6).material({ unlit: true, color: "#0000FF" }) },
      ]),
      h.plane
        .geometry({ width: 0.8, height: 0.8 })
        .position([0, 0, 4])
        .material({ unlit: true })
        .material(copy.with({}, { feed: wide.color })),
    )
  },
})
const prepare = (Part: typeof Monitor) => {
  const Shot = Video.view({ name: "Shot", view: (h) => h.space(Part(h, {})) })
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
        const film = yield* prepare(Monitor)
        const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
        expect(layout.flatMap((n) => n.details ?? [])).toEqual([
          {
            at: "things[0]",
            copies: 1,
            levels: [{ pictureHeight: 10 }, { pictureHeight: 32 }, {}],
            chosen: "counted",
            views: [
              { drawn: [1, 0, 0], none: 0, pictureHeight: { least: expect.closeTo(8, 9), most: expect.closeTo(8, 9) } },
              { pass: "Wide", drawn: [0, 0, 1], none: 0, pictureHeight: { least: 40, most: 40 } },
            ],
          },
        ])
        const part = scene.root.children[0]
        if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
        const drawer = film.assets.sources.get(part.source)
        if (drawer === undefined) return yield* Effect.die("Expected a prepared world")
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill({ width: size, height: size, rgba }, part.params)
        // The camera sees the red ball round the screen, and the screen the pass's blue box.
        const at = (x: number) => [...rgba.subarray(4 * ((size / 2) * size + x), 4 * ((size / 2) * size + x) + 3)]
        expect(at(6)).toEqual(red)
        expect(at(16)).toEqual(blue)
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

it.effect("counts only copies reaching a nested level in each view", () =>
  Effect.gen(function* () {
    const Hall = Space.view({
      name: "Hall",
      view: (h) =>
        h.world
          .camera(looking([0, 0, 5]))
          .children(
            h.instances
              .placements([{ position: [0, 0, 0] }, { position: [0, 0, -20] }])
              .children(
                h.detail.levels([
                  { pictureHeight: 10, children: h.group(h.detail.levels([{ children: h.sphere }])) },
                  { children: h.box },
                ]),
              ),
          ),
    })
    const film = yield* prepare(Hall)
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const details = layout.flatMap((n) => n.details ?? [])
    expect(details.find((d) => d.levels.length === 1)?.views).toEqual([
      { drawn: [1], none: 0, pictureHeight: { least: expect.closeTo(5, 9), most: expect.closeTo(5, 9) } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("inspects a turned source through its own rounded raster aspect", () =>
  Effect.gen(function* () {
    const Hall = Space.view({
      name: "Hall",
      view: (h) =>
        h.world
          .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 10, aspect: 2 } })
          .children(h.detail.levels([{ pictureHeight: 14, children: h.sphere }, { children: h.box }])),
    })
    const Shot = Video.view({
      name: "Shot",
      view: (v) => v.space(Hall(v, {})).style({ resolution: 0.31, transform: { rotation: 90 } }),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 160, height: 90, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const detail = layout.flatMap((n) => n.details ?? [])[0]
    if (detail?.chosen !== "counted") return yield* Effect.die("Expected copies counted one by one")
    expect(detail.views[0]?.drawn).toEqual([1, 0])
    expect(detail.views[0]?.pictureHeight?.least).toBeCloseTo((10 * 2 * 28) / 50, 9)
  }).pipe(Effect.provide(services)),
)

it.effect("measures a mirror's view from the camera reflected in it", () =>
  Effect.gen(function* () {
    // The camera 5 from the ball and a mirror 20 behind it: the reflected camera is 45 away.
    const back = { position: [0, 0, -20] } satisfies Space.Placement
    const mirror = Space.pass("Mirror", { mirror: { placements: [back] } })
    const Hall = Space.view({
      name: "Hall",
      view: (h) =>
        h.world.camera(looking([0, 0, 5])).children(
          h.detail.levels([
            { pictureHeight: 10, children: h.sphere },
            { pictureHeight: 30, children: h.box },
          ]),
          h.plane
            .placement(back)
            .scale(40)
            .material({ unlit: true })
            .material(copy.with({}, { feed: mirror.color })),
        ),
    })
    const film = yield* prepare(Hall)
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.details ?? [])).toEqual([
      {
        at: "things[0]",
        copies: 1,
        levels: [{ pictureHeight: 10 }, { pictureHeight: 30 }],
        chosen: "counted",
        views: [
          { drawn: [1, 0], none: 0, pictureHeight: { least: expect.closeTo(5, 9), most: expect.closeTo(5, 9) } },
          {
            pass: "Mirror",
            drawn: [0, 0],
            none: 1,
            pictureHeight: { least: expect.closeTo(45, 9), most: expect.closeTo(45, 9) },
          },
        ],
      },
    ])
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
                  { pictureHeight: 10, children: h.sphere.material({ color: "red" }) },
                  { children: [h.box, h.box.position([0, 1, 0])] },
                ]),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Ball, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things).toMatchObject([
      { position: [1, 0, 0], levels: [{ pictureHeight: 10, things: [{ color: "#FF0000" }] }, { things: [{}, {}] }] },
    ])
    for (const lamp of [
      h.pointLight.position([0, 1, 0]).style({ color: "white", intensity: 1, range: 4 }),
      h.rectAreaLight
        .position([0, 1, 0])
        .target({ local: [0, 0, 0] })
        .style({ color: "white", width: 1, height: 2 }),
    ]) {
      const Lit = Video.view({
        name: "Lit",
        view: (v) =>
          v.space(
            h.world
              .camera(lens)
              .children(h.detail.levels([{ pictureHeight: 10, children: lamp }, { children: h.box }])),
          ),
      })
      const error = yield* Effect.flip(VideoUI.prerender(Lit, {}, viewport))
      expect(error.message).toContain("place the light outside h.detail")
    }
    const Backward = Video.view({
      name: "Backward",
      view: (v) =>
        v.space(
          h.world.camera(lens).children(
            h.detail.levels([
              { pictureHeight: 30, children: h.box },
              { pictureHeight: 10, children: h.sphere },
            ]),
          ),
        ),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Backward, {}, viewport))).message).toContain(
      "list the levels finest first",
    )
  }).pipe(Effect.provide(services)),
)
