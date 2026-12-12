import { spaceReady } from "../../../tests/space-support.ts"
import { source as spaceSource } from "../src/internal/space-source.ts"
import { PrepareId } from "../src/internal/sources.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Deform, Space, Video, VideoUI } from "corte-video"
import { owner } from "../src/effect-ui/space.ts"
import { fonts, services, skia } from "../../../tests/support.ts"
import * as Inspect from "../src/render/inspect.ts"

const size = { columns: 1, rows: 1 }
const sheet = Result.getOrThrow(Deform.grid(size, ({ u, v }) => ({ across: u, down: v + u * v, depth: u * v })))
const Shift = Deform.field("Shift", {
  params: Schema.Struct({ by: Schema.Finite }),
  map: ([x, y, z], { by }) => [x + by, y, z],
})
const Stage = Space.make("Cloth", {
  fields: [Shift],
  meshes: { box: Space.box(), cloth: Space.plane({ resolution: Deform.Resolution.make(size) }) },
})
const viewport = { width: 160, height: 120 }

it("samples the two rendered triangles and rejects invalid inputs", () => {
  expect(Result.getOrThrow(Deform.sample(sheet, { u: 0.5, v: 0.5 }))).toEqual({ across: 0.5, down: 0.5, depth: 0 })
  expect(Result.getOrThrow(Deform.sample(sheet, { u: 0.75, v: 0.75 }))).toEqual({
    across: 0.75,
    down: 1.25,
    depth: 0.5,
  })
  expect(Result.isFailure(Deform.sample(sheet, { u: -0.1, v: 0 }))).toBe(true)
  for (const columns of [0, 1.5, Infinity, 2 ** 31]) {
    expect(Result.isFailure(Deform.grid({ columns, rows: 1 }, () => ({ across: 0, down: 0, depth: 0 })))).toBe(true)
  }
  expect(Result.isFailure(Deform.grid(size, () => ({ across: Number.NaN, down: 0, depth: 0 })))).toBe(true)
})

it.effect("warps a group's pixels and its anchored label through the same triangle", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia()
    const Shot = Video.view({
      name: "Sheet",
      view: (h) =>
        h.group.style({ fill: "#000000" }).children(
          h.group
            .id("card")
            .geometry({ at: { x: 10, y: 10 }, width: 80, height: 40 })
            .deform(sheet)
            .children(h.rect.style({ fill: "#ff0000" })),
          h.rect
            .geometry({ at: Video.ref("card").point({ x: "75%", y: "75%" }), anchor: "center", width: 6, height: 6 })
            .style({ fill: "#00ff00" }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, viewport)
    const { at } = yield* look(scene)
    expect(at(70, 60)).toEqual([0, 255, 0])
    expect(at(80, 72)).toEqual([255, 0, 0])
    expect(at(20, 72)).toEqual([0, 0, 0])
    expect(Inspect.layout(scene, loaded.fonts, new Map()).find((item) => item.id === "card")?.box?.bottom).toBe(90)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("moves independent copies of a mesh and a drawing from rest on every seek", () =>
  Effect.gen(function* () {
    const world = Stage.world.camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 3 } })
    const { look } = yield* skia({ ...fonts, sources: [world.children()[owner]] })
    const Shot = Video.view({
      name: "Copies",
      props: Schema.Struct({ by: Schema.Finite }),
      view: (h) => {
        const shift = Shift.with({ by: h.props.by })
        return h.group.style({ fill: "#000000" }).children(
          h.space(
            world.children(
              Stage.mesh("box").material({ color: "#ff0000", unlit: true }).deform(shift),
              Stage.mesh("box")
                .material({ color: "#00ff00", unlit: true })
                .deform(Shift.with({ by: -h.props.by })),
            ),
          ),
          h.group
            .geometry({ at: { x: 60, y: 5 }, width: 40, height: 20 })
            .deform(shift, size)
            .style({ fill: "#0000ff" })
            .children(),
        )
      },
    })
    const draw = Effect.fnUntraced(function* (by: number) {
      const { scene } = yield* VideoUI.prerender(Shot, { by }, viewport)
      return yield* look(scene)
    })
    const first = yield* draw(1)
    expect(first.at(120, 60)).toEqual([255, 0, 0])
    expect(first.at(40, 60)).toEqual([0, 255, 0])
    expect(first.at(120, 15)).toEqual([0, 0, 255])
    expect((yield* draw(-1)).at(120, 60)).toEqual([0, 255, 0])
    expect((yield* draw(1)).pixels).toEqual(first.pixels)
  }).pipe(Effect.provide(services)),
)

it("samples a field in drawing coordinates and keeps failures in Result", () => {
  const grid = Result.getOrThrow(Deform.grid(size, Shift.with({ by: 0.25 })))
  expect(Result.getOrThrow(Deform.sample(grid, { u: 0.125, v: 0.5 }))).toEqual({ across: 0.375, down: 0.5, depth: 0 })
  expect(Result.isFailure(Deform.grid(size, Shift.with({ by: Infinity })))).toBe(true)
  expect(Schema.is(Deform.Grid)({ ...size, points: [] })).toBe(false)
})

it.effect("rejects a different definition with the same name in the view that uses it", () =>
  Effect.gen(function* () {
    const other = Deform.field("Shift", { params: Schema.Struct({ by: Schema.Finite }), map: (p) => p })
    const Shot = Video.view({
      name: "WrongField",
      view: (h) => h.space(Stage.world.camera(front).children(Stage.mesh("box").deform(other.with({ by: 1 })))),
    })
    const failure = yield* Effect.flip(VideoUI.prerender(Shot, {}, viewport))
    expect(failure.message).toContain("Shift")
  }).pipe(Effect.provide(services)),
)

const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 3 } }
it.effect.skipIf(!spaceReady)("preserves vertex correspondence across material splits and the plane diagonal", () =>
  Effect.gen(function* () {
    const two = Space.combine([
      { name: "left", mesh: Space.plane(), position: [-1, 0, 0] },
      { name: "right", mesh: Space.plane(), position: [1, 0, 0] },
    ])
    const Lift = Deform.field("Lift", { params: Schema.Finite, map: ([x, y, z], slope) => [x, y + slope * x, z] })
    const set = Space.make("Pieces", { meshes: { two, card: Space.plane() }, fields: [Lift] })
    const world = set.world.camera(front).children(
      set
        .mesh("two")
        .deform(Lift.with(0.5))
        .materials({ left: { unlit: true, color: "#ff0000" }, right: { unlit: true, color: "#00ff00" } }),
      set.mesh("card").deform(sheet).material({ unlit: true, color: "#0000ff" }),
    )
    const Shot = Video.view({ name: "Split", view: (h) => h.space(world) })
    const { look } = yield* skia({ ...fonts, sources: [world[owner]] })
    const { at } = yield* look((yield* VideoUI.prerender(Shot, {}, viewport)).scene)
    expect(at(40, 80)).toEqual([255, 0, 0])
    expect(at(120, 40)).toEqual([0, 255, 0])
    expect(at(96, 104)).toEqual([0, 0, 255])
    expect(at(64, 104)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("reports a collapsed field and a mismatched sheet at the offending object", () =>
  Effect.gen(function* () {
    const Flat = Deform.field("Flat", { params: Schema.Null, map: ([x, y]) => [x, y, 0] })
    const source = spaceSource("Shapes", { meshes: { plane: Space.plane() }, fields: [Flat] })
    const draw = yield* source[PrepareId]
    const mismatch = Result.getOrThrow(
      Deform.grid({ columns: 2, rows: 2 }, ({ u, v }) => ({ across: u, down: v, depth: 0 })),
    )
    for (const deformation of [{ name: "Flat", params: null }, mismatch]) {
      const error = yield* Effect.flip(
        draw.fill(
          { width: 10, height: 10, rgba: new Uint8Array(400) },
          { camera: front, things: [{ mesh: "plane", deformation, color: "#FFFFFF" }] },
        ),
      )
      expect(error.reason).toMatchObject({
        _tag: "InvalidPartError",
        field: "deformation",
        at: "things[0].deformation",
        named: "plane",
      })
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "applies a fitted field before a skinned file's clip and seeks back to the same pose",
  () =>
    Effect.gen(function* () {
      const Stretch = Deform.field("Stretch", {
        params: Schema.Finite,
        map: ([x, y, z], amount, bounds) => [x, y + amount * (y - bounds.y.lo), z],
      })
      const source = spaceSource("Walker", {
        fields: [Stretch],
        meshes: { fox: Space.file(new URL("../../../examples/turbina/assets/Fox.glb", import.meta.url), { size: 2 }) },
      })
      const draw = yield* source[PrepareId]
      const frame = Effect.fnUntraced(function* (time: number, params: number) {
        const rgba = new Uint8Array(160 * 120 * 4)
        yield* draw.fill(
          { ...viewport, rgba },
          {
            camera: { ...front, position: [4, 2, 1] },
            things: [
              {
                mesh: "fox",
                color: "#FFFFFF",
                animation: { clip: "Walk", time },
                deformation: { name: "Stretch", params },
              },
            ],
          },
        )
        return rgba
      })
      const first = yield* frame(0.18, 0.4)
      expect(first.some((v, i) => i % 4 === 3 && v > 0)).toBe(true)
      expect(first).not.toEqual(yield* frame(0, 0.4))
      expect(first).not.toEqual(yield* frame(0.18, 0))
      expect(first).toEqual(yield* frame(0.18, 0.4))
    }).pipe(Effect.provide(services)),
)

function contracts() {
  const other = Deform.field("Shift", { params: Schema.Boolean, map: (p) => p })
  // @ts-expect-error A box has no sheet coordinates.
  Stage.mesh("box").deform(sheet)
  // @ts-expect-error The field name alone cannot erase the parameter type.
  Stage.mesh("box").deform(other.with(true))
  // @ts-expect-error Plane subdivisions must have been checked.
  Space.plane({ resolution: { columns: 0, rows: 1 } })
  const blank = Space.make("NoFields", { meshes: { box: Space.box() } })
  // @ts-expect-error A field has to be in the catalog.
  blank.mesh("box").deform(Shift.with({ by: 1 }))
}
void contracts

it.effect("keeps translucent artwork continuous across a translated sheet's interior edges", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const grid = (by: number) =>
      Result.getOrThrow(Deform.grid({ columns: 4, rows: 4 }, ({ u, v }) => ({ across: u + by, down: v, depth: 0 })))
    const frame = Effect.fnUntraced(function* (warp?: Deform.Grid) {
      const Card = Video.view({
        name: "Translucent",
        view: (h) => {
          const card = h.group.geometry({ width: 64, height: 64, at: { x: 8, y: 8 } })
          return (warp === undefined ? card : card.deform(warp)).children(
            h.rect.geometry({ width: 32, height: 64 }).style({ fill: "#ff000080" }),
            h.rect.geometry({ at: { x: 32, y: 0 }, width: 32, height: 64 }).style({ fill: "#00ff0080" }),
          )
        },
      })
      return (yield* look((yield* VideoUI.prerender(Card, {}, viewport)).scene)).pixels
    })
    const original = yield* frame()
    expect(yield* frame(grid(0))).toEqual(original)
    const moved = yield* frame(grid(0.5))
    const row = (pixels: Uint8Array, x: number, y: number) =>
      pixels.slice(4 * (y * viewport.width + x), 4 * (y * viewport.width + x + 64))
    for (let y = 8; y < 72; y++) expect(row(moved, 40, y)).toEqual(row(original, 8, y))
    expect(moved[4 * (24 * viewport.width + 48) + 3]).toBe(128)
    expect(moved[4 * (24 * viewport.width + 16) + 3]).toBe(0)
  }).pipe(Effect.provide(services)),
)
