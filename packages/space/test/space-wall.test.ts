import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Deform, Film, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"

const camera: Space.Camera = { position: [0, 3, 4], projection: { kind: "orthographic", height: 3 } }
const viewport = { width: 128, height: 128 }
const geometry = {
  profile: [
    [0, 0],
    [0.7, 0],
    [0.8, 0.6],
  ],
  segments: 24,
} as const
const wall = { thickness: 0.14, names: { back: "Inside", rim: "Lip" } } as const
const paint = { Inside: { color: "#00ff00" }, Lip: { color: "#ff0000" } }
const h = Space.tags
const cup = h.lathe.wall(wall).geometry(geometry).material({ unlit: true }).materials(paint)
const board = h.plane.wall({ thickness: 0.1, side: "center" })

it.effect("keeps a wall and its paints in the scene, and removes them together without mutating the original", () =>
  Effect.gen(function* () {
    const Study = Video.view({
      name: "Study",
      view: (v) => v.space(h.world.camera(camera).children(cup.wall(undefined), cup, board)),
    })
    const { scene } = yield* VideoUI.prerender(Study, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a spatial world")
    const world = yield* Schema.decodeEffect(Schema.fromJsonString(Space.World))(JSON.stringify(screen.params))
    expect(world.things[0]).not.toHaveProperty("mesh.wall")
    expect(world.things[0]).not.toHaveProperty("materials")
    expect(world.things[1]).toMatchObject({ mesh: { kind: "lathe", wall }, materials: { Lip: { color: "#ff0000" } } })
    const entry = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    expect(entry?.shapes).toMatchObject([
      { kind: "lathe" },
      { kind: "lathe", wall },
      { kind: "plane", wall: { side: "center", thickness: 0.1 } },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "renders a moving wall like the explicit mesh, including the inside and rim, in any order",
  () =>
    Effect.gen(function* () {
      const sample = (raw: boolean) => {
        const Study = Space.view({
          name: "Cup",
          reads: { time: Video.Time },
          view: (v) => {
            const options = { ...wall, thickness: wall.thickness + v.reads.time.age * 0.2 }
            const part = raw
              ? v
                  .mesh(Result.getOrThrow(Space.thicken(Space.lathe(geometry), options)))
                  .material({ unlit: true })
                  .materials(paint)
              : cup.wall(options)
            return v.world.camera(camera).children(part)
          },
        })
        return Film.prepare(
          Film.make({
            video: { ...viewport, fps: 24 },
            defaultFont: Inter,
            timeline: () =>
              Film.shot(Video.view({ name: "Study", view: (v) => v.space(Study(v, {})) }), { length: "1 second" }),
          }),
        )
      }
      const tree = yield* sample(false)
      const reference = yield* sample(true)
      const { look } = yield* skiaOver(tree.assets)
      const { look: compare } = yield* skiaOver(reference.assets)
      const frames = []
      for (const index of [12, 0, 18, 12]) {
        const at = Film.FrameIndex.make(index)
        const { pixels } = yield* look(yield* tree.sceneAt(at))
        const expected = yield* compare(yield* reference.sceneAt(at))
        expect(pixels).toEqual(expected.pixels)
        expect(pixels.some((r, i) => i % 4 === 0 && r > 200 && pixels[i + 1] === 0)).toBe(true)
        expect(pixels.some((g, i) => i % 4 === 1 && g > 200 && pixels[i - 1] === 0)).toBe(true)
        frames.push(pixels)
      }
      expect(frames[0]).not.toEqual(frames[1])
      expect(frames[0]).toEqual(frames[3])
    }).pipe(Effect.provide(services)),
)

it.effect("reports an impossible wall at the offending shape", () =>
  Effect.gen(function* () {
    const Study = Video.view({
      name: "Impossible",
      view: (v) => v.space(h.world.camera(camera).children(h.sphere.geometry({ radius: 0.5 }).wall({ thickness: 1 }))),
    })
    const { scene } = yield* VideoUI.prerender(Study, {}, viewport)
    const entry = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    expect(entry?.poseIssues?.[0]?.message).toMatch(/things\[0\].*Space.thicken.*fits/)
  }).pipe(Effect.provide(services)),
)

it("requires positive finite thickness and a shape that can carry a wall", () => {
  for (const thickness of [0, -1, Infinity, Number.NaN]) {
    expect(Schema.is(Space.Shape)({ kind: "plane", wall: { thickness } })).toBe(false)
  }
  expect(Schema.is(Space.Thing)({ mesh: { kind: "plane", wall }, reflections: "mirror" })).toBe(false)
  expect(Schema.is(Space.Thing)({ mesh: { kind: "lathe", ...geometry }, materials: paint })).toBe(false)
})

function contracts(field: Deform.Call) {
  h.plane.deform(field).wall(wall).wall(undefined)
  h.plane.wall(wall).deform(field).wall(undefined)
  // @ts-expect-error a walled plane cannot be a mirror, even on the lip
  h.plane.wall(wall).materials({ Lip: { reflections: "mirror" } })
  // @ts-expect-error names are checked
  cup.materials({ Lipp: { color: "red" } })
  // @ts-expect-error a replacement must keep the named surfaces that were painted
  cup.wall({ thickness: 0.03 })
  // @ts-expect-error misspelled side
  h.plane.wall({ thickness: 0.03, sied: "center" })
  // @ts-expect-error misspelled back
  h.plane.wall({ thickness: 0.03, names: { rim: "Lip", bck: "Inner" } })
  // @ts-expect-error a wall does not supply the missing geometry
  h.group.children(h.loft.wall(wall))
  // @ts-expect-error camera-facing cards have no fixed back
  const card: keyof typeof h.sprite = "wall"
  void card
  // @ts-expect-error a shell is not a flat mirror
  board.reflections("mirror")
  // @ts-expect-error a mirror must stay flat
  h.plane.reflections("mirror").wall(wall)
  const grid = Result.getOrThrow(Deform.grid({ columns: 1, rows: 1 }, () => ({ across: 0, down: 0, depth: 0 })))
  // @ts-expect-error a shell is not a deformation grid
  board.deform(grid)
  // @ts-expect-error a deformation grid must stay a single sheet
  h.plane.deform(grid).wall(wall)
  // @ts-expect-error wall has its own setter
  h.lathe.geometry({ ...geometry, wall })
}
void contracts
