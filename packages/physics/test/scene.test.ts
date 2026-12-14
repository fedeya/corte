import { expect, layer, it as test } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Film, Physics, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const now = (age: number) => Video.makeNow({ age, fps: 30, length: "3 seconds" })
const floor = h.rigidBody
  .name("floor")
  .position([0, -0.5, 0])
  .type("fixed")
  .children(h.box.geometry({ width: 20, height: 1, depth: 20 }))

layer(Layer.merge(Physics.layer, services))("Rigid bodies in a Space tree", (it) => {
  it.effect("reads named world poses and contact moments after seeking, even from a copied recording", () =>
    Effect.gen(function* () {
      const scene = h.group(
        floor,
        h.rigidBody
          .name("ball")
          .position([0, 2, 0])
          .children(h.sphere.geometry({ radius: 0.25 })),
      )
      const fall = yield* Physics.simulate({ scene, length: "3 seconds" })
      const ball = yield* Physics.follow({ ...fall }, "ball")
      expect(ball(now(3)).position[1]).toBeCloseTo(0.25, 2)
      expect(ball(now(0)).position).toEqual([0, 2, 0])
      expect(fall.contacts[0]?.between).toEqual([{ body: "floor" }, { body: "ball" }])
      const missing = yield* Effect.flip(Physics.follow(fall, "bal"))
      expect(missing).toMatchObject({ _tag: "UnknownBody", available: ["floor", "ball"] })
    }),
  )
  it.effect("uses a single moving body for two offset runners and ignores decoration with explicit colliders", () =>
    Effect.gen(function* () {
      const runners = [-1, 1].map((x) => h.group.position([x, -0.5, 0]).children(h.box.scale([0.25, 0.5, 1])))
      const body = h.rigidBody.name("sled").position([0, 3, 0])
      const automatic = body.children(runners)
      const explicit = body
        .collider([
          { kind: "box", width: 0.25, height: 0.5, position: [-1, -0.5, 0] },
          { kind: "box", width: 0.25, height: 0.5, position: [1, -0.5, 0] },
        ])
        .children(runners, h.sphere.geometry({ radius: 3 }))
      const run = (sled: Space.Content) => Physics.simulate({ scene: h.group(floor, sled), length: "3 seconds" })
      const a = yield* run(automatic)
      const b = yield* run(explicit)
      expect(a.contacts).toEqual(b.contacts)
      expect(a.contacts.filter((hit) => hit.at.flicks === a.contacts[0]?.at.flicks)).toHaveLength(1)
      const sled = yield* Physics.follow(a, "sled")
      expect(sled(now(3)).position[1]).toBeCloseTo(0.75, 2)
    }),
  )
  it.effect("moves a kinematic body in its parent's coordinates and reports world coordinates", () =>
    Effect.gen(function* () {
      const scene = h.group
        .position([2, 0, 0])
        .rotation([0, 0, 90])
        .scale(2)
        .children(
          h.rigidBody
            .type("kinematic")
            .key("driver")
            .placement((t) => ({ position: [t.age, 0, 0] }))
            .children(h.cylinder),
        )
      const run = yield* Physics.simulate({ scene, length: "2 seconds" })
      const driver = yield* Physics.follow(run, "driver")
      expect(driver(now(0.5)).position[0]).toBeCloseTo(2)
      expect(driver(now(0.5)).position[1]).toBeCloseTo(1)
      expect(driver(now(0.5)).rotation[2]).toBeCloseTo(90)
    }),
  )
  it.effect("fails with the offending body for invalid or ambiguous shapes", () =>
    Effect.gen(function* () {
      const error = (scene: Space.Content) => Effect.flip(Physics.simulate({ scene, length: "1 second" }))
      expect(yield* error(h.group(floor, floor))).toMatchObject({ _tag: "ShapeError", body: "floor" })
      expect(yield* error(h.rigidBody.name("sheet").children(h.plane))).toMatchObject({
        _tag: "ShapeError",
        body: "sheet",
      })
      expect(yield* error(h.rigidBody.name("empty").children())).toMatchObject({ _tag: "ShapeError", body: "empty" })
      const explicit = h.rigidBody.name("nested").collider({ kind: "box" })
      expect(yield* error(explicit.children(h.group(floor)))).toMatchObject({ _tag: "ShapeError", body: "nested" })
      expect(yield* error(h.rigidBody.name("outer").children(floor))).toMatchObject({
        _tag: "ShapeError",
        body: "outer",
      })
    }),
  )
  it.effect.skipIf(!spaceReady)("draws the sampled world position inside a turned, scaled parent", () =>
    Effect.gen(function* () {
      const scene = h.group
        .position([1, 0, 0])
        .rotation([0, 0, 90])
        .scale(2)
        .children(
          h.rigidBody
            .name("dot")
            .position([0.5, 0, 0])
            .velocity([-1, 0, 0])
            .children(h.sphere.geometry({ radius: 0.1 }).material({ unlit: true, color: "red" })),
        )
      const sim = yield* Physics.simulate({ scene, length: "2 seconds", gravity: [0, 0, 0] })
      const shot = Video.view({
        name: "Watch",
        reads: { time: Video.Time },
        view: (v) =>
          v.space(
            h.world
              .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
              .environment({ background: "black" })
              .children(Physics.at(sim, v.reads.time)),
          ),
      })
      const film = yield* Film.prepare(
        Film.make({
          video: { width: 96, height: 96, fps: 30 },
          defaultFont: Inter,
          timeline: () => Film.shot(shot, { length: "2 seconds" }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      const draw = (frame: number) => film.sceneAt(Film.FrameIndex.make(frame)).pipe(Effect.flatMap(look))
      expect((yield* draw(30)).at(48, 24)).toEqual([255, 0, 0])
      expect((yield* draw(0)).at(72, 24)).toEqual([255, 0, 0])
    }),
  )
})

test("distinguishes drawing a scene from sampling raw poses at compile time", () => {
  const body = h.rigidBody.type("fixed")
  // @ts-expect-error only dynamic bodies can be thrown
  expect(body.velocity).toBeDefined()
  // @ts-expect-error a driven body needs its placement
  expect(h.rigidBody.type("kinematic").children).toBeDefined()
  // @ts-expect-error a falling body needs a solid
  h.rigidBody.collider({ kind: "surface", mesh: Space.box() })
  // @ts-expect-error an empty collider list has no shape
  h.rigidBody.collider([])
  const ambiguous = { scene: floor, bodies: {}, length: "2 seconds" } as const
  // @ts-expect-error a simulation has a single source
  expect(Physics.simulate(ambiguous)).toBeDefined()
  expect(floor).toBeDefined()
})
