import { describe, expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { type Assets, Film, Movie, Space, Video, VideoUI } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"

type Vec3 = Space.Vec3
const h = Space.tags

// ─── What a solid is, checked from its triangles ──────────────────────────────────────────────

/** Corners at one point are one corner, as Manifold welds them. */
const welded = (mesh: Space.Mesh) => {
  const ids = new Map<string, number>()
  return Array.from({ length: mesh.positions.length / 3 }, (_, vertex) => {
    const key = [0, 1, 2].map((k) => mesh.positions[vertex * 3 + k]).join()
    const known = ids.get(key)
    if (known !== undefined) return known
    ids.set(key, ids.size)
    return ids.size - 1
  })
}

/** Every edge has two triangles, and they run it opposite ways: the surface closes round a solid. */
const closed = (mesh: Space.Mesh) => {
  const id = welded(mesh)
  const directed = new Map<string, number>()
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = `${id[mesh.triangles[t + k] ?? 0]}>${id[mesh.triangles[t + ((k + 1) % 3)] ?? 0]}`
      directed.set(key, (directed.get(key) ?? 0) + 1)
    }
  }
  for (const [key, count] of directed) {
    const [from, to] = key.split(">")
    if (count !== 1 || directed.get(`${to}>${from}`) !== 1) return false
  }
  return true
}

/** Holes through the solid, from its Euler characteristic, for one closed piece. */
const genus = (mesh: Space.Mesh) => {
  const id = welded(mesh)
  const edges = new Set<string>()
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [id[mesh.triangles[t + k] ?? 0] ?? 0, id[mesh.triangles[t + ((k + 1) % 3)] ?? 0] ?? 0]
      edges.add(a < b ? `${a},${b}` : `${b},${a}`)
    }
  }
  const vertices = new Set(id).size
  return (2 - (vertices - edges.size + mesh.triangles.length / 3)) / 2
}

const point = (mesh: Space.Mesh, vertex: number): Vec3 => [
  mesh.positions[vertex * 3] ?? 0,
  mesh.positions[vertex * 3 + 1] ?? 0,
  mesh.positions[vertex * 3 + 2] ?? 0,
]
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Every vertex normal is a unit vector on the side its triangles face. */
const facingOut = (mesh: Space.Mesh) => {
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    const [a, b, c] = [mesh.triangles[t] ?? 0, mesh.triangles[t + 1] ?? 0, mesh.triangles[t + 2] ?? 0]
    const face = cross(minus(point(mesh, b), point(mesh, a)), minus(point(mesh, c), point(mesh, a)))
    if (Math.hypot(...face) < 1e-12) continue
    for (const vertex of [a, b, c]) {
      const normal: Vec3 = [
        mesh.normals[vertex * 3] ?? 0,
        mesh.normals[vertex * 3 + 1] ?? 0,
        mesh.normals[vertex * 3 + 2] ?? 0,
      ]
      if (Math.abs(Math.hypot(...normal) - 1) > 1e-4 || dot(normal, face) <= 0) return false
    }
  }
  return true
}

/** The triangles of a surface by name, as the mesh's runs say. */
const named = (mesh: Space.Mesh, name: string | undefined) => {
  let from = 0
  let count = 0
  for (const surface of mesh.surfaces ?? []) {
    if (surface.name === name) count += surface.triangles
    from += surface.triangles
  }
  return name === undefined ? count + (mesh.triangles.length / 3 - from) : count
}

// ─── The housing of examples/6.3-astra/Shell.ts, its slot and its section ─────────────────────

/** The housing's outside skin, as Shell.ts lofts it, `width` across at its base. */
const skin = (width: number) => {
  const round = 64
  const ring = (y: number, scale: number) =>
    Array.from({ length: round }, (_, i) => {
      const angle = (i / round) * Math.PI * 2
      const [x, z] = [Math.cos(angle), Math.sin(angle)]
      const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
      return [x * reach * width, y, z * reach * 0.36] as const
    })
  const rings = 16
  return [
    ring(0, 1),
    ...Array.from({ length: rings + 1 }, (_, k) => {
      const turn = (k / rings) * (Math.PI / 2)
      return ring(0.12 + 0.3 * Math.sin(turn), k === rings ? 0 : Math.cos(turn) ** 0.6)
    }),
  ]
}
const shell = (width: number, thickness: number) =>
  Result.getOrThrow(
    Space.thicken(Space.loft({ sections: skin(width), caps: false }), { thickness, names: { rim: "Lip" } }),
  )
const slotted = (width: number, thickness: number, slot: number) =>
  Space.subtract({ mesh: shell(width, thickness) }, [
    { mesh: Space.box({ width: slot, height: 0.04, depth: 0.3 }), position: [0, 0.2, 0.3], name: "Slot" },
  ])
/** The half in front of z = 0, the cut named "Section". */
const halved = (mesh: Space.Mesh) =>
  Space.intersect([
    { mesh },
    { mesh: Space.box({ width: 4, height: 2, depth: 2 }), position: [0, 0.5, 1], name: "Section" },
  ])

/** Whether a point of the plane z = 0 is inside the section the half's "Section" faces fill. */
const inSection = (mesh: Space.Mesh, [x, y]: readonly [number, number]) => {
  let from = 0
  for (const surface of mesh.surfaces ?? []) {
    const to = from + surface.triangles
    if (surface.name === "Section") {
      for (let t = from; t < to; t++) {
        const [a, b, c] = [0, 1, 2].map((k) => point(mesh, mesh.triangles[t * 3 + k] ?? 0))
        if (a === undefined || b === undefined || c === undefined) continue
        const side = (p: Vec3, q: Vec3) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
        const [s, u, v] = [side(a, b), side(b, c), side(c, a)]
        if ((s >= 0 && u >= 0 && v >= 0) || (s <= 0 && u <= 0 && v <= 0)) return true
      }
    }
    from = to
  }
  return false
}

describe("solid booleans on meshes", () => {
  it.effect(
    "cuts a slot through a revised housing's wall: closed, one hole, the cut named, the wall as thick as asked",
    () =>
      Effect.gen(function* () {
        for (const [width, thickness, slot] of [
          [0.6, 0.018, 0.24],
          [0.75, 0.036, 0.4],
        ] as const) {
          const housing = yield* slotted(width, thickness, slot)
          expect(closed(housing)).toBe(true)
          // A real opening, not a shading trick: the slot makes the solid a ring.
          expect(genus(housing)).toBe(1)
          expect(facingOut(housing)).toBe(true)
          expect(named(housing, "Slot")).toBeGreaterThan(0)
          expect(named(housing, "Lip")).toBe(64 * 2)
          // The slot's faces are the cutter's, inside the wall: each lies within the wall's depth.
          const half = yield* halved(housing)
          expect(closed(half)).toBe(true)
          // At the dome's top the section holds the wall, as thick as asked, and nothing below it.
          expect(inSection(half, [0.001, 0.42 - thickness / 2])).toBe(true)
          expect(inSection(half, [0.001, 0.42 - thickness * 1.5])).toBe(false)
          expect(inSection(half, [0.001, 0.42 + thickness / 2])).toBe(false)
          // The front half is cut through the slot's middle, so its section has the slot's gap.
          const uvs = half.uvs ?? new Float32Array()
          expect(uvs.every(Number.isFinite)).toBe(true)
        }
      }),
  )

  it.effect("gives the same triangles every time", () =>
    Effect.gen(function* () {
      const first = yield* slotted(0.6, 0.018, 0.24)
      const second = yield* slotted(0.6, 0.018, 0.24)
      expect(Buffer.from(second.positions.buffer).equals(Buffer.from(first.positions.buffer))).toBe(true)
      expect(Buffer.from(second.triangles.buffer).equals(Buffer.from(first.triangles.buffer))).toBe(true)
      expect(second.surfaces).toEqual(first.surfaces)
    }),
  )

  it.effect("keeps each part's paint, names, texture coordinates and colors on the faces it brings", () =>
    Effect.gen(function* () {
      const block = Space.box({ width: 1, height: 1, depth: 1 })
      const count = block.positions.length / 3
      const painted: Space.Mesh = {
        ...block,
        colors: Float32Array.from({ length: count * 3 }, () => 0.25),
        alphas: Float32Array.from({ length: count }, () => 0.5),
      }
      const bored = yield* Space.subtract({ mesh: painted, name: "Block" }, [
        {
          mesh: Space.cylinder({ radius: 0.25, height: 2 }),
          name: "Bore",
          color: "#ff0000",
          material: { roughness: 0.9 },
        },
      ])
      expect(closed(bored)).toBe(true)
      expect(genus(bored)).toBe(1)
      expect(facingOut(bored)).toBe(true)
      const surfaces = bored.surfaces ?? []
      expect(surfaces.map(({ name }) => name)).toEqual(["Block", "Bore"])
      expect(surfaces[1]).toMatchObject({ baseColor: [1, 0, 0], material: { roughness: 0.9 } })
      const vertices = bored.positions.length / 3
      // The block's color reaches its own faces; the bore, which had none, is white and whole.
      expect(bored.colors).toHaveLength(vertices * 3)
      expect(bored.alphas).toHaveLength(vertices)
      const blockFaces = surfaces[0]?.triangles ?? 0
      for (let t = 0; t < bored.triangles.length / 3; t++) {
        const vertex = bored.triangles[t * 3] ?? 0
        expect(bored.alphas?.[vertex]).toBeCloseTo(t < blockFaces ? 0.5 : 1, 5)
        expect(bored.colors?.[vertex * 3]).toBeCloseTo(t < blockFaces ? 0.25 : 1, 5)
      }
      const uvs = bored.uvs ?? new Float32Array()
      expect(uvs).toHaveLength(vertices * 2)
      expect(uvs.every((value) => value >= -1e-6 && value <= 1 + 1e-6)).toBe(true)
    }),
  )

  it.effect("settles faces in one plane, parts that only touch, flush cuts and thin pieces into closed solids", () =>
    Effect.gen(function* () {
      const box = (size = 1) => Space.box({ width: size, height: size, depth: size })
      const cases = {
        // Two boxes sharing a face: one box twice as wide, the shared face gone.
        touching: Space.union([{ mesh: box() }, { mesh: box(), position: [1, 0, 0] }]),
        // A pocket whose floor is flush with nothing and whose top is flush with the block's top.
        flush: Space.subtract({ mesh: box() }, [{ mesh: box(0.5), position: [0, 0.25, 0] }]),
        // Coincident: a box with itself.
        same: Space.union([{ mesh: box() }, { mesh: box() }]),
        // A sliver a hundred thousandth thick, left by a cutter almost the block's size.
        sliver: Space.subtract({ mesh: box() }, [{ mesh: box(), position: [0, 0, 1e-5] }]),
        // Thin in one axis: a plate 1e-4 thick, cut through.
        plate: Space.subtract({ mesh: Space.box({ width: 1, height: 1e-4, depth: 1 }) }, [
          { mesh: Space.cylinder({ radius: 0.2, height: 1 }) },
        ]),
      }
      for (const [name, made] of Object.entries(cases)) {
        const mesh = yield* made
        expect([name, closed(mesh)]).toEqual([name, true])
        expect([name, facingOut(mesh)]).toEqual([name, true])
      }
      const touching = yield* cases.touching
      const xs = Array.from(
        { length: touching.positions.length / 3 },
        (_, vertex) => touching.positions[vertex * 3] ?? 0,
      )
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([-0.5, 1.5])
      expect(genus(touching)).toBe(0)
      // A box with itself is the box.
      expect((yield* cases.same).triangles.length / 3).toBe(12)
      expect(genus(yield* cases.plate)).toBe(1)
    }),
  )

  it.effect("leaves nothing where parts don't overlap, and the base where a cutter misses", () =>
    Effect.gen(function* () {
      const box = Space.box({ width: 1, height: 1, depth: 1 })
      const apart = yield* Space.intersect([{ mesh: box }, { mesh: box, position: [3, 0, 0] }])
      expect(apart.triangles).toHaveLength(0)
      const missed = yield* Space.subtract({ mesh: box }, [{ mesh: box, position: [3, 0, 0] }])
      expect(missed.triangles.length / 3).toBe(12)
      const gone = yield* Space.subtract({ mesh: box }, [{ mesh: Space.box({ width: 2, height: 2, depth: 2 }) }])
      expect(gone.triangles).toHaveLength(0)
    }),
  )

  it.effect("says which part can't be a solid, why and where", () =>
    Effect.gen(function* () {
      const box = Space.box({ width: 1, height: 1, depth: 1 })
      const refused = (made: Effect.Effect<Space.Mesh, Space.SolidError>) => Effect.flip(made)
      const open = yield* refused(
        Space.subtract({ mesh: box }, [{ mesh: Space.loft({ sections: skin(0.6), caps: false }) }]),
      )
      expect(open).toMatchObject({ _tag: "SolidError", reason: "open", part: 1 })
      expect(open.at).toHaveLength(3)
      expect(open.message).toMatch(/part 1: it is open along an edge at \[.*\].*\.wall\(\{ thickness \}\)/)

      // A box with its first face given twice: three triangles round its edges.
      const doubled: Space.Mesh = {
        ...box,
        triangles: Uint32Array.from([...box.triangles, ...box.triangles.slice(0, 6)]),
      }
      expect(yield* refused(Space.union([{ mesh: doubled }]))).toMatchObject({
        reason: "edge",
        part: 0,
        message: expect.stringMatching(/3 of its triangles share an edge at \[/),
      })

      // A box with one triangle turned inside out.
      const flipped = Uint32Array.from(box.triangles)
      flipped.set([flipped[1] ?? 0, flipped[0] ?? 0], 0)
      expect(yield* refused(Space.union([{ mesh: { ...box, triangles: flipped } }]))).toMatchObject({
        reason: "facing",
      })

      const nan = Float32Array.from(box.positions)
      nan[4] = Number.NaN
      expect(yield* refused(Space.union([{ mesh: { ...box, positions: nan } }]))).toMatchObject({
        reason: "mesh",
        message: expect.stringMatching(/not a finite point/),
      })
      const outside = Uint32Array.from(box.triangles)
      outside[0] = 9999
      expect(yield* refused(Space.union([{ mesh: { ...box, triangles: outside } }]))).toMatchObject({ reason: "mesh" })

      const moving: Space.Mesh = {
        ...box,
        scene: { nodes: [], parts: [], clips: { Wave: { duration: 1, tracks: [] } } },
      }
      expect(yield* refused(Space.intersect([{ mesh: box }, { mesh: moving }]))).toMatchObject({
        reason: "moves",
        part: 1,
      })
      expect(Schema.is(Space.SolidError)(open)).toBe(true)
    }),
  )
})

// ─── The same in a world ──────────────────────────────────────────────────────────────────────

const camera: Space.Camera = {
  position: [1.2, 0.8, 2],
  target: [0, 0.18, 0],
  projection: { kind: "orthographic", height: 1.2 },
}
const viewport = { width: 128, height: 128 }
const sections = skin(0.6)
const housing = (thickness: number, slot: number) =>
  h.subtract(
    h.loft.geometry({ sections, caps: false }).wall({ thickness, names: { rim: "Lip" } }),
    h.box.geometry({ width: slot, height: 0.04, depth: 0.3 }).position([0, 0.2, 0.3]).material({ color: "#00ff00" }),
  )

const captureSolids = (part: Space.Content, shutter = false) => {
  const Moving = Space.view({
    name: "Moving",
    reads: { time: Video.Time },
    view: (g) => g.world.camera(camera).children(g.group.rotation([0, g.reads.time.age, 0]).children(part)),
  })
  return VideoUI.prerender(
    Video.view({
      name: "Solids",
      view: (v) =>
        Video.at(v, { now: Video.makeNow({ age: 1, fps: 24, length: "2 seconds" }) }, () => {
          return shutter
            ? v.space(Moving(v, {})).shutter({ samples: 2, open: 1 })
            : v.space(h.world.camera(camera).children(part))
        }),
    }),
    {},
    viewport,
  )
}

const inspectPieces = ({ scene }: Effect.Success<ReturnType<typeof captureSolids>>) =>
  Inspect.layout(scene, Metrics.empty(), new Map())
    .flatMap((entry) => entry.shapes ?? [])
    .filter((shape) => shape.kind === "piece")

describe("solid booleans in a world", () => {
  it.effect("keeps an empty list in its operand slot even as a subtraction base", () =>
    Effect.gen(function* () {
      const empty = [h.box].filter(() => false)
      const pieces = inspectPieces(
        yield* captureSolids(
          h.group(
            h.subtract(h.box, empty),
            h.subtract(empty, h.box),
            h.intersect(h.box, empty),
            h.union(empty, h.box),
            h.union(empty),
          ),
        ),
      )
      expect(pieces.map(({ operation, triangles }) => [operation, triangles])).toEqual([
        ["subtract", 12],
        ["subtract", 0],
        ["intersect", 0],
        ["union", 12],
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps each occurrence's origin across identical meshes, empty pieces and later worlds", () =>
    Effect.gen(function* () {
      for (const shutter of [false, true]) {
        const first = yield* captureSolids(
          h.group(h.union(h.box), h.subtract(h.box), h.intersect(h.box, h.sphere.position([5, 0, 0]))),
          shutter,
        )
        yield* captureSolids(h.intersect(h.box))
        expect(
          inspectPieces(first).map(({ operation, label, operand, triangles }) => [
            operation,
            label,
            operand,
            triangles,
          ]),
        ).toEqual([
          ["union", "h.box", 0, 12],
          ["subtract", "h.box", 0, 12],
          ["intersect", "h.box", 0, 0],
          ["intersect", "h.sphere", 1, 0],
        ])
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("bakes glass thickness into a boolean like combining the operand first", () =>
    Effect.gen(function* () {
      const glass = { transmission: 1, thickness: 0.25, ior: 1.5 }
      const box = Space.box({ width: 1, height: 1, depth: 1 })
      const pane = { ...box, surfaces: [{ triangles: box.triangles.length / 3, material: glass }] }
      const scale: Vec3 = [1, 2, 3]
      for (const mesh of [pane, Space.combine([{ mesh: pane, rotation: [0, 45, 0], scale: 2 }])]) {
        const { scene } = yield* captureSolids(h.union(h.mesh(mesh).scale(scale)))
        const expected = yield* captureSolids(h.union(h.mesh(Space.combine([{ mesh, scale }]))))
        const actualScreen = scene.root.children[0]
        const reference = expected.scene.root.children[0]
        if (actualScreen?._tag !== "Pixels" || reference?._tag !== "Pixels") return yield* Effect.die("Expected worlds")
        expect(actualScreen.params).toEqual(reference.params)
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws a piece for each operand, painted as it says over what the boolean says", () =>
    Effect.gen(function* () {
      const part = housing(0.018, 0.24)
        .position([0, 0.1, 0])
        .material({ color: "#ff0000", unlit: true })
        .materials({ Lip: { color: "#0000ff" } })
      const Study = Video.view({ name: "Study", view: (v) => v.space(h.world.camera(camera).children(part)) })
      const { scene } = yield* VideoUI.prerender(Study, {}, viewport)
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a spatial world")
      const world = yield* Schema.decodeEffect(Schema.fromJsonString(Space.World))(JSON.stringify(screen.params))
      expect(world.things).toHaveLength(1)
      const group = world.things[0]
      if (group === undefined || !("things" in group)) return yield* Effect.die("Expected a group of pieces")
      expect(group.position).toEqual([0, 0.1, 0])
      expect(group.things).toMatchObject([
        {
          mesh: expect.stringMatching(/^mesh\//),
          color: "#ff0000",
          material: { unlit: true },
          materials: { Lip: { color: "#0000ff" } },
        },
        // The cutter's color goes over the boolean's; the boolean's other fields reach it.
        { mesh: expect.stringMatching(/^mesh\//), color: "#00ff00", material: { unlit: true } },
      ])
      expect(group.things[1]).not.toHaveProperty("materials")
      const entry = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
      expect(entry?.shapes).toMatchObject([
        { kind: "piece", operation: "subtract", operand: 0, of: 2, label: "h.loft with a wall" },
        { kind: "piece", operation: "subtract", operand: 1, of: 2, label: "h.box" },
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("takes a list as one operand, and lists an operand that brings no faces", () =>
    Effect.gen(function* () {
      const bar = (x: number) => h.box.geometry({ width: 0.1, height: 2, depth: 0.1 }).position([x, 0, 0])
      const part = h.subtract(
        // Two bars, each trimmed to the ball: a list is their union, not a third operand.
        h.intersect([bar(-0.2), bar(0.2)], h.sphere.geometry({ radius: 0.5 })),
        // A cutter far from both.
        h.box.position([5, 0, 0]),
      )
      const Study = Video.view({ name: "Study", view: (v) => v.space(h.world.camera(camera).children(part)) })
      const { scene } = yield* VideoUI.prerender(Study, {}, viewport)
      const entry = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
      const pieces = (entry?.shapes ?? []).flatMap((shape) => (shape.kind === "piece" ? [shape] : []))
      expect(pieces.map(({ label, triangles }) => [label, triangles > 0])).toEqual([
        ["h.intersect › h.union › h.box", true],
        ["h.intersect › h.union › h.box", true],
        // The ball rounds the bars' ends.
        ["h.intersect › h.sphere", true],
        // The cutter misses: it's listed, with no faces.
        ["h.box", false],
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("is chosen as a level of h.detail per copy, inside groups, and listed for each level", () =>
    Effect.gen(function* () {
      const size = 32
      // A lens whose picture is as tall as it is far: the near copy sees 5 units, the far one 25.
      const fov = (2 * Math.atan(0.5) * 180) / Math.PI
      const cut = h.subtract(
        h.box.material({ unlit: true, color: "#ff0000" }),
        // A ball that dents the face toward the camera without going through.
        h.sphere.position([0, 0, 0.6]).material({ unlit: true, color: "#00ff00" }),
      )
      const Hall = Space.view({
        name: "Hall",
        view: (g) =>
          g.world
            .camera({ position: [0, 0, 5], projection: { kind: "perspective", fov } })
            .children(
              g.group
                .position([0, 0, 0])
                .children(
                  g.instances
                    .placements([{ position: [0, 0, 0] }, { position: [0, 0, -20] }])
                    .children(
                      g.detail.levels([
                        { pictureHeight: 10, children: g.group(cut) },
                        { children: g.box.material({ unlit: true, color: "#0000ff" }) },
                      ]),
                    ),
                ),
            ),
      })
      const Shot = Video.view({ name: "Shot", view: (v) => v.space(Hall(v, {})) })
      const film = yield* Film.prepare(
        Film.make({
          video: { width: size, height: size, fps: 24 },
          defaultFont: Inter,
          timeline: () => Film.shot(Shot, { length: "1 second" }),
        }),
      )
      const { scene, layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
      const spatial = layout.find((n) => n.kind === "Pixels")
      // The near copy draws the boolean, the far one the plain box.
      expect(spatial?.details).toEqual([
        {
          at: "things[0].things[0].things[0]",
          copies: 2,
          levels: [{ pictureHeight: 10 }, {}],
          chosen: "counted",
          views: [
            { drawn: [1, 1], none: 0, pictureHeight: { least: expect.closeTo(5, 9), most: expect.closeTo(25, 9) } },
          ],
        },
      ])
      // Each operand's faces are listed once for the level that holds them, with the copies round it.
      expect(
        (spatial?.shapes ?? []).flatMap((shape) =>
          shape.kind === "piece" ? [[shape.at, shape.copies, shape.label, shape.triangles > 0]] : [],
        ),
      ).toEqual([
        ["things[0].things[0].things[0].levels[0].things[0].things[0].things[0]", 2, "h.box", true],
        ["things[0].things[0].things[0].levels[0].things[0].things[0].things[1]", 2, "h.sphere", true],
      ])
      if (!spaceReady) return
      const part = scene.root.children[0]
      if (part?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      const drawer = film.assets.sources.get(part.source)
      if (drawer === undefined) return yield* Effect.die("Expected a prepared world")
      const rgba = new Uint8Array(size * size * 4)
      yield* drawer.fill({ width: size, height: size, rgba }, part.params)
      const center = 4 * ((size / 2) * size + size / 2)
      // In the dent the ball made, the near copy shows the ball's faces, painted as the cutter says.
      expect([...rgba.subarray(center, center + 3)]).toEqual([0, 255, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("names the operand that can't be a solid, where the film wrote it", () =>
    Effect.gen(function* () {
      const failing = (name: string, part: Space.Content) =>
        Effect.flip(
          VideoUI.prerender(
            Video.view({ name, view: (v) => v.space(h.world.camera(camera).children(part)) }),
            {},
            viewport,
          ),
        )
      const open = yield* failing("Open", h.subtract(h.box, h.loft.geometry({ sections, caps: false })))
      expect(open.message).toMatch(/h\.subtract: operand 2 of 2, h\.loft: it is open along an edge.*\.wall/)
      const nested = yield* failing(
        "Nested",
        h.union(h.box, h.intersect(h.sphere, h.loft.geometry({ sections, caps: false }))),
      )
      expect(nested.message).toMatch(/operand 3 of 3, h\.intersect › h\.loft: it is open/)
      const aimed = yield* failing("Aimed", h.subtract(h.box, h.box.target([0, 0, 1])))
      expect(aimed.message).toMatch(/Give it a rotation, not a target/)
      const dye = Space.shader("Dye", {
        params: Schema.Struct({}),
        attributes: { red: { step: "vertex", size: 1 } },
        surface: "surface.color.r = attributes.red;",
      })
      const short = yield* failing("Short", h.subtract(h.box.material(dye.with({}, { red: [1] })), h.box))
      expect(short.message).toContain("Dye: attribute red needs 24 vertex rows on the original operand")
      const misnamed = yield* failing("Misnamed", housing(0.018, 0.24).materials({ Rim: { color: "#ff0000" } }))
      expect(misnamed.message).toMatch(/no operand has a surface named "Rim". Its surfaces are "Lip"/)
    }).pipe(Effect.provide(services)),
  )

  it.effect("remaps a mirrored operand even when the vertex count stays the same", () =>
    Effect.gen(function* () {
      const shader = Space.shader("OriginalPoint", {
        params: Schema.Struct({}),
        attributes: { point: { step: "vertex", size: 3 } },
        surface: "surface.color = attributes.point + vec3f(0.5);",
      })
      const box = Space.box()
      const scale: Vec3 = [-2, 1, 1]
      const part = h
        .mesh(box)
        .scale(scale)
        .material(shader.with({}, { point: box.positions }))
      const { scene } = yield* captureSolids(h.union(part))
      const screen = scene.root.children[0]
      if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
      const result = yield* Space.union([{ mesh: box, scale }])
      const expected = Array.from(result.positions, (x, i) => (i % 3 === 0 ? x / -2 : x))
      expect(expected).toHaveLength(box.positions.length)
      expect(expected).not.toEqual(Array.from(box.positions))
      expect(screen.params).toMatchObject({
        things: [{ things: [{ material: { shader: { attributes: [{ name: "point", values: expected }] } } }] }],
      })
    }).pipe(Effect.provide(services)),
  )

  it.effect.skipIf(!spaceReady)(
    "interpolates a cut's vertex attributes and keeps instance rows and later samples",
    () =>
      Effect.gen(function* () {
        const gradient = Space.shader("CutGradient", {
          params: Schema.Struct({}),
          attributes: { coord: { step: "vertex", size: 2 }, blue: { step: "instance", size: 1 } },
          surface: "surface.color = vec3f(attributes.coord, attributes.blue);",
        })
        const box = Space.box()
        const named = { ...box, surfaces: [{ name: "Panel", triangles: box.triangles.length / 3 }] }
        const film = yield* Film.prepare(
          Film.make({
            video: { ...viewport, fps: 24 },
            defaultFont: Inter,
            timeline: () =>
              Film.shot(
                Video.view({
                  name: "Cut gradient",
                  reads: { time: Video.Time },
                  view: (v) => {
                    const age = v.reads.time.age
                    const coord = Array.from(box.positions).flatMap((x, i) => (i % 3 === 0 ? [x + 0.5, age] : []))
                    const paint = gradient.with({}, { coord, blue: [0, 1] })
                    // Keep the left half of the box. Its new edge is halfway between red 0 and 1.
                    const left = h
                      .subtract(h.mesh(named).materials({ Panel: paint }), h.box.position([0.5, 0, 0]).scale([1, 2, 2]))
                      .material({ unlit: true })
                    return v.space(
                      h.world
                        .camera({ position: [0, 0, 4], projection: { kind: "orthographic", height: 2 } })
                        .children(
                          h.instances
                            .placements([{ position: [-0.25, 0, 0] }, { position: [0.75, 0, 0] }])
                            .children(left),
                        ),
                    )
                  },
                }),
                { length: "1 second" },
              ),
          }),
        )
        const { look } = yield* skiaOver(film.assets)
        const draw = (index: number) => film.sceneAt(Film.FrameIndex.make(index)).pipe(Effect.flatMap(look))
        const half = yield* draw(12)
        expect(half.at(16, 64)[0]).toBeLessThan(30)
        expect(half.at(47, 64)[0]).toBeGreaterThanOrEqual(185)
        expect(half.at(47, 64)[0]).toBeLessThanOrEqual(187)
        expect(half.at(47, 64)[1]).toBe(188)
        expect(half.at(47, 64)[2]).toBe(0)
        expect(half.at(111, 64)[2]).toBe(255)
        expect((yield* draw(0)).at(47, 64)[1]).toBe(0)
        expect((yield* draw(12)).pixels).toEqual(half.pixels)
      }).pipe(Effect.provide(services)),
  )

  it.effect.skipIf(!spaceReady)("draws a moving slot like the mesh Space.subtract makes, in any order", () =>
    Effect.gen(function* () {
      const drawn = [12, 0, 18]
      const widthAt = (age: number) => 0.2 + age * 0.2
      // The meshes the frames drawn show, made beforehand as a film reading triangles would.
      const meshes = new Map<number, Space.Mesh>()
      for (const index of drawn) {
        const made = yield* Space.subtract({ mesh: shell(0.6, 0.03), color: "#ff0000" }, [
          {
            mesh: Space.box({ width: widthAt(index / 24), height: 0.04, depth: 0.3 }),
            position: [0, 0.2, 0.3],
            color: "#00ff00",
          },
        ])
        meshes.set(index, made)
      }
      const sample = (tree: boolean) =>
        Film.prepare(
          Film.make({
            video: { ...viewport, fps: 24 },
            defaultFont: Inter,
            timeline: () =>
              Film.shot(
                Video.view({
                  name: "Study",
                  reads: { time: Video.Time },
                  view: (v) => {
                    const slot = widthAt(v.reads.time.age)
                    const mesh = meshes.get(Math.round(v.reads.time.age * 24))
                    const part = tree
                      ? housing(0.03, slot).material({ color: "#ff0000", unlit: true })
                      : mesh && h.mesh(mesh).material({ unlit: true })
                    return v.space(h.world.camera(camera).children(part))
                  },
                }),
                { length: "1 second" },
              ),
          }),
        )
      const tree = yield* sample(true)
      const reference = yield* sample(false)
      const { look } = yield* skiaOver(tree.assets)
      const { look: compare } = yield* skiaOver(reference.assets)
      const frames = []
      for (const index of [...drawn, 12]) {
        const at = Film.FrameIndex.make(index)
        const { pixels } = yield* look(yield* tree.sceneAt(at))
        const expected = yield* compare(yield* reference.sceneAt(at))
        expect(pixels).toEqual(expected.pixels)
        // The housing in red, and the slot's faces, seen through its opening, in green.
        expect(pixels.some((r, i) => i % 4 === 0 && r > 200 && pixels[i + 1] === 0)).toBe(true)
        frames.push(pixels)
      }
      expect(frames[0]).not.toEqual(frames[1])
      expect(frames[0]).toEqual(frames[3])
    }).pipe(Effect.provide(services)),
  )
})

function contracts(model: Assets.ModelFile, show: boolean) {
  const solid = h.box.geometry({ width: 1 })
  // @ts-expect-error a boolean needs operands
  h.group(h.subtract())
  // @ts-expect-error a boolean without operands isn't a part yet
  h.group(h.union.material({ color: "red" }))
  h.group(h.union(solid).material({ color: "red" }).position([0, 1, 0]))
  // A list is one operand, the union of what it holds; a cutter may be a hole.
  h.intersect([solid, solid], solid)
  h.subtract(solid, show && solid, [solid])
  // @ts-expect-error the base is never a hole, so a condition can't shift a cutter into its place
  h.subtract(show && solid, solid)
  // @ts-expect-error a light isn't a solid
  h.union(solid, h.pointLight.position([0, 1, 0]).style({ color: "#ffffff", range: 2 }))
  // @ts-expect-error nor a group
  h.union(solid, h.group(solid))
  // @ts-expect-error nor a card facing the camera
  h.union(solid, h.sprite.geometry({ width: 1 }))
  // @ts-expect-error nor a sheet with no wall
  h.union(solid, h.plane)
  h.union(solid, h.plane.wall({ thickness: 0.1 }), h.mesh(Space.box()))
  // @ts-expect-error a model file is read first, with Space.read
  h.union(solid, h.mesh(model))
  // @ts-expect-error a solid isn't a flat mirror
  h.subtract(solid).reflections("mirror")
  // @ts-expect-error nor are its named faces
  h.subtract(solid).materials({ Lip: { reflections: "mirror" } })
  // @ts-expect-error a material key it doesn't have
  h.intersect(solid).material({ colour: "red" })
  // @ts-expect-error its operands are made into it once: it doesn't deform
  const deforms: keyof ReturnType<typeof h.subtract> = "deform"
  void deforms
}
void contracts
