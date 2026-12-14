import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const product = Space.layer("Product")
const h = Space.tags
const video = { width: 96, height: 96, fps: 24 }
const params = Schema.Struct({})
const prepare = (world: Space.Picture) => {
  const Shot = Video.view({ name: "CameraEffects", view: (v) => v.space(world) })
  return Film.prepare(Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Shot, { length: "1 second" }) }))
}

const subjectInput = Space.input.layer("subject")
const labelInput = Space.input.picture("label", { read: "color" })
const reveal = Space.post("Reveal", {
  params: Schema.Struct({ distance: Schema.Finite }),
  wgsl: Space.wgsl`let uv = input.screenUV;
    let z = depthAt(uv);
    let label = ${labelInput.sample}(uv);
    if (!z.hit || z.distance > params.distance) {
      pixel = label;
    } else {
      pixel = vec4f(${subjectInput.sample}(uv), abs(normalAt(uv).z), 0, 1);
    }`,
})
const swap = Space.post("Swap", { params, wgsl: Space.wgsl`pixel = colorAt(input.screenUV).bgra;` })

it.effect.skipIf(!spaceReady)(
  "occludes a drawing, chains main-camera effects and reproduces a frame after seeking",
  () =>
    Effect.gen(function* () {
      for (const antialias of [true, false]) {
        const Stage = Space.view({
          name: "Stage",
          reads: { time: Video.Time },
          slots: ["title"],
          view: (s) =>
            s.world
              .camera(camera)
              .environment({ antialias })
              .post(
                reveal.with({
                  distance: 6,
                  subject: product,
                  label: Video.texture({ width: 8, height: 8 }, s.slots.title),
                }),
              )
              .children(s.plane.position([s.reads.time.age * 2, 0, 0]).material({ layer: product }))
              .post([false, swap.with()], undefined),
        })
        const Shot = Video.view({
          name: "Shot",
          view: (v) =>
            v.space(Stage(v, { slots: { title: v.rect.geometry({ width: 8, height: 8 }).style({ fill: "blue" }) } })),
        })
        const film = yield* Film.prepare(
          Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Shot, { length: "1 second" }) }),
        )
        const { look } = yield* skiaOver(film.assets)
        const draw = Effect.fnUntraced(function* (index: number) {
          const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(index))
          expect(layout.flatMap((n) => n.shaders ?? [])).toMatchObject([
            {
              name: "Reveal",
              at: "post[0]",
              params: { distance: 6 },
              camera: { subject: "Product" },
              data: { label: { kind: "picture", picture: "drawing/0" } },
            },
            { name: "Swap", at: "post[1]" },
          ])
          expect(layout.flatMap((n) => n.passes ?? [])).toEqual([])
          return yield* look(scene)
        })
        const moved = yield* draw(12)
        expect(moved.at(48, 48)).toEqual([255, 0, 0])
        expect(moved.at(72, 48)).toEqual([0, 255, 255])
        expect((yield* draw(0)).at(48, 48)).toEqual([0, 255, 255])
        expect((yield* draw(12)).pixels).toEqual(moved.pixels)
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("picks the nearer surface's normal and depth together at a multisampled edge", () =>
  Effect.gen(function* () {
    const surface = Space.post("Surface", {
      params,
      wgsl: Space.wgsl`let z = depthAt(input.screenUV);
        let tilted = abs(normalAt(input.screenUV).y) > 0.5;
        pixel = vec4f(select(0.0, 1.0, tilted), select(0.0, 1.0, z.hit && z.distance < 4.5), 0, 1);`,
    })
    // Both edges of the tilted plane split pixels so the nearest sample changes sides.
    const halfPixel = 4 / video.width / 2
    const film = yield* prepare(
      h.world
        .camera(camera)
        .environment({ antialias: true })
        .children(
          h.plane.geometry({ width: 3, height: 2 }),
          h.plane.geometry({ width: 1, height: 1 }).rotation([45, 0, 0]).position([halfPixel, 0, 1]),
        )
        .post(surface.with()),
    )
    const { look } = yield* skiaOver(film.assets)
    const shot = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(shot.at(35, 48)).toEqual([0, 0, 0])
    expect(shot.at(36, 48)).toEqual([255, 255, 0])
    expect(shot.at(60, 48)).toEqual([255, 255, 0])
    expect(shot.at(61, 48)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("distinguishes zero depth from empty space and runs without geometry", () =>
  Effect.gen(function* () {
    const hit = Space.post("Zero", {
      params,
      wgsl: Space.wgsl`let z = depthAt(input.screenUV);
      pixel = vec4f(select(0.0, 1.0, z.hit), select(0.0, 1.0, z.distance == 0.0), 0, 1);`,
    })
    for (const present of [true, false]) {
      const film = yield* prepare(
        h.world
          .camera(camera)
          .post(hit.with())
          .children(present && h.plane.position([0, 0, 5])),
      )
      const { look } = yield* skiaOver(film.assets)
      const shot = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      expect(shot.at(48, 48)).toEqual(present ? [255, 255, 0] : [0, 255, 0])
      expect(shot.at(8, 8)).toEqual([0, 255, 0])
    }
  }).pipe(Effect.provide(services)),
)

const heroInput = Space.input.layer("hero")
const zInput = Space.input.pass("z", "depth")
const sideInput = Space.input.pass("side", "color")
const otherInput = Space.input.pass("other", "color")
it.effect.skipIf(!spaceReady)("samples two independent cameras without making them readers of one another", () =>
  Effect.gen(function* () {
    const side = Space.pass("Side", { camera: { ...camera, position: [0, 0, 70_000] } })
    const other = Space.pass("Other", { exclude: [product] })
    const relay = Space.post("Relay", {
      params,
      wgsl: Space.wgsl`let uv = input.screenUV;
        pixel = vec4f(${heroInput.sample}(uv) * ${sideInput.sample}(uv).r, ${zInput.sample}(uv).a, ${otherInput.sample}(uv).b, 1);`,
    })
    const film = yield* prepare(
      h.world
        .camera({ ...camera, projection: { kind: "perspective", fov: 40 } })
        .environment({ background: "blue" })
        .children(h.box.material({ layer: product, color: "red", unlit: true }))
        .post(relay.with({ hero: product, z: side.depth, side: side.color, other: other.color })),
    )
    const { layout, scene } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.passes ?? [])).toMatchObject([
      { name: "Side", outputs: ["color", "depth"], readers: ["post[0]"] },
      { name: "Other", outputs: ["color"], readers: ["post[0]"] },
    ])
    const frame = yield* (yield* skiaOver(film.assets)).look(scene)
    expect(frame.at(48, 48)).toEqual([255, 255, 255])
    expect(frame.at(8, 8)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports a post error at the author's line", () =>
  Effect.gen(function* () {
    const bad = Space.post("Broken", {
      params,
      wgsl: Space.wgsl`let uv = input.screenUV;
pixel = missing(uv);`,
    })
    const error = yield* Effect.flip(
      Effect.gen(function* () {
        const film = yield* prepare(h.world.camera(camera).post(bad.with()).children(h.box))
        yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      }),
    )
    expect(error.message).toContain("Broken post line 2")
  }).pipe(Effect.provide(services)),
)

const pictureInput = Space.input.pass("picture", "color")
it.effect("a surface mirror needs an explicit plane on a post effect", () =>
  Effect.gen(function* () {
    const mirror = Space.pass("Mirror", { mirror: "surface" })
    const stamp = Space.post("Stamp", { params, wgsl: Space.wgsl`pixel = ${pictureInput.sample}(input.screenUV);` })
    const Shot = Video.view({
      name: "Mirror",
      view: (v) => v.space(h.world.camera(camera).post(stamp.with({ picture: mirror.color }))),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Shot, {}, video))).message).toContain("explicit plane")
  }).pipe(Effect.provide(services)),
)

const foregroundInput = Space.input.layer("foreground")
it.effect.skipIf(!spaceReady)("keeps layer numbers when a perspective shot reuses its instance rows", () =>
  Effect.gen(function* () {
    const solo = Space.post("Solo", {
      params,
      wgsl: Space.wgsl`pixel = vec4f(${foregroundInput.sample}(input.screenUV),pixel.a,0,1);`,
    })
    const film = yield* prepare(
      h.world
        .camera({ ...camera, projection: { kind: "perspective", fov: 40 } })
        .children(
          h.plane.position([-1, 0, 0]).material({ layer: Space.layer("First") }),
          h.box.material({ layer: product }),
        )
        .post(solo.with({ foreground: product })),
    )
    const { look } = yield* skiaOver(film.assets)
    for (const index of [0, 2, 1]) {
      const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))
      expect(image.at(48, 48)).toEqual([255, 255, 0])
      expect(image.at(22, 48)).toEqual([0, 255, 0])
      expect(image.at(10, 10)).toEqual([0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

const logoInput = Space.input.picture("logo", { read: "color" })
export const checkPostBindings = (name: string) => {
  const hero = product
  const unnamed = Space.input.picture(name, { read: "color" })
  // @ts-expect-error A name the types can't see can't be checked.
  Space.post("Wide", { wgsl: Space.wgsl`pixel = ${unnamed.sample}(input.screenUV);` }).with({})
  const heroColor = Space.input.pass("hero", "color")
  const Role = Space.post("Role", {
    wgsl: Space.wgsl`pixel = ${heroColor.sample}(input.screenUV) * ${heroInput.sample}(input.screenUV);`,
  })
  // @ts-expect-error One name is one input: a layer and a pass color can't share it.
  Role.with({ hero })
  const world = Space.tags.world.camera(camera)
  const mixed = Space.post("Mixed", {
    wgsl: Space.wgsl`pixel = ${logoInput.sample}(input.screenUV) * ${heroInput.sample}(input.screenUV);`,
  })
  const texture = { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) }
  world.post(mixed.with({ hero, logo: texture }))
  // @ts-expect-error A picture cannot supply a mask.
  mixed.with({ hero: texture, logo: texture })
  const env = { antialias: true, post: [] }
  // @ts-expect-error A decoded shader cannot enter the film as an environment.
  world.environment(env)
  // @ts-expect-error A surface shader cannot run on the whole image.
  world.post(Space.shader("Flat", { params, surface: Space.wgsl`` }).with())
  // @ts-expect-error A post effect cannot be used as a material.
  Space.tags.plane.material(mixed.with({ hero, logo: texture }))
}
