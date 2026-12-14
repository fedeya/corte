import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import { Space } from "corte-video"

// Walls given to open surfaces. Thickened, a mesh holds its own vertices first, then a copy of
// each behind them, then the rim's, two for each corner of each open edge.

type Vec3 = Space.Vec3

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scaled = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: Vec3) => Math.hypot(...a)
const point = (mesh: Space.Mesh, index: number): Vec3 => [
  mesh.positions[index * 3] ?? 0,
  mesh.positions[index * 3 + 1] ?? 0,
  mesh.positions[index * 3 + 2] ?? 0,
]
const normal = (mesh: Space.Mesh, index: number): Vec3 => [
  mesh.normals[index * 3] ?? 0,
  mesh.normals[index * 3 + 1] ?? 0,
  mesh.normals[index * 3 + 2] ?? 0,
]
const vertices = (mesh: Space.Mesh) => mesh.positions.length / 3
const triangles = (mesh: Space.Mesh, from = 0, to = mesh.triangles.length / 3) =>
  Array.from({ length: to - from }, (_, offset) => {
    const index = from + offset
    const [a = 0, b = 0, c = 0] = mesh.triangles.subarray(index * 3, index * 3 + 3)
    return [a, b, c] as const
  })
const corners = (mesh: Space.Mesh, [a, b, c]: readonly [number, number, number]) =>
  [point(mesh, a), point(mesh, b), point(mesh, c)] as const

/** Where a mesh reaches, least and most on each axis. */
const bounds = (mesh: Space.Mesh) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < vertices(mesh); index++) {
    point(mesh, index).forEach((value, axis) => {
      low[axis] = Math.min(low[axis] ?? 0, value)
      high[axis] = Math.max(high[axis] ?? 0, value)
    })
  }
  return { low, high }
}

const key = (at: Vec3) => at.map((value) => Math.round(value * 1e5)).join()

/** Closed: welded by position, every edge is two triangles', one each way. */
const closed = (mesh: Space.Mesh, identify = key) => {
  const edges = new Map<string, number>()
  for (const triangle of triangles(mesh)) {
    const keys = corners(mesh, triangle).map(identify)
    keys.forEach((from, corner) => {
      const to = keys[(corner + 1) % 3] ?? ""
      if (from === to) return
      edges.set(`${from}|${to}`, (edges.get(`${from}|${to}`) ?? 0) + 1)
    })
  }
  return [...edges].every(([edge, count]) => {
    const [from, to] = edge.split("|")
    return count === 1 && edges.get(`${to}|${from}`) === 1
  })
}

/** The open edges of a surface, welded by position. */
const openEdges = (mesh: Space.Mesh) => {
  const edges = new Set<string>()
  for (const triangle of triangles(mesh)) {
    const keys = corners(mesh, triangle).map(key)
    keys.forEach((from, corner) => {
      const to = keys[(corner + 1) % 3] ?? ""
      if (from !== to) edges.add(`${from}|${to}`)
    })
  }
  return [...edges].filter((edge) => {
    const [from, to] = edge.split("|")
    return !edges.has(`${to}|${from}`)
  })
}

/** The volume a closed surface holds, positive when it faces out. */
const volume = (mesh: Space.Mesh) =>
  triangles(mesh).reduce((sum, triangle) => {
    const [a, b, c] = corners(mesh, triangle)
    return sum + dot(a, cross(b, c)) / 6
  }, 0)

const area = (mesh: Space.Mesh) =>
  triangles(mesh).reduce((sum, triangle) => {
    const [a, b, c] = corners(mesh, triangle)
    return sum + length(cross(minus(b, a), minus(c, a))) / 2
  }, 0)

/** The point of triangle a b c nearest p, as Ericson's Real-Time Collision Detection finds it. */
const nearest = (p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 => {
  const [ab, ac, ap] = [minus(b, a), minus(c, a), minus(p, a)]
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)]
  if (d1 <= 0 && d2 <= 0) return a
  const bp = minus(p, b)
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)]
  if (d3 >= 0 && d4 <= d3) return b
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return plus(a, scaled(ab, d1 / (d1 - d3)))
  const cp = minus(p, c)
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)]
  if (d6 >= 0 && d5 <= d6) return c
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return plus(a, scaled(ac, d2 / (d2 - d6)))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    return plus(b, scaled(minus(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))))
  }
  const denominator = 1 / (va + vb + vc)
  return plus(a, plus(scaled(ab, vb * denominator), scaled(ac, vc * denominator)))
}

/** How far `p` is from the nearest of a mesh's triangles. */
const distance = (p: Vec3, surface: Space.Mesh) =>
  triangles(surface).reduce((best, triangle) => {
    const [a, b, c] = corners(surface, triangle)
    return Math.min(best, length(minus(p, nearest(p, a, b, c))))
  }, Infinity)

/**
 * The section of a mesh's triangles through the plane z = `at`: the segments it cuts, chained into
 * lines, each closed when its last point is its first.
 */
const section = (mesh: Space.Mesh, at: number, list = triangles(mesh)) => {
  const segments: Array<readonly [Vec3, Vec3]> = []
  for (const triangle of list) {
    const points = corners(mesh, triangle)
    const crossings: Array<Vec3> = []
    points.forEach((from, corner) => {
      const to = points[(corner + 1) % 3] ?? from
      const [s, e] = [from[2] - at, to[2] - at]
      if ((s < 0 && e >= 0) || (s >= 0 && e < 0)) crossings.push(plus(from, scaled(minus(to, from), s / (s - e))))
    })
    const [first, second] = crossings
    if (first !== undefined && second !== undefined) segments.push([first, second])
  }
  const lines: Array<Array<Vec3>> = []
  const left = new Set(segments.keys())
  const near = (a: Vec3, b: Vec3) => length(minus(a, b)) < 1e-6
  while (left.size > 0) {
    const [start = 0] = left
    left.delete(start)
    const [from, to] = segments[start] ?? [
      [0, 0, 0],
      [0, 0, 0],
    ]
    const line = [from, to]
    for (let grew = true; grew;) {
      grew = false
      for (const index of left) {
        const [a, b] = segments[index] ?? [from, to]
        const [head, tail] = [line[0] ?? from, line.at(-1) ?? to]
        if (near(a, tail)) line.push(b)
        else if (near(b, tail)) line.push(a)
        else if (near(b, head)) line.unshift(a)
        else if (near(a, head)) line.unshift(b)
        else continue
        left.delete(index)
        grew = true
      }
    }
    lines.push(line)
  }
  return lines.map((line) => ({ line, closed: near(line[0] ?? [0, 0, 0], line.at(-1) ?? [1, 1, 1]) }))
}

/**
 * A housing like a product's shell: rounded-rectangle sections, a straight skirt at its open base
 * and a dome to a point at its top, `width` across at the base, in `rings` sections up the dome.
 */
const housing = (width = 1, rings = 12, round = 48) => {
  const ring = (y: number, scale: number) =>
    Array.from({ length: round }, (_, i) => {
      const angle = (i / round) * Math.PI * 2
      const [x, z] = [Math.cos(angle), Math.sin(angle)]
      const reach = (1 + (1 / Math.max(Math.abs(x), Math.abs(z)) - 1) * 0.4) * scale
      return [x * reach * width, y, z * reach * 0.6] as const
    })
  return Space.loft({
    sections: [
      ring(0, 1),
      ...Array.from({ length: rings + 1 }, (_, k) => {
        const turn = (k / rings) * (Math.PI / 2)
        return ring(0.2 + 0.4 * Math.sin(turn), k === rings ? 0 : Math.cos(turn) ** 0.6)
      }),
    ],
    caps: false,
  })
}

/** The triangles of a mesh with three corners apart: a lathe's at its axis meet in a point. */
const solidTriangles = (mesh: Space.Mesh) =>
  triangles(mesh).filter((triangle) => new Set(corners(mesh, triangle).map(key)).size === 3).length

/** A cup turned on a lathe: a round foot, a belly, and a rim it's open at. */
const cup = Space.lathe({
  profile: [
    [0, 0],
    [0.3, 0],
    [0.36, 0.05],
    [0.42, 0.3],
    [0.45, 0.6],
    [0.48, 0.8],
  ],
})

/** A surface given a wall, which it must take. */
const thickened = (mesh: Space.Mesh, wall: Space.Wall) => Result.getOrThrow(Space.thicken(mesh, wall))

/**
 * Why `Space.thicken` refuses a wall: its error, checked to give `reason` and to say each of
 * `fragments` in its message.
 */
const refused = (
  made: Result.Result<Space.Mesh, Space.ThickenError>,
  reason: Space.ThickenError["reason"],
  ...fragments: ReadonlyArray<string>
): Space.ThickenError => {
  if (Result.isSuccess(made)) throw new Error("Space.thicken made a mesh it should have refused")
  const error = made.failure
  expect(error._tag).toBe("ThickenError")
  expect(error.reason).toBe(reason)
  expect(error.message.startsWith("Space.thicken: ")).toBe(true)
  for (const fragment of fragments) expect(error.message).toContain(fragment)
  return error
}

describe("Space.thicken", () => {
  it("makes a closed solid of an open housing, its wall as thick as asked all over", () => {
    const skin = housing()
    const wall = thickened(skin, { thickness: 0.03 })
    expect(closed(wall)).toBe(true)
    expect(wall.doubleSided).toBeUndefined()
    // The face is the surface as it was; the wall goes behind it.
    for (let index = 0; index < vertices(skin); index++) {
      expect(length(minus(point(wall, index), point(skin, index)))).toBeLessThan(1e-6)
      expect(normal(wall, index)).toEqual(normal(skin, index))
    }
    expect(bounds(wall)).toEqual(bounds(skin))
    // Every point of the back is 0.03 from the face, measured to the nearest of its triangles.
    for (let index = vertices(skin); index < 2 * vertices(skin); index++) {
      expect(distance(point(wall, index), skin)).toBeCloseTo(0.03, 3)
    }
    // A thin wall holds about its area times its thickness.
    expect(volume(wall) / (area(skin) * 0.03)).toBeGreaterThan(0.95)
    expect(volume(wall) / (area(skin) * 0.03)).toBeLessThan(1.01)
  })

  it("keeps the wall under a revision of the outline and the thickness", () => {
    for (const [width, thickness] of [
      [1, 0.03],
      [1.3, 0.05],
      [0.8, 0.012],
    ] as const) {
      const skin = housing(width)
      const wall = thickened(skin, { thickness })
      expect(closed(wall)).toBe(true)
      expect(bounds(wall).high[0]).toBeCloseTo(bounds(skin).high[0] ?? 0, 6)
      const back = Array.from({ length: vertices(skin) }, (_, index) =>
        distance(point(wall, vertices(skin) + index), skin),
      )
      expect(Math.min(...back)).toBeGreaterThan(thickness * 0.99)
      expect(Math.max(...back)).toBeLessThan(thickness * 1.01)
    }
  })

  it("cuts a continuous section: one closed outline of the wall, as thick as the wall", () => {
    const skin = housing()
    const wall = thickened(skin, { thickness: 0.03 })
    // A plane across the housing, a little off its middle so no corner sits on it.
    const cut = section(wall, 0.0123)
    expect(cut).toHaveLength(1)
    expect(cut[0]?.closed).toBe(true)
    // Across the cut, the face's outline and the back's are a wall apart everywhere.
    const faceLine = section(skin, 0.0123)[0]?.line ?? []
    const back = triangles(wall, triangles(skin).length, 2 * triangles(skin).length)
    const backLine = section(wall, 0.0123, back)[0]?.line ?? []
    const gaps = faceLine.map((at) =>
      backLine.reduce((best, from, index) => {
        const to = backLine[index + 1]
        if (to === undefined) return best
        const along = Math.max(
          0,
          Math.min(1, dot(minus(at, from), minus(to, from)) / dot(minus(to, from), minus(to, from))),
        )
        return Math.min(best, length(minus(at, plus(from, scaled(minus(to, from), along)))))
      }, Infinity),
    )
    expect(Math.min(...gaps)).toBeGreaterThan(0.0295)
    expect(Math.max(...gaps)).toBeLessThan(0.0305)
  })

  it("joins face and back with a rim round each open edge, square to the surface", () => {
    const skin = housing()
    const edges = openEdges(skin)
    expect(edges).toHaveLength(48)
    const wall = thickened(skin, { thickness: 0.03 })
    const rim = triangles(wall, 2 * triangles(skin).length)
    expect(rim).toHaveLength(2 * edges.length)
    // The rim's face edge is the surface's open edge; it runs down from there through the wall.
    const rimVertices = Array.from({ length: vertices(wall) - 2 * vertices(skin) }, (_, i) => 2 * vertices(skin) + i)
    const boundary = new Set(edges.flatMap((edge) => edge.split("|")))
    for (const index of rimVertices) {
      const uv = [wall.uvs?.[index * 2], wall.uvs?.[index * 2 + 1]]
      if (uv[1] === 0) expect(boundary.has(key(point(wall, index)))).toBe(true)
      // The base is level and its skirt nearly straight up: the rim faces down.
      expect(normal(wall, index)[1]).toBeLessThan(-0.99)
      expect(point(wall, index)[1]).toBeCloseTo(0, 2)
    }
    // Its texture runs once round and once across.
    const us = rimVertices.map((index) => wall.uvs?.[index * 2] ?? -1)
    expect(Math.min(...us)).toBe(0)
    expect(Math.max(...us)).toBeCloseTo(1, 6)
  })

  it("puts the wall in front of the surface, or half each way", () => {
    const skin = housing()
    const front = thickened(skin, { thickness: 0.03, side: "front" })
    const center = thickened(skin, { thickness: 0.03, side: "center" })
    expect(closed(front)).toBe(true)
    expect(closed(center)).toBe(true)
    // In front, the surface is the wall's back.
    for (let index = 0; index < vertices(skin); index++) {
      const back = point(front, vertices(skin) + index)
      point(skin, index).forEach((value, axis) => expect(back[axis]).toBeCloseTo(value, 6))
    }
    expect(bounds(front).high[0]).toBeCloseTo((bounds(skin).high[0] ?? 0) + 0.03, 3)
    expect(bounds(center).high[0]).toBeCloseTo((bounds(skin).high[0] ?? 0) + 0.015, 3)
    expect(volume(front)).toBeGreaterThan(volume(thickened(skin, { thickness: 0.03 })))
  })

  it("thickens a turned cup, open at its rim, and keeps its texture on the inside", () => {
    const wall = thickened(cup, { thickness: 0.02 })
    expect(closed(wall)).toBe(true)
    expect(volume(wall)).toBeGreaterThan(0)
    // The lathe's seam doesn't open: only the rim is open, one ring of 32 edges.
    expect(openEdges(cup)).toHaveLength(32)
    expect(triangles(wall).length).toBe(2 * solidTriangles(cup) + 64)
    for (let index = vertices(cup); index < 2 * vertices(cup); index++) {
      expect(distance(point(wall, index), cup)).toBeCloseTo(0.02, 3)
      // The inside shows the outside's texture coordinates, and faces the other way.
      const own = index - vertices(cup)
      expect(wall.uvs?.[index * 2]).toBe(cup.uvs?.[own * 2])
      expect(wall.uvs?.[index * 2 + 1]).toBe(cup.uvs?.[own * 2 + 1])
      expect(dot(normal(wall, index), normal(cup, own))).toBeCloseTo(-1, 6)
    }
    // A crease keeps the wall as thick on both sides: the foot's edge, where the base turns up.
    const foot = Array.from({ length: vertices(cup) }, (_, index) => index).filter(
      (index) => Math.abs(point(cup, index)[1]) < 1e-9 && Math.hypot(point(cup, index)[0], point(cup, index)[2]) > 0.29,
    )
    expect(foot.length).toBeGreaterThan(0)
    for (const index of foot) {
      const inside = point(wall, vertices(cup) + index)
      expect(inside[1]).toBeCloseTo(0.02, 4)
    }
  })

  it("hollows a closed surface, with no rim", () => {
    const ball = Space.sphere({ radius: 0.5 })
    const shell = thickened(ball, { thickness: 0.05 })
    expect(closed(shell)).toBe(true)
    expect(triangles(shell).length).toBe(2 * solidTriangles(ball))
    expect(volume(shell) / (volume(ball) - volume(Space.sphere({ radius: 0.45 })))).toBeCloseTo(1, 1)
  })

  it("thickens a flat sheet into a slab with sharp corners", () => {
    const sheet = Space.plane({ width: 2, height: 1 })
    const slab = thickened(sheet, { thickness: 0.1, side: "center" })
    expect(closed(slab)).toBe(true)
    expect(volume(slab)).toBeCloseTo(0.2, 6)
    const { low, high } = bounds(slab)
    expect([low[2], high[2]]).toEqual([expect.closeTo(-0.05, 6), expect.closeTo(0.05, 6)])
    // Each side of the rim faces its own way: the corners stay sharp.
    const rim = Array.from({ length: vertices(slab) - 8 }, (_, i) => 8 + i)
    for (const index of rim) {
      const n = normal(slab, index)
      expect(Math.max(...n.map(Math.abs))).toBeCloseTo(1, 6)
    }
  })

  it("checks the wall at the precision of the returned positions", () => {
    const z = 1_000_000
    const triangle = {
      positions: Float32Array.of(0, 0, z, 1, 0, z, 0, 1, z),
      normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
      triangles: Uint32Array.of(0, 1, 2),
    }
    for (const side of ["back", "front", "center"] as const) {
      const error = refused(Space.thicken(triangle, { thickness: 0.01, side }), "thickness", "Float32")
      expect(error.at?.[2]).toBe(z)
      const wall = thickened(triangle, { thickness: 0.125, side })
      const { low, high } = bounds(wall)
      expect((high[2] ?? 0) - (low[2] ?? 0)).toBe(0.125)
      expect(closed(wall)).toBe(true)
    }
    // Each corner moves, but rounding 0.49 up to 0.5 collapses the entire inner shell.
    const box = Space.combine([{ mesh: Space.box(), position: [z, z, z] }])
    refused(Space.thicken(box, { thickness: 0.49 }), "thickness", "Float32")
    refused(Space.thicken(triangle, { thickness: 1e40 }), "thickness", "Float32")
  })

  it("carries texture coordinates, colors, alphas and tangents to every part of the wall", () => {
    // A plane, as a plain mesh to paint.
    const sheet = Space.combine([{ mesh: Space.plane({ width: 1, height: 1 }) }])
    const count = vertices(sheet)
    const painted: Space.Mesh = {
      ...sheet,
      colors: Float32Array.from({ length: count * 3 }, (_, i) => (i % 3) / 2),
      alphas: Float32Array.from({ length: count }, (_, i) => i / count),
      tangents: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 || i % 4 === 3 ? 1 : 0)),
    }
    const slab = thickened(painted, { thickness: 0.1 })
    const total = vertices(slab)
    expect(slab.colors).toHaveLength(total * 3)
    expect(slab.alphas).toHaveLength(total)
    expect(slab.tangents).toHaveLength(total * 4)
    expect(slab.uvs).toHaveLength(total * 2)
    for (let index = 0; index < count; index++) {
      expect(slab.alphas?.[count + index]).toBe(painted.alphas?.[index])
      // The back faces the other way, so `v` runs the other way round its tangent.
      expect(slab.tangents?.[(count + index) * 4 + 3]).toBe(-1)
    }
  })

  it("keeps each surface's material on its own wall, and names the back and the rim", () => {
    // Two panels side by side, each its own surface: a red one and a blue one.
    const left = Space.plane({ width: 1, height: 1 })
    const sheet = Space.combine([
      { mesh: left, position: [-0.5, 0, 0], name: "Red", material: { roughness: 0.2 } },
      { mesh: left, position: [0.5, 0, 0], name: "Blue", material: { roughness: 0.8 } },
    ])
    const plain = thickened(sheet, { thickness: 0.05 })
    expect(plain.surfaces?.map(({ name, triangles }) => [name, triangles])).toEqual([
      ["Red", 2 + 2 + 6],
      ["Blue", 2 + 2 + 6],
    ])
    const named = thickened(sheet, { thickness: 0.05, names: { back: "Inside", rim: "Edge" } })
    expect(named.surfaces?.map(({ name, triangles }) => [name, triangles])).toEqual([
      ["Red", 2],
      ["Inside", 2],
      ["Edge", 6],
      ["Blue", 2],
      ["Inside", 2],
      ["Edge", 6],
    ])
    expect(named.surfaces?.[1]?.material?.roughness).toBe(0.2)
    expect(named.surfaces?.reduce((sum, { triangles }) => sum + triangles, 0)).toBe(named.triangles.length / 3)
  })

  it("makes the same mesh every time", () => {
    const skin = housing()
    const one = thickened(skin, { thickness: 0.03 })
    const other = thickened(skin, { thickness: 0.03 })
    expect(Buffer.from(one.positions.buffer).equals(Buffer.from(other.positions.buffer))).toBe(true)
    expect(Buffer.from(one.triangles.buffer).equals(Buffer.from(other.triangles.buffer))).toBe(true)
  })

  it("says how thick a wall fits where the surface curves too tight for it, and where", () => {
    const error = refused(Space.thicken(housing(), { thickness: 0.4 }), "curve", "turns inside out", 'side: "front"')
    const fits = error.fits ?? 0
    expect(fits).toBeGreaterThan(0.03)
    expect(fits).toBeLessThan(0.4)
    expect(error.message).toContain(`fits ${Number(fits.toPrecision(3))} there at most`)
    expect(error.at).toHaveLength(3)
    // The wall it says fits, a hair thinner, does.
    expect(Result.isSuccess(Space.thicken(housing(), { thickness: fits * 0.98 }))).toBe(true)
  })

  it("says an opening is too small for the wall, where a surface was meant to close to a point", () => {
    const ring = (y: number, width: number) =>
      Array.from({ length: 32 }, (_, i) => {
        const angle = (i / 32) * Math.PI * 2
        return [Math.cos(angle) * width, y, Math.sin(angle) * width] as const
      })
    const nearlyClosed = Space.loft({ sections: [ring(0, 1), ring(0.5, 0.7), ring(0.6, 0.001)], caps: false })
    refused(
      Space.thicken(nearlyClosed, { thickness: 0.03 }),
      "opening",
      "an open edge runs round tighter",
      "single point",
    )
    const closed = Space.loft({ sections: [ring(0, 1), ring(0.5, 0.7), ring(0.6, 0)], caps: false })
    expect(Result.isSuccess(Space.thicken(closed, { thickness: 0.03 }))).toBe(true)
  })

  it("closes welded seams exactly while keeping separate vertices for the UVs", () => {
    const sheet = Space.plane({ width: 1, height: 1 })
    const panels = Space.combine([{ mesh: sheet }, { mesh: sheet, position: [1.000001, 0, 0] }])
    const wall = thickened(panels, { thickness: 0.02 })
    expect(closed(wall, (point) => point.join())).toBe(true)
  })

  it("rejects nested walls that overlap without intersecting triangles", () => {
    const cube = (width: number) => Space.box({ width, height: width, depth: width })
    for (const sizes of [
      [2, 1.8],
      [1.8, 2],
    ]) {
      const nested = Space.combine(sizes.map((width) => ({ mesh: cube(width) })))
      for (const side of ["back", "front", "center"] as const) {
        refused(Space.thicken(nested, { thickness: 0.2, side }), "gap")
        expect(Result.isSuccess(Space.thicken(nested, { thickness: 0.05, side }))).toBe(true)
      }
    }
  })

  it("refuses a wall that runs into another part of the surface", () => {
    // Two sheets, one 0.05 above the other, both facing up: a wall 0.1 in front of the lower one
    // would pass through the upper.
    const sheet = Space.plane({ width: 1, height: 1 })
    const stack = Space.combine([
      { mesh: sheet, rotation: [-90, 0, 0] },
      { mesh: sheet, rotation: [-90, 0, 0], position: [0, 0.05, 0] },
    ])
    refused(Space.thicken(stack, { thickness: 0.1, side: "front" }), "gap", "runs into another part of itself", "0.1")
    expect(Result.isSuccess(Space.thicken(stack, { thickness: 0.04, side: "front" }))).toBe(true)
    // The upper sheet smaller and off center, so nothing lines up: its wall's corners pass through
    // the lower one's.
    const offset = Space.combine([
      { mesh: sheet, rotation: [-90, 0, 0] },
      { mesh: Space.plane({ width: 0.5, height: 0.4 }), rotation: [-90, 0, 0], position: [0.1, 0.05, 0.13] },
    ])
    refused(Space.thicken(offset, { thickness: 0.1, side: "front" }), "gap")
  })

  it("refuses a surface that passes through itself", () => {
    const sheet = Space.plane({ width: 1, height: 1 })
    const crossed = Space.combine([{ mesh: sheet }, { mesh: sheet, rotation: [0, 90, 0] }])
    refused(Space.thicken(crossed, { thickness: 0.01 }), "crossing", "passes through itself")
  })

  it("rejects separate fans welded at a single point, including closed shells", () => {
    for (const [mesh, z] of [
      [Space.plane({ width: 1, height: 1 }), 0],
      [Space.box(), 1],
    ] as const) {
      const touching = Space.combine([{ mesh }, { mesh, position: [1, 1, z] }])
      refused(Space.thicken(touching, { thickness: 0.01 }), "edge", "only at a point")
    }
  })

  it("copies a detailed surface run without using one argument per triangle index", () => {
    const n = 400
    const stride = n + 1
    const positions = new Float32Array(stride * stride * 3)
    const normals = new Float32Array(positions.length)
    const triangles = new Uint32Array(n * n * 6)
    for (let y = 0; y <= n; y++) {
      for (let x = 0; x <= n; x++) {
        const i = y * stride + x
        positions[i * 3] = x
        positions[i * 3 + 1] = y
        normals[i * 3 + 2] = 1
        if (x < n && y < n) triangles.set([i, i + 1, i + stride, i + stride, i + 1, i + stride + 1], (y * n + x) * 6)
      }
    }
    const wall = thickened({ positions, normals, triangles }, { thickness: 0.25 })
    expect(wall.triangles.length).toBe(triangles.length * 2 + 4 * n * 6)
  })

  it("refuses an edge of three triangles, and triangles that face opposite ways", () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1])
    const normals = new Float32Array(15)
    const fan = Uint32Array.from([0, 1, 2, 1, 0, 3, 0, 1, 4])
    refused(
      Space.thicken({ positions, normals, triangles: fan }, { thickness: 0.01 }),
      "edge",
      "more than two triangles",
    )
    const turned = Uint32Array.from([0, 1, 2, 0, 1, 3])
    refused(Space.thicken({ positions, normals, triangles: turned }, { thickness: 0.01 }), "facing", "opposite ways")
  })

  it("refuses a surface folded flat back on itself", () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0.0001])
    const normals = new Float32Array(12)
    const folded = Uint32Array.from([0, 1, 2, 1, 0, 3])
    refused(Space.thicken({ positions, normals, triangles: folded }, { thickness: 0.01 }), "fold", "folds back")
  })

  it("refuses a model that moves, and a thickness that isn't a positive number", () => {
    const still = housing()
    const moving: Space.Mesh = {
      ...still,
      scene: { nodes: [], parts: [], clips: { Wave: { duration: 1, tracks: [] } } },
    }
    refused(Space.thicken(moving, { thickness: 0.01 }), "moves", "clips")
    for (const thickness of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      refused(Space.thicken(still, { thickness }), "thickness", "positive number")
    }
  })
})
