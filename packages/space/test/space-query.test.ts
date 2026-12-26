import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Deform, Space, Video } from "corte-video"
import { Effect, Option, Result, Schema } from "effect"
import { hinged, imported } from "../../../tests/fixtures/gltf.ts"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

type Vec3 = Space.Vec3
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: Vec3) => Math.hypot(...a)
const unit = (a: Vec3): Vec3 => {
  const l = length(a)
  return [a[0] / l, a[1] / l, a[2] / l]
}

// A seeded random, so every run asks the same questions.
const random = (seed: number) => () => {
  seed = (seed * 1_664_525 + 1_013_904_223) >>> 0
  return seed / 2 ** 32
}

// Hills on a grid, made in code: a terrain to stand things on.
const hills = (n: number): Space.Mesh => {
  const positions = new Float32Array((n + 1) * (n + 1) * 3)
  const normals = new Float32Array(positions.length)
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const x = (i / n) * 8 - 4
      const z = (j / n) * 8 - 4
      const k = (i * (n + 1) + j) * 3
      positions.set([x, Math.sin(x * 1.3) * Math.cos(z * 0.9) * 0.6, z], k)
      normals.set(
        unit([
          -1.3 * 0.6 * Math.cos(x * 1.3) * Math.cos(z * 0.9),
          1,
          0.9 * 0.6 * Math.sin(x * 1.3) * Math.sin(z * 0.9),
        ]),
        k,
      )
    }
  }
  const triangles = new Uint32Array(n * n * 6)
  let t = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * (n + 1) + j
      const b = a + 1
      const c = a + n + 1
      const d = c + 1
      triangles.set([a, b, c, b, d, c], t)
      t += 6
    }
  }
  return { positions, normals, triangles }
}

// Every placed triangle, in the world, as the renderer would place it: the answer a hierarchy
// must give, found the slow way.
interface Placed {
  readonly a: Vec3
  readonly b: Vec3
  readonly c: Vec3
  readonly triangle: number
  readonly copy: number
}
const worldTriangles = (mesh: Space.Mesh, chains: ReadonlyArray<ReadonlyArray<Space.Placement>>): Array<Placed> =>
  chains.flatMap((chain, copy) => {
    const place = Space.placement(chain)
    const out: Array<Placed> = []
    for (let t = 0; t < mesh.triangles.length / 3; t++) {
      const corner = (k: number): Vec3 => {
        const v = mesh.triangles[t * 3 + k] ?? 0
        return place([mesh.positions[v * 3] ?? 0, mesh.positions[v * 3 + 1] ?? 0, mesh.positions[v * 3 + 2] ?? 0])
      }
      out.push({ a: corner(0), b: corner(1), c: corner(2), triangle: t, copy })
    }
    return out
  })
const bruteRay = (triangles: ReadonlyArray<Placed>, origin: Vec3, direction: Vec3) => {
  let best: { distance: number; triangle: number; copy: number } | undefined
  const d = unit(direction)
  for (const { a, b, c, triangle, copy } of triangles) {
    // Möller–Trumbore, both sides.
    const e1 = sub(b, a)
    const e2 = sub(c, a)
    const p = cross(d, e2)
    const det = dot(e1, p)
    if (Math.abs(det) < 1e-14) continue
    const s = sub(origin, a)
    const u = dot(s, p) / det
    if (u < 0 || u > 1) continue
    const q = cross(s, e1)
    const v = dot(d, q) / det
    if (v < 0 || u + v > 1) continue
    const distance = dot(e2, q) / det
    if (distance >= 0 && (best === undefined || distance < best.distance)) best = { distance, triangle, copy }
  }
  return best
}
const closestOnTriangle = (p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 => {
  // Ericson, Real-Time Collision Detection, 5.1.5.
  const ab = sub(b, a)
  const ac = sub(c, a)
  const ap = sub(p, a)
  const d1 = dot(ab, ap)
  const d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return a
  const bp = sub(p, b)
  const d3 = dot(ab, bp)
  const d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return b
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, ab, d1 / (d1 - d3))
  const cp = sub(p, c)
  const d5 = dot(ab, cp)
  const d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return c
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, ac, d2 / (d2 - d6))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)))
  const denom = 1 / (va + vb + vc)
  return add(add(a, ab, vb * denom), ac, vc * denom)
}
const bruteNearest = (triangles: ReadonlyArray<Placed>, p: Vec3) => {
  let best = Infinity
  for (const { a, b, c } of triangles) best = Math.min(best, length(sub(closestOnTriangle(p, a, b, c), p)))
  return best
}

const surfacesOf = (parts: Parameters<typeof Space.hittable>[0]) => Result.getOrThrow(Space.hittable(parts))

describe("Space.hit", () => {
  const terrain = hills(24)
  // A batch of three copies, in a group that turns, squashes and shears them.
  const outer: Space.Placement = { position: [0.4, -0.3, 0.2], rotation: [14, 30, -8], scale: [1.3, 0.7, 1.1] }
  const rows: ReadonlyArray<Space.Instance> = [
    { position: [0, 0, 0] },
    { position: [9, 1, 0], rotation: [0, 0, 20], scale: 0.8 },
    { position: [-9, 0.5, 3], rotation: [-10, 45, 0], scale: [1, 2, -1] },
  ]
  const inner: Space.Placement = { rotation: [0, 15, 0], position: [0.1, 0, -0.1] }
  const parts = Space.tags.group
    .placement(outer)
    .children(
      Space.tags.instances
        .key("field")
        .placements(rows)
        .children(Space.tags.mesh(terrain).key("hills").placement(inner)),
    )
  const triangles = worldTriangles(
    terrain,
    rows.map((row) => [outer, row, inner]),
  )
  const surfaces = surfacesOf(parts)

  it("meets what the slow way meets, on every copy, however they're placed", () => {
    const next = random(7)
    let met = 0
    for (let i = 0; i < 2000; i++) {
      const origin: Vec3 = [next() * 30 - 15, next() * 10 - 2, next() * 14 - 7]
      const direction: Vec3 = unit([next() - 0.5, next() - 0.7, next() - 0.5])
      const expected = bruteRay(triangles, origin, direction)
      const found = Space.hit(surfaces, { origin, direction })
      if (expected === undefined) {
        expect(Option.isNone(found)).toBe(true)
        continue
      }
      met++
      const got = Option.getOrThrow(found)
      expect(got.distance).toBeCloseTo(expected.distance, 5)
      expect(length(sub(got.point, add(origin, direction, expected.distance)))).toBeLessThan(1e-5)
      expect(got.rows).toEqual([{ index: expected.copy }])
      expect(got.keys).toEqual(["field", "hills"])
      // The winding of the placed triangle fixes both the normal and its sign.
      const tri = triangles.find((t) => t.copy === expected.copy && t.triangle === got.triangle)
      expect(tri).toBeDefined()
      if (tri !== undefined) {
        const face = unit(cross(sub(tri.b, tri.a), sub(tri.c, tri.a)))
        expect(length(sub(got.faceNormal, face))).toBeLessThan(1e-6)
      }
      expect(got.front).toBe(dot(got.faceNormal, direction) < 0)
      // Its part's own point, placed again, is the point in the world.
      const chain = [outer, rows[expected.copy] ?? {}, inner]
      const back = Space.surfacePoint(chain)(got.local)
      expect(length(sub(back.point, got.point))).toBeLessThan(1e-6)
      expect(length(sub(back.normal, got.normal))).toBeLessThan(1e-6)
    }
    expect(met).toBeGreaterThan(300)
  })

  it("reverses only the geometric normal when mirroring a plane, from either side", () => {
    const plane = surfacesOf(Space.tags.plane.scale([-1, 1, 1]))
    for (const z of [1, -1]) {
      const ray: Space.Ray = { origin: [0.2, 0, z], direction: [0, 0, -z] }
      const first = Option.getOrThrow(Space.hit(plane, ray))
      expect(Space.hits(plane, ray)).toEqual([first])
      for (const hit of [first, Option.getOrThrow(Space.nearest(plane, ray.origin))]) {
        expect(hit.faceNormal[2]).toBe(-1)
        expect(hit.front).toBe(z < 0)
        expect(hit.normal[2]).toBe(1)
        expect(hit.local.normal[2]).toBe(1)
      }
    }
  })

  it("includes a first hit exactly at far, including a zero-width interval", () => {
    const parts = surfacesOf([Space.tags.plane.key("first"), Space.tags.plane.key("second")])
    const ray: Space.Ray = { origin: [0.2, 0, 1], direction: [0, 0, -2], far: 1 }
    for (const near of [0, 1, -1]) {
      const query = { ...ray, near }
      const first = Option.getOrThrow(Space.hit(parts, query))
      expect(first).toEqual(Space.hits(parts, query)[0])
      expect(first.distance).toBe(1)
      expect(first.keys).toEqual(["first"])
    }
    expect(Option.isNone(Space.hit(parts, { ...ray, far: 0.99 }))).toBe(true)
  })

  it("keeps a flattened plane's world and local points, normals, UVs and copy identity", () => {
    const h = Space.tags
    const ray: Space.Ray = { origin: [2.25, 0.25, 2], direction: [0, 0, -1], far: 2 }
    const plane = (depth: number) =>
      surfacesOf(h.instances.placements([{ position: [2, 0, 0], scale: [2, 1, depth] }]).children(h.plane.key("sheet")))
    const flat = plane(0)
    const reference = plane(1)
    const expected = Space.hits(reference, ray)
    expect(expected).toHaveLength(1)
    expect(Space.hits(flat, ray)).toEqual(expected)
    expect(Option.getOrThrow(Space.hit(flat, ray))).toEqual(expected[0])
    expect(Space.nearest(flat, ray.origin)).toEqual(Space.nearest(reference, ray.origin))
    expect(Option.isNone(Space.nearest(flat, ray.origin, { within: 2 }))).toBe(true)
    expect(Space.hits(flat, { ...ray, near: 2.1, far: 3 })).toEqual([])
  })

  it("finds the original height on a flattened terrain across the mesh index", () => {
    const terrain = Space.tags.mesh(hills(12))
    const flat = surfacesOf(terrain.scale([1, 0, 1]))
    const ray: Space.Ray = { origin: [0.375, 3, -0.625], direction: [0, -1, 0] }
    const original = Option.getOrThrow(Space.hit(surfacesOf(terrain), ray))
    const hit = Option.getOrThrow(Space.hit(flat, ray))
    const nearest = Option.getOrThrow(Space.nearest(flat, ray.origin))
    for (const found of [hit, nearest]) {
      expect(found.triangle).toBe(original.triangle)
      expect(length(sub(found.local.point, original.point))).toBeLessThan(1e-6)
      expect(found.distance).toBeCloseTo(3, 8)
    }
  })

  it("keeps the two faces of a flattened box distinct and skips triangles collapsed to a line", () => {
    const h = Space.tags
    const flat = surfacesOf(h.box.scale([1, 1, 0]))
    const ray: Space.Ray = { origin: [0.2, 0, 2], direction: [0, 0, -1] }
    const hits = Space.hits(flat, ray)
    expect(hits).toHaveLength(2)
    expect(hits.map((hit) => hit.local.point[2]).sort((a, b) => a - b)).toEqual([-0.5, 0.5])
    expect(hits.filter((hit) => hit.front)).toHaveLength(1)
    expect(Option.getOrThrow(Space.hit(flat, ray))).toEqual(hits[0])
    const edge = Option.getOrThrow(Space.nearest(flat, [2, 0, 0]))
    expect(Math.abs(edge.local.point[2])).toBe(0.5)
    const line = surfacesOf(
      h.group
        .rotation([31, 15, 22])
        .scale([1, 0, 0])
        .children(h.box.rotation([11, 33, 44])),
    )
    expect(Space.hits(line, ray)).toEqual([])
    expect(Option.isNone(Space.nearest(line, ray.origin))).toBe(true)
  })

  it("keeps to near and far, reaches behind the origin, and gives every hit nearest first", () => {
    const origin: Vec3 = [0.3, 8, 0.1]
    const down: Vec3 = [0.02, -1, 0.01]
    const first = Option.getOrThrow(Space.hit(surfaces, { origin, direction: down }))
    expect(Option.isNone(Space.hit(surfaces, { origin, direction: down, far: first.distance - 1e-6 }))).toBe(true)
    const all = Space.hits(surfaces, { origin: add(origin, down, -50), direction: down, near: -Infinity })
    expect(all.length).toBeGreaterThan(0)
    for (let i = 1; i < all.length; i++) expect(all[i]!.distance).toBeGreaterThanOrEqual(all[i - 1]!.distance)
    const behind = Option.getOrThrow(
      Space.hit(surfaces, { origin: add(origin, down, 30), direction: down, near: -Infinity }),
    )
    expect(behind.distance).toBeLessThan(0)
    expect(length(sub(behind.point, all[0]!.point))).toBeLessThan(1e-6)
    expect(Option.isNone(Space.hit(surfaces, { origin, direction: [0, 0, 0] }))).toBe(true)
  })

  it("gives the same answers whichever way it's called and however often", () => {
    const query: Space.Ray = { origin: [1, 6, -1], direction: [0.1, -1, 0.05] }
    const a = Space.hit(surfaces, query)
    const b = surfaces.pipe(Space.hit(query))
    const c = Space.hit(surfacesOf(parts), query)
    expect(b).toEqual(a)
    expect(c).toEqual(a)
  })
})

describe("Space.nearest", () => {
  it("finds the nearest point the slow way finds, measured in the world through a squash", () => {
    const terrain = hills(12)
    const outer: Space.Placement = { rotation: [20, -35, 10], scale: [2, 0.5, 1.2], position: [1, 0, -1] }
    const surfaces = surfacesOf(Space.tags.group.placement(outer).children(Space.tags.mesh(terrain)))
    const triangles = worldTriangles(terrain, [[outer]])
    const next = random(3)
    for (let i = 0; i < 300; i++) {
      const p: Vec3 = [next() * 16 - 8, next() * 6 - 3, next() * 16 - 8]
      const got = Option.getOrThrow(Space.nearest(surfaces, p))
      expect(got.distance).toBeCloseTo(bruteNearest(triangles, p), 6)
      expect(length(sub(got.point, p))).toBeCloseTo(got.distance, 9)
    }
    expect(Option.isNone(Space.nearest(surfaces, [100, 0, 0], { within: 1 }))).toBe(true)
  })
})

describe("Space.hittable", () => {
  it("meets shapes as they're built, named surfaces, hidden copies left out", () => {
    const parts = Space.tags.group.children(
      Space.tags.box.key("crate").position([0, 0.5, 0]),
      Space.tags.instances
        .placements([{ position: [3, 0.5, 0], opacity: 0 }, { position: [6, 0.5, 0] }])
        .children(Space.tags.sphere.key("ball").geometry({ radius: 0.5 })),
      Space.tags.pointLight.position([0, 5, 0]).style({ color: "#FFFFFF", intensity: 2, range: 8 }),
    )
    const surfaces = surfacesOf(parts)
    const down = (x: number) => Space.hit(surfaces, { origin: [x, 5, 0], direction: [0, -1, 0] })
    expect(Option.getOrThrow(down(0)).point[1]).toBeCloseTo(1, 9)
    expect(Option.getOrThrow(down(0)).keys).toEqual(["crate"])
    expect(Option.isNone(down(3))).toBe(true)
    const ball = Option.getOrThrow(down(6))
    expect(ball.keys).toEqual(["ball"])
    expect(ball.rows).toEqual([{ index: 1 }])
    expect(ball.point[1]).toBeCloseTo(1, 2)
  })

  it("follows a deformation as the renderer bends the mesh", () => {
    const Lift = Deform.field("QueryLift", { params: Schema.Finite, map: ([x, y, z], by) => [x, y, z + by] })
    const plain = surfacesOf(Space.tags.plane.geometry({ width: 2, height: 2 }).rotation([-90, 0, 0]))
    const bent = surfacesOf(
      Space.tags.plane.geometry({ width: 2, height: 2 }).rotation([-90, 0, 0]).deform(Lift.with(1)),
    )
    const down: Space.Ray = { origin: [0.2, 5, 0.1], direction: [0, -1, 0] }
    const flat = Option.getOrThrow(Space.hit(plain, down)).point
    const lifted = Option.getOrThrow(Space.hit(bent, down)).point
    expect(flat[1]).toBeCloseTo(0, 9)
    expect(lifted[1]).toBeCloseTo(1, 6)
  })

  it("hits the finest level of h.detail, which is the part each coarser level stands in for", () => {
    const h = Space.tags
    const hittable = Result.getOrThrow(
      Space.hittable(
        h.detail
          .position([0, 0, -5])
          .levels([
            { pictureHeight: 4, children: h.sphere.key("fine") },
            { children: h.box.key("coarse").geometry({ width: 4, height: 4, depth: 4 }) },
          ]),
      ),
    )
    const hit = Option.getOrThrow(Space.hit(hittable, { origin: [0, 0, 0], direction: [0, 0, -1] }))
    expect(hit.keys).toEqual(["fine"])
    expect(hit.distance).toBeCloseTo(4.5, 2)
  })

  it("meets copies given as columns where the same rows put them", () => {
    const h = Space.tags
    const position = new Float32Array([0, 0, -5, 3, 0, -5, -3, 1, -6])
    const rotation = new Float32Array([0, 45, 0, 0, 0, 30, 10, 0, 0])
    const scale = new Float32Array([1, 2, 0.5])
    const rows = Array.from({ length: 3 }, (_, i) => ({
      position: [position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!] as const,
      rotation: [rotation[i * 3]!, rotation[i * 3 + 1]!, rotation[i * 3 + 2]!] as const,
      scale: scale[i]!,
    }))
    const byColumns = Result.getOrThrow(
      Space.hittable(h.instances.placements({ position, rotation, scale }).children(h.box.key("crate"))),
    )
    const byRows = Result.getOrThrow(Space.hittable(h.instances.placements(rows).children(h.box.key("crate"))))
    for (const x of [-3, -1, 0, 0.3, 3, 3.6]) {
      const ray = { origin: [x, 0.2, 0] as const, direction: [0, 0, -1] as const }
      expect(Space.hits(byColumns, ray)).toEqual(Space.hits(byRows, ray))
    }
    expect(Option.isSome(Space.hit(byColumns, { origin: [3, 0, 0], direction: [0, 0, -1] }))).toBe(true)
  })

  it("sends a solid made in the tree to the timeline's Space.subtract, whose mesh it can query", () => {
    const h = Space.tags
    const refused = Space.hittable(h.group.key("block").children(h.subtract(h.box, h.sphere)))
    expect(Result.isFailure(refused)).toBe(true)
    if (Result.isFailure(refused)) expect(refused.failure.issue).toContain("Space.subtract")
  })

  it("refuses what it can't follow, saying where and what to do", () => {
    const refused = Space.hittable(Space.tags.group.key("deck").children(Space.tags.sprite.key("glint")))
    expect(Result.isFailure(refused)).toBe(true)
    if (Result.isFailure(refused)) {
      expect(refused.failure._tag).toBe("UnhittablePartError")
      expect(refused.failure.at).toContain('"glint"')
      expect(refused.failure.issue).toContain("Leave it out")
    }
  })
})

describe("Space.hittable of a model", () => {
  it.effect("follows its posed nodes, names the node met, and leaves out a node posed invisible", () =>
    Effect.gen(function* () {
      const model = yield* imported(hinged().document)
      for (const time of [0, 0.3, 0.8]) {
        const pose: Space.Pose = { animation: { clip: "Open", time, loop: false } }
        const lid = Result.getOrThrow(Space.nodePlacement(model, "Lid", pose))
        const centre = lid([0, 0, 0])
        const placed = Space.tags.mesh(model).pose(pose).key("laptop")
        const met = Option.getOrThrow(
          Space.hit(surfacesOf(placed), { origin: [centre[0], centre[1], 5], direction: [0, 0, -1] }),
        )
        expect(met.node).toBe("Lid")
        expect(met.keys).toEqual(["laptop"])
        expect(length(sub(met.point, centre))).toBeLessThan(1e-6)
        expect(length(sub(met.local.point, met.point))).toBeLessThan(1e-9)
        const hidden = Space.tags.mesh(model).pose({ ...pose, nodes: { Lid: { visible: false } } })
        const through = Space.hit(surfacesOf(hidden), { origin: [centre[0], centre[1], 5], direction: [0, 0, -1] })
        expect(Option.map(through, (hit) => hit.node)).not.toEqual(Option.some("Lid"))
      }
    }),
  )
})

describe("Space.ray", () => {
  it("goes through the point of the picture Space.project puts what it meets on", () => {
    const box = { x: 10, y: 20, width: 1280, height: 720 }
    const cameras: ReadonlyArray<Space.Camera> = [
      { position: [3, 4, 9], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 38 } },
      { position: [-5, 6, 6], target: [0, 0, 0], projection: { kind: "orthographic", height: 9 } },
    ]
    const surfaces = surfacesOf(Space.tags.mesh(hills(16)).scale([4, 1, 4]))
    for (const camera of cameras) {
      for (const at of [
        { x: 650, y: 400 },
        { x: 300, y: 500 },
        { x: 900, y: 300 },
      ]) {
        const hit = Option.getOrThrow(Space.hit(surfaces, Space.ray(camera, box, at)))
        const back = Space.project(camera, box, hit.point)
        expect(back?.x).toBeCloseTo(at.x, 6)
        expect(back?.y).toBeCloseTo(at.y, 6)
      }
    }
  })
})

describe("Space.hit against the render", () => {
  it.effect.skipIf(!spaceReady)(
    "puts a mark just before each hit in front of the drawn surface, and one just past it behind",
    () =>
      Effect.gen(function* () {
        const terrain = hills(40)
        const outer: Space.Placement = { position: [0.2, -0.5, 0], rotation: [8, 25, -6], scale: [1.4, 0.8, 1.2] }
        const surfaces = surfacesOf(Space.tags.group.placement(outer).children(Space.tags.mesh(terrain)))
        const stage = spaceSource("Query", { meshes: { terrain, cube: Space.box() } })
        const drawer = yield* stage[PrepareId]
        const size = 32
        const next = random(11)
        for (let i = 0; i < 12; i++) {
          const origin: Vec3 = [next() * 6 - 3, 4, next() * 6 + 1]
          const direction = unit([next() * 0.6 - 0.3, -1, -0.4 - next() * 0.4])
          const hit = Option.getOrThrow(Space.hit(surfaces, { origin, direction }))
          const centre = Effect.fnUntraced(function* (offset: number) {
            const rgba = new Uint8Array(size * size * 4)
            yield* drawer.fill(
              { width: size, height: size, rgba },
              {
                // Looking down the ray from its origin, through a lens a degree wide.
                camera: {
                  position: origin,
                  target: add(origin, direction),
                  projection: { kind: "perspective", fov: 1 },
                },
                background: "#000000",
                light: { direction: [0, 1, 0], ambient: 1 },
                things: [
                  { ...outer, things: [{ mesh: "terrain", color: "#0000FF", material: { unlit: true } }] },
                  {
                    mesh: "cube",
                    scale: 0.004 * hit.distance,
                    position: add(origin, direction, hit.distance + offset),
                    color: "#FF0000",
                    material: { unlit: true },
                  },
                ],
              },
            )
            const at = 4 * ((size / 2) * size + size / 2)
            return [...rgba.subarray(at, at + 3)]
          })
          // A hundredth of the way in front shows; a hundredth past is under the surface.
          expect(yield* centre(-0.01 * hit.distance)).toEqual([255, 0, 0])
          expect(yield* centre(0.01 * hit.distance)).toEqual([0, 0, 255])
        }
      }).pipe(Effect.provide(services)),
  )
})

describe("Space queries' types", () => {
  it("take what a view draws, answer in options, and refuse what isn't a part", () => {
    const made = Space.hittable(Space.tags.box)
    expectTypeOf(made).toEqualTypeOf<Result.Result<Space.Hittable, Space.UnhittablePartError>>()
    const parts = Result.getOrThrow(made)
    const ray: Space.Ray = { origin: [0, 5, 0], direction: [0, -1, 0] }
    expectTypeOf(Space.hit(parts, ray)).toEqualTypeOf<Option.Option<Space.Hit>>()
    expectTypeOf(parts.pipe(Space.hits(ray))).toEqualTypeOf<ReadonlyArray<Space.Hit>>()
    expectTypeOf(Space.nearest([0, 0, 0], { within: 2 })(parts)).toEqualTypeOf<Option.Option<Space.Hit>>()
    // A world, parts painted with a drawing, and a list of parts are all parts.
    Space.hittable(Space.tags.world.camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } }))
    Space.hittable([
      Space.tags.box,
      Space.tags.plane.material({ texture: Video.texture({ width: 64, height: 64 }, Video.tags.label.children("ON")) }),
    ])
    // @ts-expect-error A 2D drawing isn't a spatial part.
    Space.hittable(Video.tags.rect)
    // @ts-expect-error The parts are made hittable first: unwrap the Result.
    Space.hit(made, ray)
    // @ts-expect-error A ray goes from an origin.
    Space.hit(parts, { direction: [0, -1, 0] })
  })

  it("decodes a hit and a ray as the Schemas say", () => {
    const parts = surfacesOf(Space.tags.box.key("crate"))
    const met = Option.getOrThrow(Space.hit(parts, { origin: [0.1, 5, 0.2], direction: [0, -1, 0] }))
    expect(Schema.decodeSync(Space.Hit)(met)).toEqual(met)
    expect(Schema.decodeSync(Space.Ray)({ origin: [0, 0, 0], direction: [0, 0, -1], near: -Infinity })).toEqual({
      origin: [0, 0, 0],
      direction: [0, 0, -1],
      near: -Infinity,
    })
  })
})
