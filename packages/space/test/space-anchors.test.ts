import { instances } from "../src/engine/instances.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { hinged, imported } from "../../../tests/fixtures/gltf.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

type Vec3 = Space.Vec3

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: Vec3): Vec3 => scale(a, 1 / length(a))
const negate = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]]
const clamp = (x: number, min: number, max: number) => Math.min(Math.max(x, min), max)
const expectNear = (actual: Vec3, expected: Vec3, tolerance = 1e-9) =>
  expect(length(subtract(actual, expected))).toBeLessThan(tolerance)

// Turns and sizes all round: mirrored, squashed, collapsed on an axis, and none.
const turns: ReadonlyArray<Vec3> = [
  [0, 0, 0],
  [90, 0, 0],
  [-15, 0, 0],
  [20, 35, -10],
  [170, -80, 45],
]
const sizes: ReadonlyArray<number | Vec3> = [1, 0.6, [2, 0.5, 1.5], [-1, 1, 1], [0, 0.4, 0.6]]

it("puts a part's anchor on its position, and turns and sizes it round that point", () => {
  const position: Vec3 = [0.7, -0.4, 1.2]
  const anchor: Vec3 = [0.25, -0.5, -0.9]
  for (const rotation of turns) {
    for (const size of sizes) {
      const part = { position, anchor, rotation, scale: size }
      const toWorld = Space.placement([part])
      expectNear(toWorld(anchor), position)
      // The same as a group at the anchor holding the part moved back by it, the nested way.
      const nested = Space.placement([{ position, rotation, scale: size }, { position: negate(anchor) }])
      for (const point of [
        [0, 0, 0],
        [1, 2, 3],
        [-0.5, 0.25, 4],
      ] satisfies ReadonlyArray<Vec3>) {
        expectNear(toWorld(point), nested(point))
      }
    }
  }
})

it("slides along its group's axes and rests exactly on either stop", () => {
  const position: Vec3 = [0.5, 0.4, -0.2]
  for (const travel of [-1, 0, 0.3, 0.9, 1.5]) {
    // Only the axis's direction counts.
    const slide = { axis: [0, 0, 2], travel, min: 0, max: 0.9 } as const
    expectNear(Space.placement([{ position, slide }])([0, 0, 0]), add(position, [0, 0, clamp(travel, 0, 0.9)]), 1e-12)
  }
  // A group turned, moved and stretched unevenly: the run and its stops are in the group's units,
  // along the group's axes, and the part's own turn and size don't change where it goes.
  const group = { position: [1, -2, 0.5], rotation: [20, 35, -10], scale: [2, 0.5, 1.5] } as const
  const slot: Vec3 = [0.3, 0.8, -0.6]
  const rear: Vec3 = [0, -0.1, -0.45]
  const axis: Vec3 = [1, 1, 0]
  for (const travel of [-2, -0.25, 0, 0.4, 0.8, 3]) {
    const part = {
      position: slot,
      anchor: rear,
      rotation: [-15, 0, 0],
      scale: 0.6,
      slide: { axis, travel, min: -0.25, max: 0.8 },
    } as const
    const held = clamp(travel, -0.25, 0.8)
    expectNear(Space.placement([group, part])(rear), Space.placement([group])(add(slot, scale(unit(axis), held))))
  }
})

it("keeps each part of a chain on its parent's slot as the parent moves, a joint on a joint", () => {
  // A printer feeds a smaller printer through its slot, pitched forward round the slot; that one
  // feeds the next. Each says where its slot is and where its rear is, in its own units.
  const slot: Vec3 = [0, 0.35, 0.6]
  const rear: Vec3 = [0, -0.3, -0.7]
  const feed = (travel: number): Space.Placement => ({
    position: slot,
    anchor: rear,
    rotation: [-18, 0, 0],
    scale: [0.62, 0.55, 0.7],
    slide: { axis: [0, 0, 1], travel, min: 0, max: 0.8 },
  })
  for (const time of [0, 0.4, 1.3]) {
    const base: Space.Placement = {
      position: [time, 0.2 * time, -1],
      rotation: [0, 40 * time, 5],
      scale: [1.4, 1, 0.8],
    }
    const chain = [base, feed(time), feed(time * 0.7), feed(2)]
    for (let k = 1; k < chain.length; k++) {
      const part = chain[k]
      if (part === undefined) throw new Error("Expected a part")
      const run = part.slide === undefined ? 0 : clamp(part.slide.travel, part.slide.min, part.slide.max)
      expectNear(
        Space.placement(chain.slice(0, k + 1))(rear),
        Space.placement(chain.slice(0, k))(add(slot, [0, 0, run])),
      )
    }
  }
})

it("faces a target from where its anchor slid to", () => {
  const target: Vec3 = [3, 2, -4]
  const group = { position: [0.5, 0, 0], rotation: [0, 30, 0] } as const
  const part = {
    position: [0, 1, 0],
    anchor: [0, 0, -0.5],
    slide: { axis: [1, 0, 0], travel: 0.4, min: 0, max: 1 },
    target,
  } as const
  const toWorld = Space.placement([group, part])
  const anchor = Space.placement([group])([0.4, 1, 0])
  expectNear(toWorld(part.anchor), anchor)
  expectNear(unit(subtract(toWorld([0, 0, 0.5]), anchor)), unit(subtract(target, anchor)))
})

it("turns round a hinge through its anchor, in its group's axes, and rests exactly on either stop", () => {
  const position: Vec3 = [0.3, 1, -0.2]
  const anchor: Vec3 = [0, -0.05, -0.5]
  const rotation: Vec3 = [0, 25, 10]
  // Along a group's axis, a hinge turns as an outer group turned the same way at the position does.
  for (const angle of [-30, 0, 45, 110, 200]) {
    const lid = { position, anchor, rotation, hinge: { axis: [1, 0, 0], angle, min: 0, max: 110 } } as const
    const nested = Space.placement([
      { position, rotation: [clamp(angle, 0, 110), 0, 0] },
      { anchor, rotation },
    ])
    for (const point of [anchor, [0, 0, 0], [0.4, 0.1, 0.5]] satisfies ReadonlyArray<Vec3>) {
      expectNear(Space.placement([lid])(point), nested(point))
    }
  }
  // Round any line: the anchor stays, the line through it stays, and the rest turns by the angle.
  const axis: Vec3 = [1, 2, -2]
  const line = unit(axis)
  const turned = Space.placement([{ position, anchor, hinge: { axis, angle: 70, min: -90, max: 90 } }])
  expectNear(turned(anchor), position)
  expectNear(turned(add(anchor, line)), add(position, line))
  const off: Vec3 = [1, 0, 0]
  const across = subtract(off, scale(line, off[0] * line[0] + off[1] * line[1] + off[2] * line[2]))
  const moved = subtract(turned(add(anchor, across)), position)
  const cosine = (moved[0] * across[0] + moved[1] * across[1] + moved[2] * across[2]) / (length(moved) * length(across))
  expect(Math.acos(cosine) * (180 / Math.PI)).toBeCloseTo(70, 9)
})

it("refuses a joint with no direction or stops out of order, and an anchor or a hinge on a card, saying what to change", () => {
  const decode = Schema.decodeUnknownResult(Space.Thing)
  const issue = (thing: unknown) => {
    const result = decode(thing)
    return Result.isFailure(result) ? result.failure.message : "accepted"
  }
  const slide = (change: Partial<Space.Slide>) => ({
    mesh: "box",
    slide: { axis: [0, 0, 1], travel: 0, min: 0, max: 1, ...change },
  })
  expect(issue(slide({ axis: [0, 0, 0] }))).toContain("A slide's axis has no length")
  expect(issue(slide({ min: 1, max: 0 }))).toContain("A slide's min (1) is above its max (0)")
  expect(issue(slide({ travel: Number.NaN }))).toContain("travel")
  expect(issue(slide({ max: Number.POSITIVE_INFINITY }))).toContain("max")
  expect(issue({ mesh: "box", slide: { axis: [0, 0, 1], travel: 0, min: 0 } })).toContain("max")
  const hinge = (change: Partial<Space.Hinge>) => ({
    mesh: "box",
    hinge: { axis: [1, 0, 0], angle: 0, min: 0, max: 90, ...change },
  })
  expect(issue(hinge({ axis: [0, 0, 0] }))).toContain("A hinge's axis has no length")
  expect(issue(hinge({ min: 90, max: 0 }))).toContain("A hinge's min (90) is above its max (0)")
  expect(issue({ mesh: { kind: "sprite" }, anchor: [0, 0, 1] })).toContain("anchor")
  expect(issue({ mesh: { kind: "sprite" }, hinge: { axis: [1, 0, 0], angle: 0, min: 0, max: 1 } })).toContain("hinge")
  expect(issue({ mesh: { kind: "sprite" }, slide: { axis: [0, 1, 0], travel: 1, min: 0, max: 2 } })).toBe("accepted")
  expect(issue(slide({ min: 0.5, max: 0.5, travel: 3 }))).toBe("accepted")
})

const camera: Space.Camera = { position: [0, 2, 8], projection: { kind: "perspective", fov: 40 } }
const viewport = { width: 160, height: 90 }
const cube = Space.box()

it.effect("reports a bad slide at the element that has it", () =>
  Effect.gen(function* () {
    const Bad = Video.view({
      name: "Jammed",
      view: (h) =>
        h.space(
          Space.tags.world
            .camera(camera)
            .children(
              Space.tags.group.slide({ axis: [0, 0, 0], travel: 0, min: 0, max: 1 }).children(Space.tags.mesh(cube)),
            ),
        ),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Bad, {}, viewport))
    expect(error.message).toContain("space-group")
    expect(error.message).toContain("A slide's axis has no length")
  }).pipe(Effect.provide(services)),
)

const slot: Vec3 = [0, 0.35, 0.6]
const rear: Vec3 = [0, -0.3, -0.7]
const feeding = (travel: number): Space.Placement => ({
  position: slot,
  anchor: rear,
  scale: 0.6,
  slide: { axis: [0, 0, 1], travel, min: 0, max: 0.8 },
  hinge: { axis: [1, 0, 0], angle: 20 * travel, min: 0, max: 18 },
})
const base: Space.Placement = { position: [0.5, 0, -1], rotation: [0, 30, 0], scale: [1.4, 1, 0.8] }
const Printers = Space.view({
  name: "Printers",
  reads: { time: Video.Time },
  view: (h) => {
    const travel = h.reads.time.age
    return h.world.camera(camera).children(
      h.group.placement(base).children(
        h.mesh(cube).material({ color: "#E8E4DA" }),
        h.group
          .position(slot)
          .anchor(rear)
          .scale(0.6)
          .slide({ axis: [0, 0, 1], travel, min: 0, max: 0.8 })
          .hinge({ axis: [1, 0, 0], angle: 20 * travel, min: 0, max: 18 })
          .children(h.mesh(cube).material({ color: "#D9482B" })),
        h.instances
          .placements([
            {
              position: [1, 0, 0],
              anchor: [0, 0, -0.5],
              slide: { axis: [1, 0, 0], travel: -travel, min: -0.5, max: 0 },
            },
          ])
          .children(h.mesh(cube)),
      ),
    )
  },
})
const PrintersShot = Video.view({
  name: "PrintersShot",
  props: Schema.Struct({ age: Schema.Finite }),
  view: (h) =>
    Video.at(h, { now: Video.makeNow({ age: h.props.age, fps: 10, length: "4 seconds" }) }, () =>
      h.space(Printers(h, {})),
    ),
})
const worldOf = Effect.fnUntraced(function* (age: number) {
  const { scene } = yield* VideoUI.prerender(PrintersShot, { age }, viewport)
  const screen = scene.root.children[0]
  if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
  return { scene, world: yield* Schema.decodeUnknownEffect(Space.World)(screen.params) }
})

it.effect("writes a builder's anchor and slide as a placement does, and reports where each anchor lands", () =>
  Effect.gen(function* () {
    const { scene, world } = yield* worldOf(1.2)
    expect(world.things).toMatchObject([
      { ...base, things: [{}, feeding(1.2), { placements: [{ anchor: [0, 0, -0.5] }] }] },
    ])
    const anchors = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")?.anchors
    expect(anchors).toEqual([
      {
        at: "things[0].things[1]",
        copies: 1,
        anchor: expect.any(Array),
        slide: { travel: 0.8, asked: 1.2, stop: "max" },
        hinge: { angle: 18, asked: 24, stop: "max" },
      },
      {
        at: "things[0].things[2].placements[0]",
        copies: 1,
        anchor: expect.any(Array),
        slide: { travel: -0.5, asked: -1.2, stop: "min" },
      },
    ])
    // Where the inspection says the anchor is, the film's own query says too: a camera can aim there.
    expectNear(anchors?.[0]?.anchor ?? [0, 0, 0], Space.placement([base, feeding(1.2)])(rear))
    expectNear(anchors?.[0]?.anchor ?? [0, 0, 0], Space.placement([base])(add(slot, [0, 0, 0.8])))
    expectNear(anchors?.[1]?.anchor ?? [0, 0, 0], Space.placement([base])([0.5, 0, 0]))
  }).pipe(Effect.provide(services)),
)

it.effect("draws the same world for a moment seeked backward, forward or alone", () =>
  Effect.gen(function* () {
    const live = yield* VideoUI.mount(PrintersShot, { age: 0 }, viewport)
    for (const age of [2, 0.3, 0.8, 0, 2]) {
      const { scene } = yield* live.capture({ props: { age } })
      expect(scene.root.children[0]).toEqual((yield* worldOf(age)).scene.root.children[0])
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it("records a change of travel or anchor alone as a move of the part it places", () => {
  const { capture, frames } = instances()
  const encode = Schema.encodeSync(Space.World)
  const snapshot = (travel: number, anchor: Vec3) =>
    capture(
      encode({
        camera,
        things: [
          { slide: { axis: [0, 0, 1], travel, min: 0, max: 1 }, things: [{ mesh: "cube", color: "#FFFFFF", anchor }] },
        ],
      }),
    )
  const first = snapshot(0, [0, 0, 0])
  const slid = snapshot(0.5, [0, 0, 0])
  const turned = snapshot(0.5, [0, 1, 0])
  expect(frames.get(slid)?.base).toBe(first.things)
  expect(frames.get(slid)?.moved.map(({ index }) => index)).toEqual([0])
  expect(frames.get(turned)?.moved.map(({ index }) => index)).toEqual([0, 1])
})

it.effect("slides, hinges and anchors a node of an imported model, and its query follows the same pose", () =>
  Effect.gen(function* () {
    const { document } = hinged()
    const model = yield* imported(document)
    const lid = (travel: number): Space.Pose => ({
      nodes: {
        Lid: {
          anchor: [-1, 0, 0],
          position: [0, 0, 0],
          rotation: [0, 0, 30],
          slide: { axis: [0, 1, 0], travel, min: 0, max: 0.5 },
        },
      },
    })
    for (const travel of [-1, 0.25, 2]) {
      const place = Result.getOrThrow(Space.nodePlacement(model, "Lid", lid(travel)))
      const hinge = Result.getOrThrow(Space.nodePlacement(model, "Hinge", lid(travel)))
      // The lid's edge, its anchor, sits on the hinge, run up by the travel the stops allow.
      expectNear(place([-1, 0, 0]), hinge([0, clamp(travel, 0, 0.5), 0]))
    }
    // A hinge on the node turns it round its anchor, on the parent's z, held at 90 degrees.
    const opened = (angle: number): Space.Pose => ({
      nodes: { Lid: { anchor: [-1, 0, 0], position: [0, 0, 0], hinge: { axis: [0, 0, 1], angle, min: 0, max: 90 } } },
    })
    for (const angle of [45, 90, 300]) {
      const place = Result.getOrThrow(Space.nodePlacement(model, "Lid", opened(angle)))
      const hinge = Result.getOrThrow(Space.nodePlacement(model, "Hinge", opened(angle)))
      const turn = (clamp(angle, 0, 90) * Math.PI) / 180
      // The lid's far edge, two of its units from its anchor, half of that in the parent's.
      // Model nodes are posed in single precision.
      expectNear(place([-1, 0, 0]), hinge([0, 0, 0]), 1e-6)
      expectNear(place([1, 0, 0]), hinge([Math.cos(turn), Math.sin(turn), 0]), 1e-6)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "aims a camera at the slid part with the placements that drew it, past its stop too",
  () =>
    Effect.gen(function* () {
      const stage = spaceSource("Feeding", { meshes: { cube } })
      const drawer = yield* stage[PrepareId]
      const size = 64
      const centre = (rgba: Uint8Array) => [
        ...rgba.subarray(4 * ((size / 2) * size + size / 2), 4 * ((size / 2) * size + size / 2) + 3),
      ]
      const draw = Effect.fnUntraced(function* (travel: number) {
        const tip: Vec3 = [0, 0, 0.5]
        const rgba = new Uint8Array(size * size * 4)
        yield* drawer.fill(
          { width: size, height: size, rgba },
          {
            camera: {
              position: [4, 4, 4],
              target: Space.placement([base, feeding(travel)])(tip),
              projection: { kind: "perspective", fov: 8 },
            },
            background: "#000000",
            things: [
              {
                ...base,
                things: [
                  {
                    ...feeding(travel),
                    things: [{ mesh: "cube", scale: 0.2, position: tip, color: "#FF0000", material: { unlit: true } }],
                  },
                ],
              },
            ],
          },
        )
        return rgba
      })
      for (const travel of [0, 0.5, 3]) expect(centre(yield* draw(travel))).toEqual([255, 0, 0])
      // Past both stops it rests where they hold it: the slide at 0.8, the hinge at 18 degrees.
      expect(yield* draw(3)).toEqual(yield* draw(0.9))
    }).pipe(Effect.provide(services)),
)

it.effect("takes a joint away with undefined, as a placement leaves it out", () =>
  Effect.gen(function* () {
    const slide = { axis: [0, 0, 1], travel: 0.5, min: 0, max: 1 } as const
    const hinge = { axis: [1, 0, 0], angle: 30, min: 0, max: 90 } as const
    const Kept = Video.view({
      name: "Kept",
      view: (h) =>
        h.space(
          Space.tags.world
            .camera(camera)
            .children(
              Space.tags.mesh(cube).anchor([0, 0, -0.5]).slide(slide).hinge(hinge).slide(undefined).anchor(undefined),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Kept, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    expect(world.things[0]).toMatchObject({ hinge })
    expect(world.things[0]).not.toHaveProperty("slide")
    expect(world.things[0]).not.toHaveProperty("anchor")
  }).pipe(Effect.provide(services)),
)

it("asks a joint for both stops and gives a card no anchor or hinge, in the types", () => {
  const written = () => {
    // @ts-expect-error A slide says both its stops.
    Space.tags.box.slide({ axis: [0, 0, 1], travel: 0, min: 0 })
    // @ts-expect-error A hinge says its angle in degrees, not a travel.
    Space.tags.box.hinge({ axis: [1, 0, 0], travel: 0, min: 0, max: 1 })
    Space.tags.sprite.slide({ axis: [0, 1, 0], travel: 1, min: 0, max: 2 })
    Space.tags.group.anchor([0, 0, -1]).slide({ axis: [0, 0, 1], travel: 1, min: 0, max: 2 })
  }
  // A card faces the camera and has no point of its own to turn round.
  const card: "anchor" | "hinge" extends keyof typeof Space.tags.sprite ? true : false = false
  expect(written).toBeTypeOf("function")
  expect(card).toBe(false)
})
