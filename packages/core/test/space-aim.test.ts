import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../src/internal/sources.ts"

type Vec3 = Space.Vec3

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: Vec3): Vec3 => scale(a, 1 / length(a))

const expectNear = (actual: Vec3, expected: Vec3, tolerance = 1e-9) =>
  expect(length(subtract(actual, expected))).toBeLessThan(tolerance)

/** Where a turn carries a point, as the source places a thing's own points. */
const turned = (rotation: Vec3) => Space.placement([{ rotation }])

// Directions all round: evenly over a sphere, the axes both ways, and a hair off straight up and down.
const directions: ReadonlyArray<Vec3> = [
  ...Array.from({ length: 300 }, (_, index): Vec3 => {
    const y = 1 - (2 * index + 1) / 300
    const angle = index * Math.PI * (3 - Math.sqrt(5))
    return [Math.sqrt(1 - y * y) * Math.cos(angle), y, Math.sqrt(1 - y * y) * Math.sin(angle)]
  }),
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [1e-7, 1, 0],
  [0, -1, 1e-7],
  [-1e-7, -1, -1e-7],
  [3, -4, 12],
]

it("turns round x, then y, then z, each counterclockwise seen from its positive end", () => {
  expectNear(turned([90, 0, 0])([0, 1, 0]), [0, 0, 1])
  expectNear(turned([0, 90, 0])([0, 0, 1]), [1, 0, 0])
  expectNear(turned([0, 0, 90])([1, 0, 0]), [0, 1, 0])
  // Round x first: +y goes to +z, then round y to +x. Round y first, it would end at +z.
  expectNear(turned([90, 90, 0])([0, 1, 0]), [1, 0, 0])
  expectNear(turned([0, 90, 90])([0, 0, 1]), [0, 1, 0])
})

/** Where a thing's own front, top and side land in the world, and its own origin. */
const axes = (toWorld: (point: Vec3) => Vec3) => {
  const origin = toWorld([0, 0, 0])
  return {
    origin,
    front: subtract(toWorld([0, 0, 1]), origin),
    top: subtract(toWorld([0, 1, 0]), origin),
    side: subtract(toWorld([1, 0, 0]), origin),
  }
}

const ups: ReadonlyArray<Vec3> = [
  [0, 1, 0],
  [1, 0, 0],
  [0.3, -0.5, 0.8],
  [0, 0, -2],
]

/** Its front faces `forward` and its top leans toward `up`, as a target and up say. */
const expectFacing = (
  { front, top, side }: ReturnType<typeof axes>,
  forward: Vec3,
  up: Vec3,
  size = 1,
  tolerance = 1e-9,
) => {
  expectNear(front, scale(unit(forward), size), tolerance)
  expectNear(side, scale(cross(unit(top), unit(front)), size), tolerance)
  expect(length(top)).toBeCloseTo(size, 9)
  if (length(cross(unit(up), unit(forward))) >= 1e-9) {
    // Its top is `up` made square to its front.
    const square = unit(subtract(unit(up), scale(unit(forward), dot(unit(forward), unit(up)))))
    expectNear(top, scale(square, size), tolerance * 10)
  } else {
    expect(Math.abs(dot(unit(top), unit(front)))).toBeLessThan(1e-9)
  }
}

it("faces a thing's front at its target and its top toward up", () => {
  for (const forward of directions) {
    for (const up of ups) {
      const position: Vec3 = [1, -2, 3]
      const thing = { position, target: add(position, scale(forward, 4)), up }
      const placed = axes(Space.placement([thing]))
      expectNear(placed.origin, position)
      expectFacing(placed, forward, up)
      // `up` along the front: the least turn from facing +z, round the line square to both.
      const hinge = cross([0, 0, 1], unit(forward))
      if (length(cross(unit(up), unit(forward))) < 1e-9 && length(hinge) > 1e-9) {
        expectNear(Space.placement([{ ...thing, position: [0, 0, 0], target: forward }])(unit(hinge)), unit(hinge))
      }
    }
  }
  // Facing straight up it lies on its back, straight down on its face. A target where it stands
  // leaves it unturned.
  expectNear(axes(Space.placement([{ target: [0, 5, 0] }])).top, [0, 0, -1])
  expectNear(axes(Space.placement([{ target: [0, -5, 0] }])).top, [0, 0, 1])
  expectNear(axes(Space.placement([{ position: [1, 1, 1], target: [1, 1, 1] }])).front, [0, 0, 1])
})

it("faces its target wherever its group moves, turns and sizes it, its own turn first", () => {
  const groups: ReadonlyArray<Space.Group> = [
    { rotation: [0, 90, 0], things: [] },
    { position: [3, -1, 2], rotation: [30, -70, 115], scale: 2, things: [] },
    { position: [-4, 0, 0], rotation: [180, 0, 0], scale: 0.5, things: [] },
  ]
  const target: Vec3 = [5, 2, -3]
  for (const group of groups) {
    for (const up of ups) {
      const size = typeof group.scale === "number" ? group.scale : 1
      // A head at a neck in the group, looking at a point of the world.
      const head = { position: [0, 1.6, 0.2] as Vec3, target, up }
      const placed = axes(Space.placement([group, head]))
      expectNear(placed.origin, Space.placement([group])(head.position))
      expectFacing(placed, subtract(target, placed.origin), up, size, 1e-8)
      // Its own turn comes first: turned so its +y is its front, its +y is what faces the target.
      const cone = axes(Space.placement([group, { ...head, rotation: [90, 0, 0] }]))
      expectNear(cone.top, scale(unit(subtract(target, placed.origin)), size), 1e-8)
    }
  }
  // A group sized unevenly sizes what faces a target inside it the same along its own axes, and a
  // group of no depth still flattens it, as it does what doesn't face one.
  expectNear(Space.placement([{ scale: [2, 1, 1] }, { target: [0, 0, 10] }])([1, 0, 0]), [2, 0, 0])
  expectNear(Space.placement([{ scale: [2, 3, 0.5] }, { target: [10, 0, 0] }])([0, 1, 1]), [0.5, 3, 0])
  expectNear(Space.placement([{ scale: [2, 1, 0] }, { target: [0, 0, 10] }])([1, 1, 1]), [2, 1, 0])
  // A mirrored group mirrors it too, and it still faces the target.
  const mirrored = axes(Space.placement([{ scale: [-1, 1, 1] }, { target: [0, 0, 10] }]))
  expectNear(mirrored.front, [0, 0, 1])
  expectNear(mirrored.side, [-1, 0, 0])
  // A group faces a target as a thing does, and carries what's in it along.
  const face = { position: [0, 0, 1] as Vec3 }
  const head: Space.Group = { position: [2, 0, 0], target: [2, 0, -10], things: [] }
  expectNear(Space.placement([head, face])([0, 0, 0]), [2, 0, -1])
})

it("stands a thing's +y along a direction without spinning it, and spans two points", () => {
  for (const direction of directions) {
    const toWorld = turned(Space.along(direction))
    expectNear(toWorld([0, 1, 0]), unit(direction))
    // It tips over round a level line, which stays where it was.
    const hinge = cross([0, 1, 0], unit(direction))
    if (length(hinge) > 1e-9) expectNear(toWorld(unit(hinge)), unit(hinge))
  }
  expect(Space.along([0, 1, 0])).toEqual([0, 0, 0])
  expect(Space.along([0, -3, 0])).toEqual([180, 0, 0])
  expect(Space.along([1, 0, 0])).toEqual([0, 0, -90])
  expect(Space.along([0, 0, 0])).toEqual([0, 0, 0])
  // What isn't a number gives a rotation that isn't one, which the world refuses, not a believable turn.
  for (const wrong of [
    [Number.NaN, 0, 0],
    [Number.POSITIVE_INFINITY, 0, 0],
  ] satisfies ReadonlyArray<Vec3>) {
    expect(Space.along(wrong).every(Number.isNaN)).toBe(true)
  }

  const pairs: ReadonlyArray<readonly [Vec3, Vec3]> = [
    ...directions.map((direction, index): readonly [Vec3, Vec3] => {
      const from: Vec3 = [(index % 7) - 3, (index % 5) - 2, (index % 3) - 1]
      return [from, add(from, scale(direction, 0.5 + (index % 4)))]
    }),
    [
      [1, 2, 3],
      [1, -2, 3],
    ],
    [
      [0, 0, 0],
      [0, 5, 0],
    ],
  ]
  for (const [a, b] of pairs) {
    // A mesh one unit long and wide, centered, spread with it, reaches from one to the other,
    // `width` across.
    const toWorld = Space.placement([{ ...Space.between(a, b, 0.2) }])
    expectNear(toWorld([0, -0.5, 0]), a)
    expectNear(toWorld([0, 0.5, 0]), b)
    expect(length(subtract(toWorld([0.5, 0, 0]), toWorld([0, 0, 0])))).toBeCloseTo(0.1, 9)
  }
})

const cone = Space.lathe({
  profile: [
    [0, 0],
    [0.2, 0],
    [0, 1],
  ],
})
const Aimed = spaceSource("aimed", { meshes: { ball: Space.sphere(), cone, rod: Space.cylinder() } })

it.effect.skipIf(!spaceReady)(
  "draws cones pointed at a mark from every side, one in a turned group, and a rod between two points",
  () =>
    Effect.gen(function* () {
      const size = 240
      const box = { x: 0, y: 0, width: size, height: size }
      const camera: Space.Camera = { position: [5, 3.5, 7], projection: { kind: "perspective", fov: 45 } }
      const mark: Vec3 = [0.3, 0.2, -0.1]
      // Cones faced at the mark, their tips, +y, turned to their fronts first: straight up and down
      // among them, one inside a turned and moved group, and one stood along its line instead.
      const pointers = [
        { from: add(mark, [2.2, 0, 0]), color: [255, 255, 0], by: "target" },
        { from: add(mark, [-2.2, 0, 0]), color: [0, 255, 255], by: "target" },
        { from: add(mark, [0, 2.2, 0]), color: [255, 0, 255], by: "target" },
        { from: add(mark, [0, -2.2, 0]), color: [0, 255, 0], by: "target" },
        { from: add(mark, [0, 0, 2.2]), color: [0, 0, 255], by: "group" },
        { from: add(mark, [1.3, 1.3, -1.3]), color: [255, 128, 0], by: "along" },
      ] as const
      const [a, b]: readonly [Vec3, Vec3] = [
        [-2.4, -1.6, 0.4],
        [-0.6, -1.9, 1.6],
      ]
      const flat = { unlit: true }
      const hex = (color: ReadonlyArray<number>) =>
        `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`
      const turn = { position: [1, -0.5, 0.3], rotation: [20, 75, -30] } as const satisfies Space.Placement
      const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
      yield* (yield* Aimed[PrepareId]).fill(canvas, {
        camera,
        background: "#202020",
        things: [
          { mesh: "ball", position: mark, scale: 0.3, color: "#FF0000", material: flat },
          ...pointers.map(({ from, color, by }): Space.Thing | Space.Group => {
            const thing = { mesh: "cone", color: hex(color), material: flat }
            if (by === "along") return { ...thing, position: from, rotation: Space.along(subtract(mark, from)) }
            if (by === "target") return { ...thing, position: from, rotation: [90, 0, 0], target: mark }
            // Where `from` is in the group's coordinates: the group only moves and turns it.
            const inGroup = Space.placement([turn])
            const back = (point: Vec3): Vec3 => {
              const [o, x, y, z] = [inGroup([0, 0, 0]), inGroup([1, 0, 0]), inGroup([0, 1, 0]), inGroup([0, 0, 1])]
              const d = subtract(point, o)
              return [dot(d, subtract(x, o)), dot(d, subtract(y, o)), dot(d, subtract(z, o))]
            }
            return {
              position: turn.position,
              rotation: turn.rotation,
              things: [{ ...thing, position: back(from), rotation: [90, 0, 0], target: mark }],
            }
          }),
          { mesh: "rod", ...Space.between(a, b, 0.12), color: "#FFFFFF", material: flat },
        ],
      })
      const at = (point: Vec3) => {
        const projected = Space.project(camera, box, point)
        const [x, y] = [Math.floor(projected?.x ?? 0), Math.floor(projected?.y ?? 0)]
        return [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
      }
      const background = [32, 32, 32, 255]
      expect(at(mark)).toEqual([255, 0, 0, 255])
      for (const { from, color } of pointers) {
        const toward = unit(subtract(mark, from))
        // On its body, past its tip short of the mark, and behind it.
        expect(at(add(from, scale(toward, 0.35)))).toEqual([...color, 255])
        expect(at(add(from, scale(toward, 1.6)))).toEqual(background)
        expect(at(add(from, scale(toward, -0.5)))).toEqual(background)
      }
      const span = unit(subtract(b, a))
      for (const inside of [scale(add(a, b), 0.5), add(a, scale(span, 0.15)), add(b, scale(span, -0.15))]) {
        expect(at(inside)).toEqual([255, 255, 255, 255])
      }
      for (const outside of [add(a, scale(span, -0.25)), add(b, scale(span, 0.25))]) {
        expect(at(outside)).toEqual(background)
      }
    }).pipe(Effect.provide(services)),
)
