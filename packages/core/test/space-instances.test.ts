import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { spaceReady } from "../../../tests/space-support.ts"
import { services } from "../../../tests/support.ts"
import { nativeSpaceBinders } from "../src/internal/gpu.ts"
import { PrepareId } from "../src/internal/sources.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }
const cube = Space.box()
const pair = Space.combine([
  { name: "left", mesh: cube, position: [-0.6, 0, 0] },
  { name: "right", mesh: cube, position: [0.6, 0, 0] },
])
const source = () => spaceSource("Stage", { meshes: { cube, pair, empty: Space.combine([]) } })
const box = { mesh: "cube", color: "#D32080", position: [0, 0, 0] } as const
const encode = Schema.encodeSync(Space.World)

it.effect("reuses the static mesh when a film draws a moving world with h.space", () =>
  Effect.gen(function* () {
    const Stage = Space.make("Moving", { meshes: { cube } })
    const view = Video.view({
      name: "MovingView",
      props: Schema.Struct({ x: Schema.Finite }),
      view: (h) =>
        h.space(
          Stage.world
            .camera(camera)
            .children(Stage.mesh("cube").material({ color: "tomato" }), Stage.mesh("cube").position([h.props.x, 0, 0])),
        ),
    })
    const capture = Effect.fnUntraced(function* (x: number) {
      const { scene } = yield* VideoUI.prerender(view, { x }, { width: 80, height: 80 })
      const screen = scene.root.children[0]
      const params = screen?._tag === "Pixels" ? screen.params : undefined
      if (!Schema.is(Space.World)(params)) {
        return yield* Effect.die("Expected the spatial view to produce a world")
      }
      return params.things
    })
    const first = yield* capture(0)
    const next = yield* capture(1)
    expect(next[0]).toBe(first[0])
    expect(next[0]).toMatchObject({ color: "#FF6347" })
    expect(first[1]).toMatchObject({ position: [0, 0, 0] })
    expect(next[1]).toMatchObject({ position: [1, 0, 0] })
  }).pipe(Effect.provide(services)),
)

it("keeps complete snapshots when the film edits its inputs in place", () => {
  const stage = source()
  const position: [number, number, number] = [1, 2, 3]
  const coat = { roughness: 0.25 }
  const thing = { ...box, position, material: { coat } }
  const world = { camera, things: [thing, box] }
  const first = stage.with(world)
  const original = encode(world)
  position[0] = -1
  const moved = stage.with(world)
  const second = encode(world)
  coat.roughness = 0.75
  expect(stage.with(world).params).toEqual(encode(world))
  expect(first.params).toEqual(original)
  expect(moved.params).toEqual(second)
  expect(stage.with({ camera, things: [box, thing] }).params).toEqual(encode({ camera, things: [box, thing] }))
  expect(stage.with({ camera, things: [{ things: [box] }] }).params).toEqual({ camera, things: [{ things: [box] }] })
})

it("reads the same own fields as World, including non-enumerable ones, without touching unrelated getters", () => {
  const stage = source()
  const material = { roughness: 0.25 }
  const thing = { ...box, material }
  const world = { camera, things: [thing] }
  stage.with(world)
  Object.defineProperty(thing, "scale", { value: 0.3 })
  expect(stage.with(world).params).toEqual(encode(world))
  Object.defineProperty(material, "metalness", { value: 0.4 })
  expect(stage.with(world).params).toEqual(encode(world))
  Object.defineProperty(world, "camera", { enumerable: false })
  Object.defineProperty(world, "unused", {
    enumerable: true,
    get: () => {
      throw new Error("not a world field")
    },
  })
  expect(stage.with(world).params).toEqual(encode(world))
})

it("keeps the same placement components it checked", () => {
  const stage = source()
  stage.with({ camera, things: [box] })
  // Schema reads tuple indices even if an array supplies a different iterator.
  const indexed: [number, number, number] = [5, 6, 7]
  Object.defineProperty(indexed, Symbol.iterator, { value: () => [0, 0, 0].values() })
  const world = { camera, things: [{ ...box, position: indexed }] }
  expect(stage.with(world).params).toEqual(encode(world))
  indexed[0] = Number.NaN
  expect(() => stage.with(world)).toThrow(/position/)
  const position: [number, number, number] = [0, 0, 0]
  let reads = 0
  Object.defineProperty(position, 0, { get: () => (++reads === 1 ? 1 : Number.NaN) })
  expect(stage.with({ camera, things: [{ ...box, position }] }).params).toEqual({
    camera,
    things: [{ ...box, position: [1, 0, 0] }],
  })
})

it("preserves schema errors when a checked placement, material or camera becomes invalid", () => {
  const stage = source()
  const thing = { ...box, rotation: [0, 0, 0], scale: 1, material: { roughness: 0.3 } } as const
  stage.with({ camera, things: [thing] })
  for (const change of [
    { position: [0, Infinity, 0] },
    { rotation: [0, 0, Number.NaN] },
    { scale: Infinity },
    { scale: [0, Number.NaN, 1] },
    { material: { roughness: 2 } },
    { color: "not-a-color" },
  ] satisfies Array<Partial<Space.Thing>>) {
    expect(() => stage.with({ camera, things: [{ ...thing, ...change }] })).toThrow(/things/)
  }
  expect(() => stage.with({ camera: { ...camera, position: [0, Number.NaN, 0] }, things: [thing] })).toThrow(/camera/)
})

it.effect.skipIf(!spaceReady)(
  "matches independent frames in any draw order, including mirrored and multi-surface things",
  () =>
    Effect.gen(function* () {
      const stage = source()
      const drawer = yield* stage[PrepareId]
      const bind = nativeSpaceBinders.get(drawer)
      if (bind === undefined) throw new Error("Expected the native GPU stage")
      const canvas = { width: 80, height: 80, rgba: new Uint8Array(80 * 80 * 4) }
      const frame = (x: number, scale: number | Space.Vec3, rotation: Space.Vec3) =>
        ({
          camera,
          things: [
            { ...box, position: [0, 0.8, 0], scale: 0.5 },
            // A moving mesh with no triangles has an empty range between its neighbours.
            { mesh: "empty", color: "#FFFFFF", position: [x, 0, 0] },
            {
              mesh: "pair",
              color: "#FFBB00",
              rotation,
              position: [x, -0.4, 0],
              scale,
              materials: { left: { unlit: true } },
            },
          ],
        }) as const
      const first = frame(0, 0.4, [0, 0, 0])
      const next = frame(0.35, [-0.45, 0.31, 0.52], [12.32, -19.111, 34.995])
      const last = frame(-0.45, 0.5, [-73, 24, 15])
      const worlds = [
        first,
        next,
        last,
        frame(0.1, [1, 0, -1], [0, 0, 0]),
        { ...next, camera: { ...camera, projection: { kind: "orthographic", height: 3 } } },
        { ...next, light: { direction: [1, 2, 3], shadow: {} } },
        { camera, things: [{ ...box, material: { opacity: 0.6 } }, box] },
        { camera, things: [{ ...box, position: [0, 0, 1], material: { opacity: 0.6 } }, box] },
        { camera, things: [{ ...box, target: [1, 1, 0] }] },
        { camera, things: [{ ...box, position: [0.2, 0, 0], target: [1, 1, 0] }] },
      ] as const
      const params = worlds.map((world) => stage.with(world).params)
      for (const index of [2, 1, 0, 1, 3, 4, 5, 6, 7, 8, 9, 2]) {
        const input = params[index]
        const world = worlds[index]
        if (world === undefined) throw new Error("Expected a world")
        // Fresh JSON takes the ordinary decoder and TypeScript placement path.
        const ordinary = encode(world)
        const actual = yield* bind(canvas, input, [])
        const expected = yield* bind(canvas, ordinary, [])
        expect(actual?.frames[0]?.rows.length).toBeGreaterThan(0)
        expect(actual?.frames).toEqual(expected?.frames)
        yield* drawer.fill(canvas, input)
        const pixels = canvas.rgba.slice()
        yield* drawer.fill(canvas, ordinary)
        expect(canvas.rgba).toEqual(pixels)
      }
      const error = yield* Effect.flip(drawer.fill(canvas, { ...next, things: [{ ...box, scale: null }] }))
      expect(error.reason._tag).toBe("InvalidParamsError")
    }).pipe(Effect.provide(services)),
)
