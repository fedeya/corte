import { expect, it } from "@effect/vitest"
import { Effect, Layer, Result, Schema } from "effect"
import { Assets, Deform, Film, GoogleFonts, Space, Video, VideoUI } from "corte-video"
import { Inter, google, services, skiaOver, withCache } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"

const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 3 } }
const viewport = { width: 240, height: 120 }
const score = Schema.Struct({ title: Schema.String })
const Sign = Space.view({
  name: "Sign",
  props: score,
  view: (h) => h.text.geometry({ font: Inter, depth: 0.3 }).material({ color: "red" }).children(h.props.title),
})
const roof = Space.box()
const Buildings = Space.view({
  name: "Buildings",
  props: score,
  view: (h) =>
    h.world
      .camera(camera)
      .children(
        h.mesh(roof).position([0, 1, 0]),
        h.instances
          .placements([{ position: [1, 0, 0] }, { position: [-1, 0, 0] }])
          .children(Sign(h, { props: h.props })),
      ),
})
const Skyline = Video.view({ name: "Skyline", props: score, view: (h) => h.space(Buildings(h, { props: h.props })) })

it.effect("reuses a standalone text component beside a shared mesh and captures its current props", () =>
  Effect.gen(function* () {
    const live = yield* VideoUI.mount(Skyline, { title: "A" }, viewport)
    for (const title of ["B", "", "A", "B"]) {
      const { scene } = yield* live.capture({ props: { title } })
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a spatial world")
      const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
      expect(world.things).toMatchObject([
        { mesh: expect.stringMatching(/^mesh\//) },
        {
          things:
            title === ""
              ? []
              : [{ mesh: { kind: "text", font: Inter.name, depth: 0.3, text: title }, color: "#FF0000" }],
        },
      ])
      const entry = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
      if (title) {
        expect(entry?.shapes).toMatchObject([{ at: "things[1].things[0]", kind: "text", text: title, copies: 2 }])
      } else expect(entry?.shapes).toBeUndefined()
    }
  }).pipe(Effect.provide(services)),
)

const plaque = (h: Space.H): Space.Content => h.box.geometry({ width: 2 }).shadow(false)
const path: ReadonlyArray<Space.Vec3> = [
  [0, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
]
const section: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.5, 1],
  [1, 0],
]
const ring = (height: number, radius: number): ReadonlyArray<Space.Vec3> =>
  Array.from({ length: 12 }, (_, i) => {
    const angle = (i / 12) * Math.PI * 2
    return [radius * Math.cos(angle), height, radius * Math.sin(angle)] as const
  })
const sheet = Result.getOrThrow(Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u, down: v, depth: 0 })))
const Gallery = Space.view({
  name: "Gallery",
  view: (h) =>
    h.world
      .camera(camera)
      .children(
        plaque(h),
        h.plane.geometry({ resolution: Deform.Resolution.make({ columns: 1, rows: 1 }) }).deform(sheet),
        h.sphere.geometry({ radius: 0.3 }),
        h.cylinder,
        h.lathe.geometry({ profile: section }),
        h.extrude.geometry({ shape: section }),
        h.tube.geometry({ points: path, caps: false }).geometry({ points: path, closed: true }),
        h.sweep.geometry({ points: path, shape: section }),
        h.loft.geometry({ sections: [ring(0, 0.5), ring(0.5, 0.3), ring(1, 0)] }),
      ),
})
const Shapes = Video.view({ name: "Shapes", view: (h) => h.space(Gallery(h, {})) })

it.effect("keeps all nine descriptions in a serializable scene with no mesh catalog", () =>
  Effect.gen(function* () {
    const { scene } = yield* VideoUI.prerender(Shapes, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected shapes")
    const world = yield* Schema.decodeEffect(Schema.fromJsonString(Space.World))(JSON.stringify(screen.params))
    expect(world.things.map((t) => "mesh" in t && typeof t.mesh !== "string" && t.mesh.kind)).toEqual([
      "box",
      "plane",
      "sphere",
      "cylinder",
      "lathe",
      "extrude",
      "tube",
      "sweep",
      "loft",
    ])
    expect(world.things[6]).toMatchObject({ mesh: { closed: true } })
    expect(world.things[6]).not.toHaveProperty("mesh.caps")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("renders every inline primitive and a plane grid on the real device", () =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(
      Film.make({
        video: { ...viewport, fps: 24 },
        defaultFont: Inter,
        timeline: () => Film.shot(Shapes, { length: "1 second" }),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const { pixels } = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(pixels.some((channel) => channel > 0)).toBe(true)
  }).pipe(Effect.provide(services)),
)

// A palm-like loft whose sections are a function of the time alone, described in the tree.
const Wave = Space.view({
  name: "Wave",
  reads: { time: Video.Time },
  view: (h) => {
    const age = h.reads.time.age
    return h.world
      .camera({ position: [0, 1, 4], projection: { kind: "orthographic", height: 3 } })
      .children(
        h.loft
          .geometry({
            sections: Array.from({ length: 8 }, (_, index) =>
              ring(index / 4 - 1, 0.3 + 0.2 * Math.sin(age * 3 + index)).map(
                ([x, y, z]) => [x, y + 0.4 * x * Math.sin(age * 2), z] as const,
              ),
            ),
          })
          .material({ color: "#d08a5b", roughness: 0.3 }),
      )
  },
})

it.effect.skipIf(!spaceReady)("draws an animated loft the same alone, in order and out of order", () =>
  Effect.gen(function* () {
    const make = () =>
      Film.prepare(
        Film.make({
          video: { ...viewport, fps: 24 },
          defaultFont: Inter,
          timeline: () =>
            Film.shot(Video.view({ name: "Waves", view: (h) => h.space(Wave(h, {})) }), { length: "1 second" }),
        }),
      )
    const pixels = Effect.fnUntraced(function* (film: Effect.Success<ReturnType<typeof make>>, at: number) {
      const { look } = yield* skiaOver(film.assets)
      return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(at)))).pixels
    })
    const alone = yield* pixels(yield* make(), 12)
    const film = yield* make()
    const seen = []
    for (const at of [20, 0, 12, 5, 12]) seen.push({ at, pixels: yield* pixels(film, at) })
    for (const { at, pixels: drawn } of seen) if (at === 12) expect(drawn).toEqual(alone)
    expect(seen[0]?.pixels).not.toEqual(alone)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("loads one Google face for 2D and 3D, revises the string and seeks back", () =>
  withCache(
    Effect.gen(function* () {
      const font = GoogleFonts.Bungee()
      const Board = Space.view({
        name: "Board",
        reads: { time: Video.Time },
        view: (h) =>
          h.world.camera(camera).children(
            h.text
              .geometry({ font })
              .material({ unlit: true })
              .children(h.reads.time.age === 0 ? "I" : "OO"),
          ),
      })
      const Game = Video.view({
        name: "Game",
        view: (h) => h.group(h.space(Board(h, {})), h.label.style({ font }).children("score")),
      })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...viewport, fps: 10 },
          defaultFont: Inter,
          timeline: () => Film.shot(Game, { length: "1 second" }),
        }),
      )
      const { look } = yield* skiaOver(film.assets)
      const frame = Effect.fnUntraced(function* (at: number) {
        const scene = yield* film.sceneAt(Film.FrameIndex.make(at))
        return (yield* look(scene)).pixels
      })
      const later = yield* frame(4)
      const first = yield* frame(0)
      expect(later).not.toEqual(first)
      expect(yield* frame(4)).toEqual(later)
      expect(film.assets.files.map((f) => f.name)).toEqual([Inter.name, font.name])
    }),
  ).pipe(
    Effect.provide(
      Layer.merge(
        services,
        google({ "Bungee 400": new URL("../../../examples/turbina/assets/fonts/Bungee-Regular.ttf", import.meta.url) }),
      ),
    ),
  ),
)

function contracts() {
  const jacket = Assets.image("Cover", "cover.png")
  Space.tags.box.material({ texture: jacket })
  // @ts-expect-error A mesh needs a model value.
  Space.tags.mesh("unknown")
  // @ts-expect-error A path is required before a tube can be placed.
  Space.tags.group(Space.tags.tube)
  // @ts-expect-error Text needs its content.
  Space.tags.group(Space.tags.text.geometry({ font: Inter }))
  // @ts-expect-error Use a font value instead of a file path.
  Space.tags.text.geometry({ font: "title.ttf" })
  // @ts-expect-error Only the plane follows a grid.
  Space.tags.sphere.deform(sheet)
  const sphere: Space.Shape = { kind: "sphere", radius: 1 }
  // @ts-expect-error The element owns the shape kind.
  Space.tags.box.geometry(sphere)
  // @ts-expect-error The ends of a closed loop cannot be capped.
  Space.tags.tube.geometry({ points: path, closed: true, caps: true })
  // @ts-expect-error A closed loft has no ends to cap.
  Space.tags.loft.geometry({ sections: [ring(0, 1), ring(1, 1), ring(2, 1)], closed: true, caps: true })
  // @ts-expect-error A loft takes loops of 3D points.
  Space.tags.loft.geometry({ sections: [section, section] })
}
void contracts

it("refuses a loft whose sections don't correspond, saying what to change, before drawing", () => {
  const sections = [0, 1, 2].map((y) => ring(y + 1_000_000, 0.0005))
  expect(Schema.is(Space.Shape)({ kind: "loft", sections })).toBe(true)
  expect(Schema.is(Space.Shape)({ kind: "loft", sections: [ring(0, 0), ring(1, 0)] })).toBe(false)
  const mismatched = { kind: "loft", sections: [ring(0, 1), ring(1, 1).slice(1)] }
  expect(Schema.is(Space.Shape)(mismatched)).toBe(false)
  const failure = Schema.decodeUnknownResult(Space.Shape)(mismatched)
  expect(Result.isFailure(failure) && String(failure.failure)).toContain(
    "sections[1] has 11 points and sections[0] has 12. Point i of each section joins point i of the next",
  )
  expect(Schema.is(Space.Shape)({ kind: "loft", sections: [ring(0, 1), [...ring(1, 1)].reverse()] })).toBe(false)
  expect(Schema.is(Space.Shape)({ kind: "loft", sections: [ring(0, 1), ring(1, 0), ring(2, 1)] })).toBe(false)
})

it("checks shape-specific capabilities and rejects excessive subdivisions before drawing", () => {
  expect(Schema.is(Space.Shape)({ kind: "sphere", segments: 4096, rings: 4096 })).toBe(false)
  expect(Schema.is(Space.Shape)({ kind: "tube", points: path, closed: true, caps: true })).toBe(false)
  // @ts-expect-error A procedural shape cannot play a rigged clip.
  const clip: Space.Thing = { mesh: { kind: "box" }, animation: { clip: "wave", time: 1 }, color: "red" }
  // @ts-expect-error A sphere has no grid coordinates.
  const warped: Space.Thing = { mesh: { kind: "sphere" }, deformation: sheet, color: "red" }
  expect(Schema.is(Space.Thing)(clip)).toBe(false)
  expect(Schema.is(Space.Thing)(warped)).toBe(false)
})
