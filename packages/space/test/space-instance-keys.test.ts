import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Array as Arr, Effect, Option, Order, Result, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"
import { services } from "../../../tests/support.ts"
import { placedCopies } from "../src/query/query.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 10], projection: { kind: "perspective", fov: 45 } }
const viewport = { width: 160, height: 90 }
type Parts = Exclude<Parameters<typeof Space.hittable>[0], ReadonlyArray<unknown>>
const down = (x: number): Space.Ray => ({ origin: [x, 5, 0], direction: [0, -1, 0] })
/** What stands at `x`: its keys and rows. */
const at = (parts: Parts, x: number) => {
  const { keys, rows, local } = Option.getOrThrow(Space.hit(Result.getOrThrow(Space.hittable(parts)), down(x)))
  return { keys, rows, local }
}
const issueOf = (parts: Parts) => {
  const made = Space.hittable(parts)
  return Result.isFailure(made) ? made.failure.message : "none"
}
const carts = [
  { id: "red", x: -2 },
  { id: "blue", x: 0 },
  { id: "green", x: 2 },
]
const reversed = Arr.reverse(carts)
const fleet = (cars: ReadonlyArray<{ readonly id: string; readonly x: number }>) =>
  h.instances
    .key("fleet")
    .placements(cars.map((car) => ({ key: car.id, position: [car.x, 0, 0] as const })))
    .children(h.box.key("tray"))

describe("the key of an h.instances row", () => {
  it("names the copy a query meets, between the batch's key and its part's, and keeps the row's index", () => {
    expect(at(fleet(carts), -2)).toMatchObject({ keys: ["fleet", "red", "tray"], rows: [0] })
    expect(at(fleet(reversed), -2)).toMatchObject({ keys: ["fleet", "red", "tray"], rows: [2] })
    expect(at(fleet(carts), -2).local).toEqual(at(fleet(reversed), -2).local)
  })

  it("follows a copy whose row changes place as the shot plays, asked in any order", () => {
    // The carts overtake one another, and a film sorts them by where they are.
    const sample = (time: number) =>
      fleet(
        Arr.sortWith(
          carts.map((cart, i) => ({ ...cart, x: cart.x + time * (1 - i) * 3 })),
          ({ x }) => x,
          Order.Number,
        ),
      )
    const rowOfRed = (time: number) => {
      const { keys, rows } = at(sample(time), -2 + 3 * time)
      expect(keys).toEqual(["fleet", "red", "tray"])
      return rows[0]
    }
    expect([2, 0, 1, 0, 2].map(rowOfRed)).toEqual([2, 0, 2, 0, 2])
  })

  it("leaves what a batch without keys answers as it was, and mixes with rows that have one", () => {
    const mixed = h.instances
      .placements([{ position: [-2, 0, 0] }, { key: "0", position: [0, 0, 0] }, { position: [2, 0, 0] }])
      .children(h.box)
    expect(at(mixed, -2)).toMatchObject({ keys: [], rows: [0] })
    expect(at(mixed, 0)).toMatchObject({ keys: ["0"], rows: [1] })
    expect(at(mixed, 2)).toMatchObject({ keys: [], rows: [2] })
  })

  it("nests: the same key can name a row in each batch, and transforms still accumulate", () => {
    const wheels = h.instances
      .placements([
        { key: "front", position: [0.5, 0, 0] },
        { key: "back", position: [-0.5, 0, 0] },
      ])
      .children(h.box.scale(0.5))
    const cars = h.instances
      .placements([{ position: [-4, 0, 0] }, { key: "front", position: [4, 0, 0], scale: 2 }])
      .children(h.group.key("axle").children(wheels))
    expect(at(cars, -3.5)).toMatchObject({ keys: ["axle", "front"], rows: [0, 0] })
    expect(at(cars, 5)).toMatchObject({ keys: ["front", "axle", "front"], rows: [1, 0] })
    expect(at(cars, 3)).toMatchObject({ keys: ["front", "axle", "back"], rows: [1, 1] })
  })

  it("keeps each copy's path apart inside, whatever its keys spell", () => {
    // Hit.keys reads the same for several of these. What a simulation tells copies apart by can't.
    const row = (key?: string) => h.instances.placements([key === undefined ? {} : { key }])
    const paths = [
      row().children(h.box),
      row("0").children(h.box),
      row("a/b").children(h.box),
      row("a").children(h.group.key("b").children(h.box)),
      h.group.key("a").children(row("b").children(h.box)),
      row("a").children(row("b").children(h.box)),
      h.group.key("a").children(h.group.key("b").children(h.box)),
    ].map((parts) => Result.getOrThrow(placedCopies(parts)).map((copy) => copy.path))
    expect(paths.slice(0, 2)).toEqual([[[{ kind: "row", index: 0 }]], [[{ kind: "row", index: 0, key: "0" }]]])
    expect(new Set(paths.map((path) => JSON.stringify(path))).size).toBe(paths.length)
  })

  it("refuses the same key twice in one batch, whichever variant shows it and even hidden, saying which rows", () => {
    const twice = [{ key: "a" }, { key: "b" }, { key: "a", opacity: 0 }]
    expect(issueOf(h.instances.placements(twice).children(h.box))).toMatch(
      /parts\[0\].*Rows 0 and 2 of one h\.instances have the same key "a".*Give each row a key/s,
    )
    const doors = h.instances.variants({ open: h.box, closed: h.sphere })
    expect(
      issueOf(
        doors.placements([
          { key: "hall", variant: "open" },
          { key: "hall", variant: "closed" },
        ]),
      ),
    ).toContain('Rows 0 and 1 of one h.instances have the same key "hall"')
  })
})

const Fleet = Video.view({
  name: "Fleet",
  props: Schema.Struct({ keys: Schema.Array(Schema.String), variants: Schema.Boolean }),
  view: (v) => {
    const row = (key: string, i: number) => ({ ...(key === "" ? {} : { key }), position: [i, 0, 0] as const })
    const batch = v.props.variants
      ? h.instances
          .variants({ open: h.box, closed: h.sphere })
          .placements(
            v.props.keys.map((key, i) => ({
              ...row(key, i),
              variant: i % 2 ? ("open" as const) : ("closed" as const),
            })),
          )
      : h.instances
          .placements(v.props.keys.map(row))
          .children(h.box, h.pointLight.position([0, 1, 0]).style({ color: "red", range: 5 }))
    return v.space(h.world.camera(camera).children(h.group.key("yard").children(batch)))
  },
})
const drawn = Effect.fnUntraced(function* (keys: ReadonlyArray<string>, variants = false) {
  const { scene } = yield* VideoUI.prerender(Fleet, { keys, variants }, viewport)
  const screen = scene.root.children[0]
  if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
  const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
  const { spatialBatches } = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels") ?? {}
  return { world, spatialBatches }
})

it.effect("draws keyed rows as the one batch and with the same lamps as rows without keys", () =>
  Effect.gen(function* () {
    const keyed = yield* drawn(["a", "", "c"])
    const plain = yield* drawn(["", "", ""])
    expect(keyed.spatialBatches).toEqual([{ at: "things[0].things[0]", copies: 3 }])
    expect(keyed.spatialBatches).toEqual(plain.spatialBatches)
    expect(keyed.world.lights).toEqual(plain.world.lights)
    // One template, whatever the rows are called.
    expect(keyed.world.things).toMatchObject([
      { things: [{ things: [{}], placements: [{ key: "a" }, { position: [1, 0, 0] }, { key: "c" }] }] },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("reports a repeated key at the component that wrote it when a frame is prepared", () =>
  Effect.gen(function* () {
    for (const variants of [false, true]) {
      const error = yield* Effect.flip(drawn(["a", "b", "a"], variants))
      expect(error.message).toContain('Rows 0 and 2 of one h.instances have the same key "a"')
      expect(error).toMatchObject({ reason: { view: "Fleet" } })
    }
  }).pipe(Effect.provide(services)),
)

it("refuses a repeated key in a world given as data", () => {
  const world = (key: string) => ({
    camera,
    things: [{ things: [{ mesh: "box", color: "red" }], placements: [{ key: "a" }, { key }] }],
  })
  expect(Schema.decodeUnknownResult(Space.World)(world("b"))._tag).toBe("Success")
  const wrong = Schema.decodeUnknownResult(Space.World)(world("a"))
  expect(Result.isFailure(wrong) ? wrong.failure.message : "").toContain('have the same key "a"')
})

it("takes a string, and only on rows", () => {
  expectTypeOf<Space.Instance["key"]>().toEqualTypeOf<string | undefined>()
  // @ts-expect-error A key is a string: write String(id).
  h.instances.placements([{ key: 1 }])
  // @ts-expect-error Copies given as columns have no keys.
  h.instances.placements({ position: new Float32Array(3), key: ["a"] })
})
