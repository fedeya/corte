import { expect, it } from "@effect/vitest"
import { Effect, Layer, Result, Schema } from "effect"
import { Deform, Film, GoogleFonts, Space, Video, VideoUI } from "corte-video"
import { Inter, google, services, skiaOver, withCache } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as Inspect from "../src/render/inspect.ts"
import * as Metrics from "../src/text/metrics.ts"

const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 3 } }
const viewport = { width: 240, height: 120 }
const score = Schema.Struct({ title: Schema.String })
const Sign = Space.view({
  name: "Sign",
  props: score,
  view: (h) => h.text.geometry({ font: Inter, depth: 0.3 }).material({ color: "red" }).children(h.props.title),
})
const City = Space.make("City", { meshes: { roof: Space.box() } })
const Buildings = City.view({
  name: "Buildings",
  props: score,
  view: (h) =>
    h.world
      .camera(camera)
      .children(
        h.mesh("roof").position([0, 1, 0]),
        h.instances
          .placements([{ position: [1, 0, 0] }, { position: [-1, 0, 0] }])
          .children(Sign(h, { props: h.props })),
      ),
})
const Skyline = Video.view({ name: "Skyline", props: score, view: (h) => h.space(Buildings(h, { props: h.props })) })

it.effect("reuses a standalone text component in a named catalog and captures its current props", () =>
  Effect.gen(function* () {
    const live = yield* VideoUI.mount(Skyline, { title: "A" }, viewport)
    for (const title of ["B", "", "A", "B"]) {
      const { scene } = yield* live.capture({ props: { title } })
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a spatial world")
      const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
      expect(world.things).toMatchObject([
        { mesh: "roof" },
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
      ),
})
const Shapes = Video.view({ name: "Shapes", view: (h) => h.space(Gallery(h, {})) })

it.effect("keeps all eight descriptions in a serializable scene with no mesh catalog", () =>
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
  const Foreign = Space.make("Foreign", { meshes: { car: Space.box() } })
  const Book = Space.make("Book", { textures: { jacket: Space.image("cover.png") } })
  Book.box.material({ texture: "jacket" })
  // @ts-expect-error A different catalog owns the car.
  City.group(Foreign.mesh("car"))
  // @ts-expect-error A catalog without meshes has no named mesh.
  Book.mesh("unknown")
  // @ts-expect-error A path is required before a tube can be placed.
  City.group(City.tube)
  // @ts-expect-error Text needs its content.
  City.group(City.text.geometry({ font: Inter }))
  // @ts-expect-error Use a font value instead of a file path.
  City.text.geometry({ font: "title.ttf" })
  // @ts-expect-error Only the plane follows a grid.
  City.sphere.deform(sheet)
  const sphere: Space.Shape = { kind: "sphere", radius: 1 }
  // @ts-expect-error The element owns the shape kind.
  City.box.geometry(sphere)
  // @ts-expect-error The ends of a closed loop cannot be capped.
  City.tube.geometry({ points: path, closed: true, caps: true })
}
void contracts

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
