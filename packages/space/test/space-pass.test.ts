import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const product = Space.layer("Product")
const copy = Space.shader("Copy", {
  params: Schema.Struct({}),
  inputs: { feed: "passColor" },
  surface: "surface.color=sample_feed(input.screenUV).rgb;",
})
const panel = Space.tags.plane.geometry({ width: 4, height: 4 }).material({ unlit: true })
export const checkBindings = () => {
  const pass = Space.pass("Monitor")
  const paint = copy.with({}, { feed: pass.color })
  panel.material({ ...paint, layer: product })
  // @ts-expect-error A custom shader and a mirror would both own the surface program.
  panel.material(paint).reflections("mirror")
  // @ts-expect-error A mirror already has a surface program.
  panel.reflections("mirror").material(paint)
  panel.material(paint).material({ shader: null }).reflections("mirror")
  const { program, params, maxDisplacement, issue } = paint.shader
  // @ts-expect-error A reconstructed call bypasses the shader's channel check.
  panel.material({ shader: { program, params, maxDisplacement, issue, bindings: { feed: pass.depth } } })
}

const prepare = (world: Space.Picture) => {
  const Shot = Video.view({ name: "Passes", view: (h) => h.space(world) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
it.effect.skipIf(!spaceReady)("shares a single view for straight color, axial depth, normal and a visible layer", () =>
  Effect.gen(function* () {
    const shot = Space.pass("Shot")
    const read = Space.shader("Read", {
      params: Schema.Struct({}),
      inputs: { c: "passColor", z: "passDepth", n: "passNormal", id: "passMask" },
      surface: `let uv = input.screenUV;
 let depth = sample_z(uv);
 surface.color=vec3f(sample_c(uv).r * sample_id(uv).r, select(0.0,1.0,abs(depth.r-5.0)<0.01), abs(sample_n(uv).z));`,
    })
    for (const antialias of [false, true]) {
      const world = Space.tags.world
        .camera(camera)
        .environment({ antialias })
        .children(
          Space.tags.plane.material({ layer: product, unlit: true, color: "red" }),
          panel
            .position([0, 0, 1])
            .material(read.with({}, { c: shot.color, z: shot.depth, n: shot.normal, id: shot.mask(product) })),
        )
      const film = yield* prepare(world)
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const frame = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(frame.at(48, 48)).toEqual([255, 255, 255])
      expect(frame.at(12, 48)).toEqual([0, 0, 0])
      expect(layout.flatMap((n) => n.passes ?? [])).toMatchObject([
        { name: "Shot", outputs: ["color", "depth", "normal", "mask(Product)"], readers: ["things[1]"] },
      ])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reflects a moving product and clips geometry on the other side of the mirror", () =>
  Effect.gen(function* () {
    const floor = { rotation: [-90, 0, 0] } satisfies Space.Placement
    const reflected = Space.pass("Floor", { mirror: { placements: [floor] } })
    const Stage = Space.view({
      name: "Moving",
      reads: { time: Video.Time },
      view: (h) => {
        const x = h.reads.time.age * 2 - 0.5
        return h.world.camera({ ...camera, position: [0, 4, 4] }).children(
          h.box
            .position([x, 1, 0])
            .geometry({ width: 0.5, height: 0.5, depth: 0.5 })
            .material({ unlit: true, color: "red" }),
          h.box.position([x, -0.75, 1.75]).material({ unlit: true, color: "blue" }),
          h.plane
            .geometry({ width: 10, height: 10 })
            .placement(floor)
            .material({ unlit: true })
            .material(copy.with({}, { feed: reflected.color })),
        )
      },
    })
    const Shot = Video.view({ name: "Mirror", view: (h) => h.space(Stage(h, {})) })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = (index: number) => film.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
    const later = yield* draw(12)
    const first = yield* draw(0)
    expect(first.at(36, 31)).toEqual([255, 0, 0])
    expect(first.at(36, 65)).toEqual([255, 0, 0])
    expect(first.at(60, 65)).toEqual([0, 0, 0])
    expect(later.at(60, 65)).toEqual([255, 0, 0])
    expect((yield* draw(12)).pixels).toEqual(later.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("follows a tilted mirror through animated parent transforms and shutter samples", () =>
  Effect.gen(function* () {
    const mirror = Space.pass("Tilt", { mirror: "surface" })
    const Stage = Space.view({
      name: "TiltStage",
      reads: { time: Video.Time },
      view: (h) => {
        const height = h.reads.time.age
        return h.world.camera({ ...camera, position: [0, 4, 4] }).children(
          h.box
            .position([0, 1, 0])
            .geometry({ width: 0.4, height: 0.4, depth: 0.4 })
            .material({ color: "red", unlit: true }),
          h
            .group(
              h
                .group(panel.rotation([-45, 0, 0]).material(copy.with({}, { feed: mirror.color })))
                .rotation([-45, 0, 0]),
            )
            .scale([-2, 2, 2])
            .position([0, height, 0]),
        )
      },
    })
    const Shot = Video.view({
      name: "MovingMirror",
      view: (h) => h.space(Stage(h, {})).shutter({ samples: 2, open: 1 }),
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 96, height: 96, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shot, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = Effect.fnUntraced(function* (index: number) {
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(index))
      const [pass] = layout.flatMap((n) => n.passes ?? [])
      expect(pass?.eye[1]).toBeCloseTo((2 * (index - 0.25)) / 24 - 4)
      return yield* look(scene)
    })
    const later = yield* draw(12)
    expect(later.at(48, 48)).toEqual([255, 0, 0])
    const early = yield* draw(6)
    expect(early.at(48, 56)).toEqual([255, 0, 0])
    expect(early.at(48, 48)).toEqual([0, 0, 0])
    expect((yield* draw(12)).pixels).toEqual(later.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shares one view per plane across nested, interleaved mirror copies", () =>
  Effect.gen(function* () {
    const mirror = Space.pass("Tiles", { mirror: "surface" })
    const tile = panel
      .geometry({ width: 1, height: 6 })
      .rotation([-90, 0, 0])
      .material(copy.with({}, { feed: mirror.color }))
    const film = yield* prepare(
      Space.tags.world.camera({ ...camera, position: [0, 4, 4] }).children(
        Space.tags.instances.placements([{ position: [0, 0.1, 0] }]).children(
          Space.tags.instances.variants({ tile, other: Space.tags.box }).placements([
            { variant: "tile", position: [-1, -0.1, 0] },
            { variant: "other", position: [10, 0, 0] },
            { variant: "tile", position: [0, 2, 0], opacity: 0 },
            { variant: "tile", position: [0, 0.4, 0] },
            { variant: "tile", position: [1, -0.1, 0] },
          ]),
        ),
        ...[-1, 0, 1].map((x) =>
          Space.tags.box
            .position([x, 1, 0])
            .geometry({ width: 0.4, height: 0.4, depth: 0.4 })
            .material({ color: "lime", unlit: true }),
        ),
      ),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const passes = layout.flatMap((n) => n.passes ?? [])
    expect(passes.map((p) => p.eye[1])).toEqual([expect.closeTo(-4), expect.closeTo(-3)])
    const image = yield* (yield* skiaOver(film.assets)).look(scene)
    for (const x of [24, 72]) expect(image.at(x, 65)).toEqual([0, 255, 0])
    expect(image.at(48, 48)).toEqual([0, 255, 0])
    expect(image.at(48, 65)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps tiles coplanar under an arbitrary common rotation", () =>
  Effect.gen(function* () {
    const mirror = Space.pass("Tiles", { mirror: "surface" })
    const tiles = Space.tags.instances
      .placements([{ position: [0, 0, 0] }, { position: [3, 1, 0] }, { position: [-2, 5, 0] }])
      .children(panel.material(copy.with({}, { feed: mirror.color })))
    const film = yield* prepare(
      Space.tags.world.camera(camera).children(Space.tags.group(tiles).rotation([31, 20, 14])),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? [])).toHaveLength(1)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports a surface mirror on a nonplanar reader in inspection and rendering", () =>
  Effect.gen(function* () {
    const mirror = Space.pass("Round", { mirror: "surface" })
    const film = yield* prepare(
      Space.tags.world.camera(camera).children(Space.tags.sphere.material(copy.with({}, { feed: mirror.color }))),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.poseIssues ?? [])[0]?.message).toContain("h.plane")
    const error = yield* Effect.flip((yield* skiaOver(film.assets)).look(scene))
    expect(error.message).toContain("h.plane")
  }).pipe(Effect.provide(services)),
)

const screens = (a: ReturnType<typeof Space.pass>, b: ReturnType<typeof Space.pass>) =>
  Space.tags.world.camera(camera).children(
    panel
      .position([0, 0, 2])
      .material({ layer: product })
      .material(copy.with({}, { feed: a.color })),
    panel.position([0, 0, 1]).material(copy.with({}, { feed: b.color })),
    panel.material({ color: "lime" }),
  )
it.effect.skipIf(!spaceReady)("orders a chain of monitors and excludes a layer to break feedback", () =>
  Effect.gen(function* () {
    const a = Space.pass("Front")
    const b = Space.pass("Rear", { exclude: [product] })
    const film = yield* prepare(screens(a, b))
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.name)).toEqual(["Rear", "Front"])
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(frame.at(48, 48)).toEqual([0, 255, 0])
  }).pipe(Effect.provide(services)),
)
it.effect.skipIf(!spaceReady)("plans only visible readers through nested batches and tinted variants", () =>
  Effect.gen(function* () {
    const front = panel.position([0, 0, 2]).material(copy.with({}, { feed: Space.pass("Front").color }))
    const rear = panel.position([0, 0, 1]).material(copy.with({}, { feed: Space.pass("Rear").color }))
    const film = yield* prepare(
      Space.tags.world
        .camera(camera)
        .children(
          Space.tags.instances.placements([{ opacity: 0 }]).children(Space.tags.group(rear)),
          Space.tags.instances
            .placements([{}, { opacity: 0 }])
            .children(
              Space.tags.instances
                .variants({ front, rear })
                .placements([
                  { variant: "rear", tint: "#ffffff00" },
                  { variant: "front" },
                  { variant: "front", opacity: 0 },
                ]),
            ),
          panel.material({ color: "lime" }),
        ),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(frame.at(48, 48)).toEqual([0, 255, 0])
    expect(layout.flatMap((n) => n.poseIssues ?? [])).toEqual([])
    expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.name)).toEqual(["Front"])
    expect(layout.flatMap((n) => n.spatialBatches ?? []).map((b) => b.copies)).toEqual([1, 2, 6])
    expect(layout.flatMap((n) => n.shaders ?? []).map((s) => s.copies)).toEqual([1])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("filters posed parts before selecting inherited and named camera inputs", () =>
  Effect.gen(function* () {
    const local = Space.plane()
    const node = (name: string, parent: number): Space.ModelNode => ({
      name,
      parent,
      translation: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    })
    const mesh: Space.Mesh = {
      ...Space.combine([
        { name: "Screen", mesh: local },
        { name: "Back", mesh: local },
      ]),
      scene: {
        nodes: [node("Stand", -1), node("Panel", 0), node("Case", -1)],
        parts: [
          { node: 1, from: 0, to: 2, local },
          { node: 2, from: 2, to: 4, local },
        ],
        clips: {},
      },
    }
    const base = Space.tags
      .mesh(mesh)
      .position([0, 0, 1])
      .material({ unlit: true })
      .material(copy.with({}, { feed: Space.pass("Rear").color }))
    const display = base.materials({ Screen: copy.with({}, { feed: Space.pass("Front").color }) })
    for (const [model, expected] of [
      [display.nodes({ Stand: { visible: false } }), ["Rear"]],
      [display.nodes({ Case: { visible: false } }), ["Front"]],
      [base.nodes({ Stand: { visible: false }, Case: { visible: false } }), []],
    ] as const) {
      const film = yield* prepare(Space.tags.world.camera(camera).children(model, panel.material({ color: "lime" })))
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const frame = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(frame.at(48, 48)).toEqual([0, 255, 0])
      expect(layout.flatMap((n) => n.poseIssues ?? [])).toEqual([])
      expect(layout.flatMap((n) => n.passes ?? []).map((p) => p.name)).toEqual(expected)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("diagnoses cycles with the whole path and conflicting pass names", () =>
  Effect.gen(function* () {
    const fail = Effect.fnUntraced(function* (other: ReturnType<typeof Space.pass>) {
      const film = yield* prepare(screens(Space.pass("Front"), other))
      const draw = yield* skiaOver(film.assets)
      yield* draw.look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    })
    expect((yield* Effect.flip(fail(Space.pass("Rear")))).message).toContain("Front → Rear → Front")
    expect(
      (yield* Effect.flip(fail(Space.pass("Front", { camera: { ...camera, position: [1, 0, 5] } })))).message,
    ).toContain("Two different views are named Front")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("uses an independent camera, clips behind it and drops an overridden pass", () =>
  Effect.gen(function* () {
    const feed = Space.pass("Side", {
      camera: { ...camera, position: [5, 0, 0] },
      clip: { point: [0, 0, 0], normal: [-1, 0, 0] },
    })
    const monitor = panel.position([0, 0, 2]).material(copy.with({}, { feed: feed.color }))
    for (const enabled of [false, true]) {
      const film = yield* prepare(
        Space.tags.world
          .camera(camera)
          .children(
            Space.tags.box.position([1, 0, 0]).material({ color: "blue", unlit: true }),
            Space.tags.box.position([-1, 0, 0]).material({ color: "red", unlit: true }),
            enabled ? monitor : monitor.material({ shader: null, color: "white" }),
          ),
      )
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      expect(layout.flatMap((n) => n.passes ?? [])).toHaveLength(enabled ? 1 : 0)
      const frame = yield* (yield* skiaOver(film.assets)).look(scene)
      expect(frame.at(48, 48)).toEqual(enabled ? [255, 0, 0] : [255, 255, 255])
    }
  }).pipe(Effect.provide(services)),
)

export const checkCameraInputs = (h: Space.H, mesh: Space.Mesh) => {
  const side = Space.pass("Side", { camera: h.scene(mesh).camera("Lens") })
  const shade = Space.shader("Overlay", {
    params: Schema.Struct({}),
    inputs: { z: "passDepth", visible: "passMask" },
    surface: "surface.color=sample_visible(input.screenUV).rgb;",
  })
  shade.with({}, { z: side.depth, visible: side.mask(product) })
  // @ts-expect-error A layer mask cannot supply distances.
  shade.with({}, { z: side.mask(product), visible: side.depth })
  // @ts-expect-error A pass color needs a pass binding.
  copy.with({}, { feed: Video.texture({ width: 8, height: 8 }, Video.tags.rect) })
  // @ts-expect-error A mirror reflects the main camera.
  Space.pass("Mixed", { camera, mirror: { placements: [] } })
  const ambiguous = { point: camera.position, normal: camera.position, placements: [] }
  // @ts-expect-error A plane has one definition, even after a spread.
  Space.pass("MixedPlane", { mirror: ambiguous })
  // @ts-expect-error Clip planes also have one definition.
  Space.pass("MixedClip", { clip: ambiguous })
  const { pass, channel, layer } = side.depth
  // @ts-expect-error Relabeling depth as color does not produce a color output.
  copy.with({}, { feed: { pass, channel, layer, role: side.color.role } })
  // @ts-expect-error An arbitrary string is not a layer.
  side.mask("Product")
  // @ts-expect-error A post-lighting block declares whether it changes coverage.
  Space.shader("Ink", { params: Schema.Struct({}), composite: { wgsl: "pixel *= 0.5;" } })
  // @ts-expect-error A cutout alone cannot read a camera pass.
  Space.shader("Shadow", { params: Schema.Struct({}), inputs: { z: "passDepth" }, cutout: "discard;" })
}

it.effect.skipIf(!spaceReady)("keeps full depth precision and identifies pixels without a solid hit", () =>
  Effect.gen(function* () {
    const shot = Space.pass("Distant", { camera: { ...camera, position: [0, 0, 70_000] } })
    const depth = Space.shader("Range", {
      params: Schema.Struct({}),
      inputs: { distance: "passDepth" },
      surface: `
  let d = sample_distance(input.screenUV);
  surface.color = vec3f(select(0.0,1.0,d.r == 70000.0),d.a,1.0-d.a);`,
    })
    const film = yield* prepare(
      Space.tags.world
        .camera(camera)
        .children(Space.tags.plane, panel.position([0, 0, 1]).material(depth.with({}, { distance: shot.depth }))),
    )
    const { look } = yield* skiaOver(film.assets)
    const frame = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(frame.at(48, 48)).toEqual([255, 255, 0])
    expect(frame.at(12, 48)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("re-sorts transparent geometry for the second camera", () =>
  Effect.gen(function* () {
    const reverse = Space.pass("Reverse", { camera: { ...camera, position: [0, 0, -5] } })
    const glass = (z: number, color: string) =>
      Space.tags.box.position([0, 0, z]).material({ color, opacity: 0.6, unlit: true })
    const film = yield* prepare(
      Space.tags.world
        .camera(camera)
        .environment({ background: "black" })
        .children(
          glass(1, "red"),
          glass(-1, "blue"),
          panel.position([0, 0, 2]).material(copy.with({}, { feed: reverse.color })),
        ),
    )
    const frame = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    const [red, , blue] = frame.at(48, 48)
    expect(blue).toBeGreaterThan(red ?? 255)
    expect(red).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "keeps depth and masks for color edits and omits blended coverage in a second camera",
  () =>
    Effect.gen(function* () {
      const shot = Space.pass("Product")
      const monitor = Space.shader("Monitor", {
        params: Schema.Struct({}),
        inputs: { z: "passDepth", id: "passMask", rgb: "passColor" },
        composite: {
          alpha: "preserve",
          wgsl: `let uv = input.screenUV;
          pixel = vec3f(sample_z(uv).a, sample_id(uv).r, sample_rgb(uv).b);`,
        },
      })
      for (const antialias of [true, false]) {
        for (const alpha of ["preserve", "blend"] as const) {
          const blue = Space.shader("Blue", {
            params: Schema.Struct({}),
            composite: { alpha, wgsl: alpha === "blend" ? "pixel = vec4f(0,0,1,1);" : "pixel = vec3f(0,0,1);" },
          })
          const film = yield* prepare(
            Space.tags.world
              .camera(camera)
              .environment({ antialias })
              .children(
                panel.material({ layer: product }).material(blue.with({})),
                panel
                  .position([0, 0, 1])
                  .material(monitor.with({}, { z: shot.depth, id: shot.mask(product), rgb: shot.color })),
              ),
          )
          const { scene } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
          const frame = yield* (yield* skiaOver(film.assets)).look(scene)
          expect(frame.at(48, 48)).toEqual(alpha === "preserve" ? [255, 255, 255] : [0, 0, 255])
        }
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("edits the full reflection on glass while preserving the view through it", () =>
  Effect.gen(function* () {
    const render = (transmission: number, wgsl?: string, opacity = 1) =>
      Effect.gen(function* () {
        const glass = Space.tags.plane.material({ color: "white", transmission, roughness: 0, opacity, coat: {} })
        const edit =
          wgsl === undefined
            ? undefined
            : Space.shader("Glass", { params: Schema.Struct({}), composite: { alpha: "preserve", wgsl } })
        const film = yield* prepare(
          Space.tags.world
            .camera(camera)
            .environment({
              sky: { kind: "gradient", zenith: "blue", horizon: "blue", ground: "blue" },
              light: { direction: [0, 0, -1], ambient: 0 },
            })
            .children(
              panel.position([0, 0, -1]).material({ color: "red" }),
              edit === undefined ? glass : glass.material(edit.with({})),
            ),
        )
        const frame = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
        return frame.at(48, 48)
      })
    expect(yield* render(1, undefined, 0)).toEqual([255, 0, 0])
    for (const strength of [0.75, 1]) {
      const original = yield* render(strength)
      const [through, , reflection = 0] = original
      expect(through).toBeGreaterThan(0)
      expect(through).toBeLessThan(255)
      expect(reflection).toBeGreaterThan(0)
      expect(yield* render(strength, "pixel *= 1.0;")).toEqual(original)
      expect(yield* render(strength, "pixel = vec3f(0.0);")).toEqual([through, 0, 0])
      expect(yield* render(strength, "pixel = pixel.rbg;")).toEqual([through, reflection, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports inherited mirrors that would replace a custom surface shader", () =>
  Effect.gen(function* () {
    const screen = panel.material(copy.with({}, { feed: Space.pass("Monitor").color }))
    const film = yield* prepare(
      Space.tags.world.camera(camera).children(Space.tags.group.reflections("mirror").children(screen)),
    )
    const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.poseIssues ?? [])[0]?.message).toContain("Space.pass")
    const error = yield* Effect.flip((yield* skiaOver(film.assets)).look(scene))
    expect(error.message).toContain("Space.pass")
  }).pipe(Effect.provide(services)),
)
