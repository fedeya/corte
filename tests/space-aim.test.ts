import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte"
import { spaceBuild, withGpu } from "./support.ts"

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

it("aims a thing's front along a direction and its top toward up, as the source places it", () => {
  for (const forward of directions) {
    for (const up of [
      [0, 1, 0],
      [1, 0, 0],
      [0.3, -0.5, 0.8],
      [0, 0, -2],
    ] as const) {
      const toWorld = turned(Space.aim(forward, up))
      const [front, top, side] = [toWorld([0, 0, 1]), toWorld([0, 1, 0]), toWorld([1, 0, 0])]
      expectNear(front, unit(forward))
      expectNear(side, cross(top, front))
      if (length(cross(unit(up), unit(forward))) >= 1e-9) {
        // Its top is `up` made square to its front.
        expectNear(top, unit(subtract(unit(up), scale(unit(forward), dot(unit(forward), unit(up))))), 1e-8)
      } else {
        // `up` lies along the front: the least turn from facing +z, round the line square to both.
        const hinge = cross([0, 0, 1], unit(forward))
        if (length(hinge) > 1e-9) expectNear(toWorld(unit(hinge)), unit(hinge))
        expect(Math.abs(dot(top, front))).toBeLessThan(1e-9)
      }
    }
  }
  // Facing straight up it lies on its back, straight down on its face, and away on -z it's turned
  // round y. With no front, it isn't turned.
  expectNear(turned(Space.aim([0, 1, 0]))([0, 1, 0]), [0, 0, -1])
  expectNear(turned(Space.aim([0, -1, 0]))([0, 1, 0]), [0, 0, 1])
  expect(Space.aim([0, 0, -2], [0, 0, 1])).toEqual([0, 180, 0])
  expect(Space.aim([0, 0, 0])).toEqual([0, 0, 0])
  // The turns a person would write: a level front is a turn round y alone.
  expect(Space.aim([1, 0, 0])).toEqual([0, 90, 0])
  expect(Space.aim([0, 0, -1])).toEqual([0, 180, 0])
  for (let degrees = -179; degrees <= 180; degrees += 7) {
    const [x, y, z] = Space.aim([Math.sin((degrees * Math.PI) / 180), 0, Math.cos((degrees * Math.PI) / 180)])
    expect([x, z]).toEqual([0, 0])
    expect(y).toBeCloseTo(degrees, 9)
  }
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
    const { position, rotation, length: reach } = Space.between(a, b)
    expect(reach).toBeCloseTo(length(subtract(b, a)), 12)
    // A mesh one unit along y, centered, scaled to the length, reaches from one to the other.
    const toWorld = Space.placement([{ position, rotation, scale: [1, reach, 1] }])
    expectNear(toWorld([0, -0.5, 0]), a)
    expectNear(toWorld([0, 0.5, 0]), b)
  }
})

const cone = Space.lathe({
  profile: [
    [0, 0],
    [0.2, 0],
    [0, 1],
  ],
})
const Aimed = Space.source("aimed", {
  meshes: {
    ball: Space.sphere(),
    cone,
    // The cone laid with its tip to +z, its front.
    dart: Space.combine([{ mesh: cone, rotation: [90, 0, 0] }]),
    rod: Space.cylinder(),
  },
})

it.effect.skipIf(!spaceBuild)(
  "draws cones aimed at a mark pointing at it from every side, and a rod between two points",
  () =>
    Effect.gen(function* () {
      const size = 240
      const box = { x: 0, y: 0, width: size, height: size }
      const camera: Space.Camera = { position: [5, 3.5, 7], projection: { kind: "perspective", fov: 45 } }
      const mark: Vec3 = [0.3, 0.2, -0.1]
      // Darts aimed by their front, straight up and down among them, and a cone stood along its line.
      const pointers = [
        { mesh: "dart", from: add(mark, [2.2, 0, 0]), color: [255, 255, 0] },
        { mesh: "dart", from: add(mark, [-2.2, 0, 0]), color: [0, 255, 255] },
        { mesh: "dart", from: add(mark, [0, 2.2, 0]), color: [255, 0, 255] },
        { mesh: "dart", from: add(mark, [0, -2.2, 0]), color: [0, 255, 0] },
        { mesh: "dart", from: add(mark, [0, 0, 2.2]), color: [0, 0, 255] },
        { mesh: "cone", from: add(mark, [1.3, 1.3, -1.3]), color: [255, 128, 0] },
      ] as const
      const [a, b]: readonly [Vec3, Vec3] = [
        [-2.4, -1.6, 0.4],
        [-0.6, -1.9, 1.6],
      ]
      const rod = Space.between(a, b)
      const flat = { unlit: true }
      const hex = (color: ReadonlyArray<number>) =>
        `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`
      const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
      yield* (yield* Aimed.prepare).fill(canvas, {
        camera,
        background: "#202020",
        things: [
          { mesh: "ball", position: mark, scale: 0.3, color: "#FF0000", material: flat },
          ...pointers.map(({ mesh, from, color }): Space.Thing => ({
            mesh,
            position: from,
            rotation: mesh === "dart" ? Space.aim(subtract(mark, from)) : Space.along(subtract(mark, from)),
            color: hex(color),
            material: flat,
          })),
          {
            mesh: "rod",
            position: rod.position,
            rotation: rod.rotation,
            scale: [0.12, rod.length, 0.12],
            color: "#FFFFFF",
            material: flat,
          },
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
      for (const inside of [rod.position, add(a, scale(span, 0.15)), add(b, scale(span, -0.15))]) {
        expect(at(inside)).toEqual([255, 255, 255, 255])
      }
      for (const outside of [add(a, scale(span, -0.25)), add(b, scale(span, 0.25))]) {
        expect(at(outside)).toEqual(background)
      }
    }).pipe(Effect.provide(withGpu)),
)
