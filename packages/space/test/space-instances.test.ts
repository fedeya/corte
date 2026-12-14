import { instances } from "../src/engine/instances.ts"
import { snapshots, source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { spaceReady } from "../../../tests/space-support.ts"
import { services } from "../../../tests/support.ts"
import { nativeSpaceBinders } from "../../core/src/space/gpu.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }
const cube = Space.box()
const pair = Space.combine([
  { name: "left", mesh: cube, position: [-0.6, 0, 0] },
  { name: "right", mesh: cube, position: [0.6, 0, 0] },
])
const source = () => spaceSource("Stage", { meshes: { cube, pair, empty: Space.combine([]) } })
const box = { mesh: "cube", color: "#D32080", position: [0, 0, 0] } as const
const encode = Schema.encodeSync(Space.World)

it.effect("keeps checked shots even when their parts cannot share a placement tree", () =>
  Effect.gen(function* () {
    const stage = snapshots()
    const other = snapshots()
    const world = { camera, things: [{ placements: [{ position: [1, 0, 0] }], things: [box] }] } as const
    const shot = stage.captureShot(world, new Map())
    expect(stage.frames.has(shot)).toBe(false)
    expect(yield* stage.decode(shot)).toBe(shot)
    const encoded = stage.encode(world)
    expect(yield* stage.decode(encoded)).toBe(encoded)
    const shutter = stage.captureShot({ exposures: [world, world] }, new Map())
    expect(yield* stage.decode(shutter)).toBe(shutter)
    // A different source or a restored scene must still pass the schema.
    expect(yield* other.decode(shot)).not.toBe(shot)
    const bad = { ...world, things: [{ placements: [{ position: [1, 0] }], things: [box] }] }
    expect((yield* Effect.flip(stage.decode(bad))).message).toContain("position")
    expect((yield* Effect.flip(stage.decode({ exposures: [world, bad] }))).message).toContain("position")
  }),
)

it.effect("reuses the static mesh when a film draws a moving world with h.space", () =>
  Effect.gen(function* () {
    const view = Video.view({
      name: "MovingView",
      props: Schema.Struct({ x: Schema.Finite }),
      view: (h) =>
        h.space(
          Space.tags.world
            .camera(camera)
            .children(
              Space.tags.mesh(cube).material({ color: "tomato" }),
              Space.tags.mesh(cube).position([h.props.x, 0, 0]),
              Space.tags.group.position([h.props.x, 1, 0]).children(Space.tags.group(Space.tags.mesh(cube))),
            ),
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
    const a = first[2]
    const b = next[2]
    if (!a || !b || !("things" in a) || !("things" in b)) throw new Error("Expected two groups")
    expect(b.position).toEqual([1, 1, 0])
    expect(b.things).toBe(a.things)
    expect(Object.isFrozen(b.things)).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("reports invalid nested placements at the component before capturing its world", () =>
  Effect.gen(function* () {
    const view = Video.view({
      name: "InvalidMotion",
      view: (h) =>
        h.space(
          Space.tags.world
            .camera(camera)
            .children(Space.tags.group(Space.tags.group(Space.tags.mesh(cube).position([0, Number.NaN, 0])))),
        ),
    })
    const error = yield* Effect.flip(VideoUI.prerender(view, {}, { width: 80, height: 80 }))
    expect(error.message).toContain("position")
    expect(error.message).toContain("space-mesh")
  }).pipe(Effect.provide(services)),
)

it("records only changed nodes in preorder and replaces the base when a nested surface changes", () => {
  const { capture, frames } = instances()
  const snapshot = (x: number, color: string) =>
    capture(
      encode({
        camera,
        things: [
          { things: [] },
          { position: [x, 0, 0], things: [box, { things: [{ ...box, color, rotation: [0, x, 0] }] }] },
          box,
        ],
      }),
    )
  const first = snapshot(0, "#D32080")
  const next = snapshot(1, "#D32080")
  const changed = snapshot(1, "#987654")
  expect(frames.get(next)?.base).toBe(first.things)
  expect(frames.get(next)?.moved.map(({ index }) => index)).toEqual([1, 4])
  expect(frames.get(changed)?.base).toBe(changed.things)
  expect(frames.get(changed)?.moved).toEqual([])
  expect(frames.get(snapshot(2, "#987654"))?.base).toBe(changed.things)
  expect(frames.get(next)?.base).toBe(first.things)
})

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
  expect(() => stage.with({ camera: { ...camera, position: [0, Number.NaN, 0] as const }, things: [thing] })).toThrow(
    /camera/,
  )
})

it.effect.skipIf(!spaceReady)(
  "matches independent frames in any draw order, including mirrored and multi-surface things",
  () =>
    Effect.gen(function* () {
      const stage = source()
      const drawer = yield* stage[PrepareId]
      const bind = nativeSpaceBinders.get(drawer)?.bind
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
      const nested = (x: number, spin: number, scale: Space.Vec3, color = "#FFBB00") =>
        ({
          camera,
          things: [
            { things: [] },
            {
              position: [x, 0, 0],
              scale,
              rotation: [14, 17, 9],
              things: [
                {
                  things: [
                    { mesh: "empty", color },
                    { mesh: "pair", color, rotation: [13, spin, -7] },
                  ],
                  rotation: [-20, 9, 1],
                },
                { ...box, position: [0, 1, 0] },
              ],
            },
            { ...box, position: [1, 0, 0] },
          ],
        }) as const
      // A last-bit difference in the local rotation used to reverse winding
      // when a parent collapsed an axis before its child turned.
      const collapsed = (angle: number) =>
        ({
          camera,
          things: [{ rotation: [angle, 17, 9], scale: [0, 0.4, 0.6], things: [{ ...box, rotation: [13, 17, -7] }] }],
        }) as const
      // A part on a slide and a hinge in a stretched, turned group, anchored on its rear: only the travel changes.
      const slid = (travel: number) =>
        ({
          camera,
          things: [
            {
              rotation: [10, 20, 0],
              scale: [1, 0.6, 1.4],
              anchor: [0, -0.5, 0],
              slide: { axis: [0, 1, 0], travel: travel / 2, min: 0, max: 0.2 },
              things: [
                {
                  ...box,
                  anchor: [0.5, 0, -0.5],
                  rotation: [0, 0, 15],
                  slide: { axis: [1, 0, 1], travel, min: -0.4, max: 0.3 },
                  hinge: { axis: [0, 1, 1], angle: travel * 100, min: -30, max: 60 },
                },
              ],
            },
          ],
        }) as const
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
        nested(0, 0, [0.5, 0.4, 0.6]),
        nested(0.2, 0, [0.5, 0.4, 0.6]),
        nested(0, 40, [0.5, 0.4, 0.6]),
        nested(-0.3, 30, [-0.5, 0.4, 0.6]),
        nested(0.3, 17, [0, 0.4, 0.6]),
        nested(0.3, 17, [0, 0.4, 0.6], "#AAAAAA"),
        { camera, things: [{ target: [1, 0, 0], things: [box] }] },
        { camera, things: [{ target: [1, 0, 0], position: [0, 0.3, 0], things: [box] }] },
        collapsed(0),
        collapsed(27),
        // A template can gain, lose or reorder copies without changing its mesh.
        { camera, things: [{ things: [{ things: [box] }] }] },
        { camera, things: [{ things: [{ things: [box], placements: [{}, { position: [1, 0, 0] }] }] }] },
        { camera, things: [{ things: [{ things: [box], placements: [{ tint: "#22FF22" }] }] }] },
        {
          camera,
          things: [
            {
              things: [
                {
                  variants: [
                    { name: "one", things: [box] },
                    { name: "two", things: [{ ...box, mesh: "pair" }] },
                  ],
                  placements: [{ variant: "two" }, { variant: "one", position: [0, 1, 0] }],
                },
              ],
            },
          ],
        },
        slid(0),
        slid(0.2),
        slid(0.9),
        slid(-1),
      ] as const
      const params = worlds.map((world) => stage.with(world).params)
      for (const index of [...worlds.keys()].reverse().concat([1, 2, 13, 11, 12])) {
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
