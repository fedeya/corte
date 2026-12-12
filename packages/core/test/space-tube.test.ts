import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// Tubes and sweeps: shapes carried along a path. A swept mesh lays out a ring of `segments + 1`
// vertices a point, the last a copy of the first where the texture's edges meet, then its caps.

type Vec3 = Space.Vec3

const vertex = (array: Float32Array, index: number, size = 3) =>
  Array.from(array.subarray(index * size, index * size + size))
const point = (mesh: Space.Mesh, index: number): Vec3 => {
  const [x = 0, y = 0, z = 0] = vertex(mesh.positions, index)
  return [x, y, z]
}
const normal = (mesh: Space.Mesh, index: number): Vec3 => {
  const [x = 0, y = 0, z = 0] = vertex(mesh.normals, index)
  return [x, y, z]
}
const uv = (mesh: Space.Mesh, index: number) => vertex(mesh.uvs ?? new Float32Array(), index, 2)
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: Vec3) => Math.hypot(...a)
const unit = (a: Vec3): Vec3 => {
  const size = length(a)
  return [a[0] / size, a[1] / size, a[2] / size]
}
const degrees = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180) / Math.PI

/** Every number finite, and every normal one long. */
const sound = (mesh: Space.Mesh) => {
  for (const array of [mesh.positions, mesh.normals, mesh.uvs ?? new Float32Array()]) {
    expect(array.every(Number.isFinite)).toBe(true)
  }
  for (let index = 0; index < mesh.normals.length / 3; index++) {
    expect(Math.abs(length(normal(mesh, index)) - 1)).toBeLessThan(1e-4)
  }
}

/** Every triangle faces the way its corners' normals do. */
const facesOutward = (mesh: Space.Mesh) => {
  for (let index = 0; index < mesh.triangles.length; index += 3) {
    const [a = 0, b = 0, c = 0] = mesh.triangles.subarray(index, index + 3)
    const facing = cross(minus(point(mesh, b), point(mesh, a)), minus(point(mesh, c), point(mesh, a)))
    for (const corner of [a, b, c]) expect(dot(facing, normal(mesh, corner))).toBeGreaterThan(0)
  }
}

/** Whether the surface has no holes: welded by position, every edge is two triangles', one each way. */
const watertight = (mesh: Space.Mesh) => {
  const key = (index: number) =>
    point(mesh, index)
      .map((value) => Math.round(value * 1e4))
      .join()
  const edges = new Map<string, number>()
  for (let index = 0; index < mesh.triangles.length; index += 3) {
    const corners = Array.from(mesh.triangles.subarray(index, index + 3), key)
    corners.forEach((from, corner) => {
      const to = corners[(corner + 1) % 3] ?? ""
      edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1)
    })
  }
  return [...edges].every(([edge, count]) => {
    const [from, to] = edge.split(">")
    return count === 1 && edges.get(`${to}>${from}`) === 1
  })
}

/** The ring of vertices at a point of the path, its seam's copy left out. */
const ring = (mesh: Space.Mesh, at: number, segments: number) => {
  expect((at + 1) * (segments + 1)).toBeLessThanOrEqual(mesh.positions.length / 3)
  return Array.from({ length: segments }, (_, side) => at * (segments + 1) + side)
}

const helix = (turns: number, steps: number): ReadonlyArray<Vec3> =>
  Array.from({ length: turns * steps + 1 }, (_, index) => {
    const angle = (index / steps) * Math.PI * 2
    return [Math.cos(angle), index / steps / 2, Math.sin(angle)]
  })

it("sweeps a straight tube as a cylinder's side, its normals straight out", () => {
  const tube = Space.tube({
    points: [
      [0, -0.5, 0],
      [0, 0.5, 0],
    ],
    radius: 0.5,
    segments: 32,
    caps: false,
  })
  const cylinder = Space.cylinder({ radius: 0.5, height: 1, segments: 32 })
  expect(tube.positions.length / 3).toBe(2 * 33)
  sound(tube)
  facesOutward(tube)
  const sides = Array.from({ length: cylinder.positions.length / 3 }, (_, index) => index).filter(
    (index) => Math.abs(Math.hypot(point(cylinder, index)[0], point(cylinder, index)[2]) - 0.5) < 1e-6,
  )
  for (let index = 0; index < tube.positions.length / 3; index++) {
    const [x, y, z] = point(tube, index)
    expect(Math.abs(Math.hypot(x, z) - 0.5)).toBeLessThan(1e-6)
    expect(Math.abs(Math.abs(y) - 0.5)).toBeLessThan(1e-6)
    // Straight out from the axis.
    expect(degrees(normal(tube, index), [x, 0, z])).toBeLessThan(1e-3)
    // Where the cylinder has a vertex, and its normal there, which leans a little with the way its
    // quads are split.
    const same = sides.filter((other) => length(minus(point(cylinder, other), [x, y, z])) < 1e-6)
    expect(same.length).toBeGreaterThan(0)
    expect(Math.min(...same.map((other) => degrees(normal(cylinder, other), normal(tube, index))))).toBeLessThan(2.5)
  }
  // And every vertex of the cylinder's side is one of the tube's.
  const key = (position: Vec3) => position.map((value) => Math.round(value * 1e5)).join()
  const tubed = new Set(Array.from({ length: tube.positions.length / 3 }, (_, index) => key(point(tube, index))))
  for (const index of sides) {
    if (Math.abs(normal(cylinder, index)[1]) < 0.5) expect(tubed.has(key(point(cylinder, index)))).toBe(true)
  }
})

it("carries its frame along a helix without flipping or twisting more than the path turns", () => {
  const segments = 12
  const points = helix(3, 40)
  const mesh = Space.tube({ points, radius: 0.1, segments, caps: false })
  sound(mesh)
  facesOutward(mesh)
  for (let at = 0; at + 1 < points.length; at++) {
    const [here = 0] = ring(mesh, at, segments)
    const [there = 0] = ring(mesh, at + 1, segments)
    const [from = [0, 0, 0], to = [0, 0, 0]] = [points[at], points[at + 1]]
    const before = minus(point(mesh, here), from)
    const after = minus(point(mesh, there), to)
    // A ring's vertices are its radius from its point, a little more across the bend, where it's
    // cut on the miter: at most 1 / cos 4.5° as far.
    expect(Math.abs(length(before) - 0.1)).toBeLessThan(0.1 * (1 / Math.cos(Math.PI / 40) - 1) + 1e-6)
    // The frame turns no more than the path does: a step of 9° round a helix this steep.
    expect(degrees(before, after)).toBeLessThan(10)
  }
})

it("keeps its width round a sharp corner, and doesn't break where the path turns back on itself", () => {
  const segments = 16
  const corner = Space.tube({
    points: [
      [-1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
    ],
    radius: 0.2,
    segments,
  })
  sound(corner)
  facesOutward(corner)
  expect(watertight(corner)).toBe(true)
  // The ring at the corner is cut on the miter: as far from the way in as from the way out.
  for (const index of ring(corner, 1, segments)) {
    const [x, y, z] = point(corner, index)
    expect(Math.hypot(y, z)).toBeCloseTo(0.2, 5)
    expect(Math.hypot(x, z)).toBeCloseTo(0.2, 5)
  }
  // Rings either side of the corner keep their seams on the same side.
  const [first = 0] = ring(corner, 0, segments)
  const [last = 0] = ring(corner, 2, segments)
  expect(dot(minus(point(corner, first), [-1, 0, 0]), minus(point(corner, last), [0, 1, 0]))).toBeGreaterThan(0)

  for (const points of [
    [
      [-1, 0, 0],
      [0, 0, 0],
      [-0.9, 0.5, 0],
    ],
    [
      [-1, 0, 0],
      [0, 0, 0],
      [-1, 0, 0],
    ],
    [
      [0, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [0, 1, 0],
      [0, 2, 0.001],
    ],
  ] satisfies ReadonlyArray<ReadonlyArray<Vec3>>) {
    const mesh = Space.tube({ points, radius: 0.1 })
    sound(mesh)
    expect(mesh.triangles.length).toBeGreaterThan(0)
  }
  expect(Space.tube({ points: [[0, 0, 0]] }).triangles.length).toBe(0)
})

it("runs its texture round from 0 to 1 and along it by length, as many times as it repeats", () => {
  const segments = 8
  const points: ReadonlyArray<Vec3> = [
    [0, 0, 0],
    [1, 0, 0],
    [1.5, 0, 0],
    [4, 0, 0],
  ]
  const mesh = Space.tube({ points, segments, caps: false })
  for (let at = 0; at < points.length; at++) {
    const vertices = Array.from({ length: segments + 1 }, (_, side) => at * (segments + 1) + side)
    vertices.forEach((index, side) => expect(uv(mesh, index)[0]).toBeCloseTo(side / segments, 6))
    for (const index of vertices) expect(uv(mesh, index)[1]).toBeCloseTo((points[at]?.[0] ?? 0) / 4, 6)
  }
  // Its seam beneath, and its middle along the top.
  expect(point(mesh, 0)[1]).toBeCloseTo(-0.1, 6)
  expect(point(mesh, segments / 2)[1]).toBeCloseTo(0.1, 6)
  const repeated = Space.tube({ points, segments, caps: false, repeat: [2, 3] })
  expect(uv(repeated, segments)).toEqual([expect.closeTo(2, 6), 0])
  expect(uv(repeated, (points.length - 1) * (segments + 1))).toEqual([0, expect.closeTo(3, 6)])
})

it("caps its ends shut, comes to a point where it's 0 wide, and leaves them open when asked", () => {
  const points = helix(1, 24)
  const capped = Space.tube({ points, radius: 0.2 })
  sound(capped)
  facesOutward(capped)
  expect(watertight(capped)).toBe(true)
  expect(capped.doubleSided).toBeUndefined()

  // A horn: a point at its mouthpiece and a bell at the far end.
  const horn = Space.tube({ points, radius: (along) => 0.3 * along ** 2 })
  sound(horn)
  expect(watertight(horn)).toBe(true)

  const open = Space.tube({ points, radius: 0.2, caps: false })
  expect(watertight(open)).toBe(false)
  expect(open.doubleSided).toBe(true)

  // A loop has no ends to cap, written out or passed whole.
  // @ts-expect-error: `caps` has no place on a loop.
  Space.tube({ points, closed: true, caps: true })
  const loop = { points, closed: true, caps: true } as const
  // @ts-expect-error: `caps` has no place on a loop.
  Space.sweep({
    ...loop,
    shape: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  })
  // @ts-expect-error: `caps` has no place on a loop.
  Space.tube(loop)
})

it("tapers by how far along it is, however many points the path has", () => {
  const segments = 8
  const taper = (along: number) => 0.3 * (1 - along) + 0.05
  // Uneven steps, so a taper by point would differ from one by length.
  const path = (count: number) =>
    Array.from({ length: count }, (_, index): Vec3 => [4 * (index / (count - 1)) ** 2, 0, 0])
  for (const count of [3, 5, 17, 101]) {
    const points = path(count)
    const mesh = Space.tube({ points, radius: taper, segments, caps: false })
    points.forEach(([x], at) => {
      for (const index of ring(mesh, at, segments)) {
        const [, y, z] = point(mesh, index)
        expect(Math.hypot(y, z)).toBeCloseTo(taper(x / 4), 6)
      }
    })
  }
})

it("folds back where its path turns straight back, as it does a hair short of that", () => {
  const segments = 12
  const exact = Space.tube({
    points: [
      [-1, 0, 0],
      [0, 0, 0],
      [-1, 0, 0],
    ],
    radius: 0.2,
    segments,
    caps: false,
  })
  sound(exact)
  const near = ([x, y, z]: Vec3) =>
    Space.tube({
      points: [
        [-1, 0, 0],
        [0, 0, 0],
        [-1 + x, y, z],
      ],
      radius: 0.2,
      segments,
      caps: false,
    })
  // Turned straight back, it's what it is a hair short of that, bending up.
  const up = near([0, 1e-3, 0])
  for (let index = 0; index < exact.positions.length; index++) {
    expect(Math.abs((exact.positions[index] ?? 0) - (up.positions[index] ?? 0))).toBeLessThan(1e-2)
  }
  // However it comes back, the way back is a tube, not a flat ribbon: halfway along it, the
  // middle of each pair of its rings' vertices is never on the path.
  for (const mesh of [exact, up, near([0, -1e-3, 0]), near([0, 0, 1e-3])]) {
    const [here, there] = [ring(mesh, 1, segments), ring(mesh, 2, segments)]
    here.forEach((index, side) => {
      const [a, b] = [point(mesh, index), point(mesh, there[side] ?? 0)]
      expect(Math.hypot(a[1] + b[1], a[2] + b[2]) / 2).toBeGreaterThan(0.09)
    })
  }
})

it("closes a loop, its last ring on its first, however the loop twists", () => {
  const segments = 10
  // A trefoil knot: the frame comes round a loop of it turned, and is turned back along the way.
  const steps = 120
  const knot = Array.from({ length: steps }, (_, index): Vec3 => {
    const t = (index / steps) * Math.PI * 2
    return [Math.sin(t) + 2 * Math.sin(2 * t), Math.cos(t) - 2 * Math.cos(2 * t), -Math.sin(3 * t)]
  })
  const mesh = Space.tube({ points: knot, radius: 0.3, segments, closed: true })
  sound(mesh)
  facesOutward(mesh)
  expect(watertight(mesh)).toBe(true)
  expect(mesh.doubleSided).toBeUndefined()
  const [first, last] = [ring(mesh, 0, segments), ring(mesh, steps, segments)]
  first.forEach((index, side) => {
    const other = last[side] ?? 0
    expect(length(minus(point(mesh, index), point(mesh, other)))).toBeLessThan(1e-6)
    expect(degrees(normal(mesh, index), normal(mesh, other))).toBeLessThan(1e-3)
    expect(uv(mesh, other)[1]).toBe(1)
  })
  for (let at = 0; at < steps; at++) {
    const [here = 0] = ring(mesh, at, segments)
    const [there = 0] = ring(mesh, at + 1, segments)
    expect(
      degrees(
        minus(point(mesh, here), knot[at] ?? [0, 0, 0]),
        minus(point(mesh, there), knot[(at + 1) % steps] ?? [0, 0, 0]),
      ),
    ).toBeLessThan(20)
  }
  // Its first point repeated at its end changes nothing.
  const repeated = Space.tube({ points: [...knot, knot[0] ?? [0, 0, 0]], radius: 0.3, segments, closed: true })
  expect(repeated.positions).toEqual(mesh.positions)
  // A loop of two points has no way round, so it's a straight piece, shut at both ends.
  expect(
    watertight(
      Space.tube({
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        closed: true,
      }),
    ),
  ).toBe(true)
})

it("sweeps any shape, sharp where it turns more than 30° or a point repeats, smooth elsewhere", () => {
  // An I-section rail along a quarter circle: its corners are square, so they stay sharp.
  const section: ReadonlyArray<readonly [number, number]> = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, -0.35],
    [0.12, -0.35],
    [0.12, 0.35],
    [0.5, 0.35],
    [0.5, 0.5],
    [-0.5, 0.5],
    [-0.5, 0.35],
    [-0.12, 0.35],
    [-0.12, -0.35],
    [-0.5, -0.35],
  ]
  const points = Array.from({ length: 17 }, (_, index): Vec3 => {
    const angle = ((index / 16) * Math.PI) / 2
    return [3 * Math.cos(angle), 0, -3 * Math.sin(angle)]
  })
  const rail = Space.sweep({ points, shape: section, scale: 0.1 })
  // Its corners repeated by hand, the same surface.
  const corners = (mesh: Space.Mesh) =>
    Array.from({ length: mesh.positions.length / 3 }, (_, index) => point(mesh, index).join()).sort()
  expect(corners(Space.sweep({ points, shape: section.flatMap((corner) => [corner, corner]), scale: 0.1 }))).toEqual(
    corners(rail),
  )
  sound(rail)
  facesOutward(rail)
  expect(watertight(rail)).toBe(true)
  // Its flanges stay level: every wall's normal is level or straight up or down.
  for (let index = 0; index < rail.normals.length / 3; index++) {
    const [, y] = normal(rail, index)
    expect(Math.min(Math.abs(y), Math.abs(Math.abs(y) - 1))).toBeLessThan(1e-6)
  }
  // Drawn either way round, the same mesh; a square swept straight is a box's sides.
  const square: ReadonlyArray<readonly [number, number]> = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ]
  const straight: ReadonlyArray<Vec3> = [
    [0, 0, -0.5],
    [0, 0, 0.5],
  ]
  const box = Space.sweep({ points: straight, shape: square })
  expect(
    Space.sweep({ points: straight, shape: [square[0] ?? [0, 0], ...square.slice(1).reverse()] }).positions,
  ).toEqual(box.positions)
  expect(watertight(box)).toBe(true)
  // A square's corners are sharp, as an extruded square's are: each normal square to its face.
  for (let index = 0; index < 2 * 9; index++) expect(Math.max(...normal(box, index).map(Math.abs))).toBeCloseTo(1, 5)
  // A shape of 16 sides turns 22.5° at a corner, so it shades round: a corner's normal points out
  // through it.
  const sides = 16
  const round = Array.from({ length: sides }, (_, side) => {
    const angle = (side / sides) * Math.PI * 2
    return [Math.cos(angle), Math.sin(angle)] as const
  })
  const smooth = Space.sweep({ points: straight, shape: round, caps: false })
  expect(watertight(Space.sweep({ points: straight, shape: round }))).toBe(true)
  for (let index = 0; index < sides; index++) {
    const [x, y] = point(smooth, index)
    expect(degrees(normal(smooth, index), [x, y, 0])).toBeLessThan(1e-3)
  }
  expect(smooth.positions.length / 3).toBe(2 * (sides + 1))
  // One of its points repeated, it's sharp there alone.
  const edged = Space.sweep({ points: straight, shape: [round[0] ?? [1, 0], ...round], caps: false })
  expect(edged.positions.length / 3).toBe(2 * (sides + 2))
})

// On the GPU: a tube is drawn where a cylinder laid along it is, and its texture shows upright and
// the right way round seen from outside.

/** Its four quarters red, blue, green and yellow, seen from the front, in a band two texels wide. */
const quarters: Space.Texture = {
  width: 4,
  height: 2,
  rgba: Uint8Array.from(
    [
      [0, 0, 0],
      [255, 0, 0],
      [0, 0, 255],
      [0, 0, 0],
      [0, 0, 0],
      [0, 255, 0],
      [255, 255, 0],
      [0, 0, 0],
    ].flatMap((color) => [...color, 255]),
  ),
  sampling: "pixelated",
}

const Tubes = spaceSource("tubes", {
  meshes: {
    rail: Space.tube({
      points: [
        [-1.2, 0, 0],
        [1.2, 0, 0],
      ],
      radius: 0.2,
      segments: 48,
    }),
    rod: Space.cylinder({ radius: 0.2, height: 2.4, segments: 48 }),
    pole: Space.tube({
      points: [
        [0, 1, 0],
        [0, -1, 0],
      ],
      radius: 0.5,
      segments: 48,
      up: [0, 0, 1],
    }),
  },
  textures: { quarters },
})

/** Draws worlds of the tubes into fresh canvases `size` square, from one prepared source. */
const painter = Effect.gen(function* () {
  const { fill } = yield* Tubes[PrepareId]
  return (world: Space.World, size = 100) =>
    Effect.gen(function* () {
      const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
      yield* fill(canvas, world)
      const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]
      return { canvas, at }
    })
})

const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2.5 } }

it.effect.skipIf(!spaceReady)("draws a tube where a cylinder laid along it is", () =>
  Effect.gen(function* () {
    const drawn = yield* painter
    const light = { direction: [0.3, 0.6, 1], ambient: 0.3 } as const
    const tube = yield* drawn({ camera: front, light, things: [{ mesh: "rail", color: "#FFFFFF" }] })
    const rod = yield* drawn({
      camera: front,
      light,
      things: [{ mesh: "rod", color: "#FFFFFF", rotation: [0, 0, 90] }],
    })
    let differ = 0
    for (let index = 3; index < tube.canvas.rgba.length; index += 4) {
      if (tube.canvas.rgba[index] !== rod.canvas.rgba[index]) differ++
    }
    expect(differ).toBeLessThan(8)
    expect(tube.at(50, 50)[3]).toBe(255)
    expect(tube.at(50, 40)[3]).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows a tube's texture upright and the right way round seen from outside", () =>
  Effect.gen(function* () {
    const drawn = yield* painter
    const { at } = yield* drawn({
      camera: front,
      things: [{ mesh: "pole", color: "#FFFFFF", texture: "quarters", material: { unlit: true } }],
    })
    expect(at(40, 30).slice(0, 3)).toEqual([255, 0, 0])
    expect(at(60, 30).slice(0, 3)).toEqual([0, 0, 255])
    expect(at(40, 70).slice(0, 3)).toEqual([0, 255, 0])
    expect(at(60, 70).slice(0, 3)).toEqual([255, 255, 0])
  }).pipe(Effect.provide(services)),
)
