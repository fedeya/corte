import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { panel, read } from "../../../tests/fixtures/morphs.ts"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
const prepare = (scene: (age: number) => Space.Picture) => {
  const Shot = Video.view({
    name: "Attributes",
    reads: { time: Video.Time },
    view: (v) => v.space(scene(v.reads.time.age)),
  })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
const Shader = Space.shader("Bend", {
  attributes: {
    slide: { step: "instance", size: 1 },
    ink: { step: "instance", size: 3 },
    lift: { step: "vertex", size: 2 },
    mask: { step: "vertex", size: 4 },
  },
  vertex: {
    maxDisplacement: (_, { slide }) => slide.reduce((a, b) => Math.max(a, Math.abs(b)), 0) + 1,
    wgsl: Space.wgsl`vertex.position += vec3f(attributes.slide + attributes.lift.x, attributes.lift.y, 0.0);`,
  },
  cutout: Space.wgsl`if (attributes.mask.w < 0.5) { discard; }`,
  surface: Space.wgsl`surface.color = attributes.ink;`,
  composite: { alpha: "preserve", wgsl: Space.wgsl`pixel *= attributes.mask.rgb;` },
})
const plane = h.plane.material({ unlit: true })
const lift = [0, 0, 0, 0, 0, 0, 0, 0]
const mask = new Float32Array(16).fill(1)
it.effect.skipIf(!spaceReady)(
  "keeps authored rows across hidden copies, variants, nested groups and a reverse seek",
  () =>
    Effect.gen(function* () {
      const film = yield* prepare((age) => {
        const ink = new Float32Array([0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        const paint = Shader.with({ slide: [0, 0, age * 2, 0], ink, lift, mask })
        ink.fill(0)
        const batch = h.instances.variants({ drop: h.group(plane.material(paint)), other: plane }).placements([
          { variant: "drop", opacity: 0 },
          { variant: "other", position: [0, 1.5, 0] },
          { variant: "drop", position: [-1, 0, 1], opacity: 0.8 },
          { variant: "drop", position: [1, 0, 0], opacity: 0.8 },
        ])
        return world.children(h.instances.placements([{}]).children(batch))
      })
      const { look } = yield* skiaOver(film.assets)
      const draw = Effect.fnUntraced(function* (i: number) {
        const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(i))
        expect(layout.flatMap((x) => x.shaders ?? [])).toMatchObject([
          {
            name: "Bend",
            copies: 2,
            maxDisplacement: 1 + i / 12,
            attributes: [
              { name: "slide", step: "instance", count: 4, bytes: 16 },
              { name: "ink", size: 3, first: [0, 1, 0] },
              { name: "lift", count: 4 },
              { name: "mask", size: 4 },
            ],
          },
        ])
        return yield* look(scene)
      })
      const after = yield* draw(12)
      expect(after.at(48, 48)[0]).toBeGreaterThan(200)
      expect(after.at(24, 48)).toEqual([0, 0, 0])
      expect(after.at(72, 48)[2]).toBeGreaterThan(200)
      const before = yield* draw(0)
      expect(before.at(24, 48)[0]).toBeGreaterThan(200)
      expect(before.at(48, 48)).toEqual([0, 0, 0])
      expect((yield* draw(12)).pixels).toEqual(after.pixels)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "interpolates original vertex rows across material runs and updates an isolated column",
  () =>
    Effect.gen(function* () {
      const model = Space.combine([
        { name: "Left", mesh: Space.plane(), position: [-0.75, 0, 0] },
        { name: "Right", mesh: Space.plane(), position: [0.75, 0, 0] },
      ])
      const gradient = Space.shader("Gradient", {
        attributes: { weight: { step: "vertex", size: 1 } },
        surface: Space.wgsl`surface.color=vec3f(attributes.weight,0.0,1.0-attributes.weight);`,
      })
      const film = yield* prepare((age) =>
        world.children(
          h
            .mesh(model)
            .material({ unlit: true })
            .material(gradient.with({ weight: [0, 1, 0, 1, age, age, age, age] })),
        ),
      )
      const { look } = yield* skiaOver(film.assets)
      const draw = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
      const first = yield* draw(0)
      expect(first.at(21, 48)[0]).toBeLessThan(130)
      expect(first.at(38, 48)[0]).toBeGreaterThan(220)
      expect(first.at(66, 48)).toEqual([0, 0, 255])
      const half = yield* draw(12)
      expect(half.at(66, 48)).toEqual([188, 0, 188])
      expect(half.at(30, 48)).toEqual(first.at(30, 48))
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("preserves mesh rows on a reindexed skin next to a morph target", () =>
  Effect.gen(function* () {
    const { document, mesh, primitive, skin, stream, repeated } = panel()
    skin()
    const make = () => document.createAccessor().setBuffer(document.getRoot().listBuffers()[0] ?? null)
    const fixed = document
      .createPrimitive()
      .setAttribute("POSITION", stream("VEC3", [-1.6, -0.5, 0, -0.6, -0.5, 0, -1.1, 0.5, 0]))
      .setAttribute("JOINTS_0", make().setType("VEC4").setArray(new Uint8Array(12)))
      .setAttribute("WEIGHTS_0", stream("VEC4", repeated(1, 0, 0, 0).slice(0, 12)))
      .setIndices(
        make()
          .setType("SCALAR")
          .setArray(new Uint16Array([2, 0, 1])),
      )
    mesh.removePrimitive(primitive).addPrimitive(fixed).addPrimitive(primitive)
    const model = yield* read(document)
    const Paint = Space.shader("Paint", {
      attributes: { red: { step: "vertex", size: 1 } },
      surface: Space.wgsl`surface.color=vec3f(attributes.red,0.,1.-attributes.red);`,
    })
    const film = yield* prepare(() =>
      world.children(
        h
          .mesh(model)
          .material({ unlit: true })
          .material(Paint.with({ red: [1, 1, 1, 0, 0, 0, 0] })),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* film.sceneAt(Film.FrameIndex.make(0)).pipe(Effect.flatMap(look))
    expect(image.at(22, 48)).toEqual([255, 0, 0])
    expect(image.at(48, 42)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("names a bad column and the number of rows on inspection", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(plane.material(Shader.with({ slide: [1, 2], ink: [1, 0, 0], lift, mask }))),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.poseIssues ?? [])[0]?.message).toMatch(/Bend.*slide.*1 instance.*got 2/)
  }).pipe(Effect.provide(services)),
)

it.effect("checks procedural vertex counts during inspection", () =>
  Effect.gen(function* () {
    const film = yield* prepare(() =>
      world.children(plane.material(Shader.with({ slide: [1], ink: [1, 0, 0], lift: [0, 1], mask }))),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.poseIssues ?? [])[0]?.message).toMatch(/Bend.*lift.*4 vertex.*got 2/)
  }).pipe(Effect.provide(services)),
)

it("refuses nonfinite numbers, incomplete vectors and unsupported layouts", () => {
  expect(Shader.with({ slide: [Infinity], ink: [1, 0, 0], lift, mask }).shader.issue).toContain("slide")
  expect(Shader.with({ slide: [1], ink: [1, 0], lift, mask }).shader.issue).toContain("ink")
})

const imageInput = Space.input.picture("image", { read: "data" })
it.effect.skipIf(!spaceReady)("uses the same columns for a camera, shadow caster and textured fragment shader", () =>
  Effect.gen(function* () {
    const Slide = Space.shader("Slide", {
      attributes: { shift: { step: "instance", size: 1 }, keep: { step: "vertex", size: 1 } },
      vertex: {
        maxDisplacement: (_, { shift }) => Math.abs(shift[0] ?? 0),
        wgsl: Space.wgsl`vertex.position.x += attributes.shift * ${imageInput.sample}(vertex.uv).r;`,
      },
      cutout: Space.wgsl`if(attributes.keep < 0.5){discard;}`,
      surface: Space.wgsl`surface.color *= ${imageInput.sample}(input.uv).rgb;`,
    })
    const image = { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 255]) }
    const film = yield* prepare((age) =>
      world.environment({ light: { direction: [0, 1, 1], ambient: 0.12, shadow: { softness: 0.01 } } }).children(
        h.plane.geometry({ width: 4, height: 4 }).shadow(false),
        h.plane
          .position([0, 0.5, 1.25])
          .material({ color: "red" })
          .material(
            Slide.with({ image, shift: [age === 0 ? 0 : 1], keep: new Float32Array(4).fill(age > 0.6 ? 0 : 1) }),
          ),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const draw = (i: number) => film.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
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

const params = Schema.Struct({})
const ink = Space.input.list("ink", { size: 1 })
export const checkBindings = (
  other: { params: typeof params; attributes?: { weight: { step: "instance"; size: 1 } }; surface: Space.Code<never> },
  step: "instance" | "vertex",
) => {
  const surface = Space.wgsl`surface.color *= attributes.weight;`
  // @ts-expect-error The attribute layout must be known at definition time.
  Space.shader("Optional", other)
  const Dup = Space.shader("Dup", {
    surface: Space.wgsl`surface.color *= ${ink.load}(0u).x;`,
    attributes: { ink: { step: "instance", size: 1 } },
  })
  // @ts-expect-error A name cannot identify both an input and an attribute.
  Dup.with({ ink: [1] })
  // @ts-expect-error The GPU needs one fixed step mode.
  Space.shader("Vary", { params, surface, attributes: { a: { step, size: 1 } } })
  // @ts-expect-error The four declared attributes are required.
  Shader.with()
  // @ts-expect-error Unknown attribute.
  Shader.with({ slide: [1], ink: [1, 0, 0], lift, mask, extra: [2] })
  // @ts-expect-error The rows must be floats.
  Shader.with({ slide: ["red"], ink: [1, 0, 0], lift, mask })
  // @ts-expect-error Camera effects have no vertex or instance rows.
  Space.post("Post", { params, wgsl: Space.wgsl``, attributes: { x: { step: "vertex", size: 1 } } })
}

it.effect.skipIf(!spaceReady)(
  "keeps four attributes and a checked list on glass and its refracted hit under a panel",
  () =>
    Effect.gen(function* () {
      const colors = Space.input.list("colors", { size: 3 })
      const column = { step: "instance", size: 4 } as const
      const paint = Space.shader("PanelGlass", {
        attributes: { a: column, b: column, c: column, d: column },
        surface: Space.wgsl`surface.color = ${colors.load}(0u) * attributes.a.x * attributes.b.y * attributes.c.z * attributes.d.w;`,
      }).with({
        colors: Space.list([0, 1, 0], { size: 3 }),
        a: [1, 0, 0, 0],
        b: [0, 1, 0, 0],
        c: [0, 0, 1, 0],
        d: [0, 0, 0, 1],
      })
      const film = yield* prepare(() =>
        world.environment({ light: false, antialias: true }).children(
          h.rectAreaLight
            .position([0, 2, 3])
            .target({ local: [0, 0, 0] })
            .style({ width: 1, height: 1, intensity: 0.5, color: "#FFFFFF", shadow: true }),
          h.box.position([1.5, 0, 0]),
          plane.position([0, 0, -1]).shadow(false).material(paint),
          h.box
            .shadow(false)
            .material({ ior: 1, roughness: 0, volume: { absorption: { color: "#808080", distance: 1 } } })
            .material(paint),
        ),
      )
      const { look } = yield* skiaOver(film.assets)
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      const [red, green, blue] = image.at(48, 48)
      expect(red).toBe(0)
      expect(green).toBeGreaterThan(100)
      expect(green).toBeLessThan(150)
      expect(blue).toBe(0)
    }).pipe(Effect.provide(services)),
)
