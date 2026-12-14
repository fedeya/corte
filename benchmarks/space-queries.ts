import { createHash } from "node:crypto"
import { Deform, Space } from "corte-video"
import { Option, Result, Schema } from "effect"

// What surface queries cost a film: indexing a mesh the first time it's asked about, placing it
// again on later frames, many rays and nearest points against one surface, a batch of many copies,
// a mesh bent anew each frame, and whether the same questions get the same answers.
//
//   bun benchmarks/space-queries.ts

const now = () => performance.now()
const time = <A>(f: () => A): readonly [A, number] => {
  const start = now()
  const value = f()
  return [value, now() - start]
}
const median = (runs: ReadonlyArray<number>) => [...runs].sort((a, b) => a - b)[Math.floor(runs.length / 2)] ?? 0
const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

const hills = (n: number): Space.Mesh => {
  const positions = new Float32Array((n + 1) * (n + 1) * 3)
  const normals = new Float32Array(positions.length)
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const x = (i / n) * 20 - 10
      const z = (j / n) * 20 - 10
      positions.set([x, Math.sin(x) * Math.cos(z), z], (i * (n + 1) + j) * 3)
      normals.set([0, 1, 0], (i * (n + 1) + j) * 3)
    }
  }
  const triangles = new Uint32Array(n * n * 6)
  let t = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * (n + 1) + j
      triangles.set([a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1], t)
      t += 6
    }
  }
  return { positions, normals, triangles }
}
const surfaces = (parts: Parameters<typeof Space.surfaces>[0]) => Result.getOrThrow(Space.surfaces(parts))
// Once to warm the engine up, then measured.
const run = (shown: boolean) => {
  const report: Array<Record<string, string | number>> = []

  // Indexing once, then placing the same mesh again, turned, as the next frame would.
  for (const n of [100, 300]) {
    const mesh = hills(n)
    const [, first] = time(() => surfaces(Space.tags.mesh(mesh)))
    const again = median(
      Array.from({ length: 20 }, (_, frame) => time(() => surfaces(Space.tags.mesh(mesh).rotation([0, frame, 0])))[1]),
    )
    const held = surfaces(Space.tags.group.rotation([10, 20, 0]).children(Space.tags.mesh(mesh)))
    const next = random(1)
    const rays = Array.from({ length: 10_000 }, () => ({
      origin: [next() * 20 - 10, 8, next() * 20 - 10] as const,
      direction: [next() - 0.5, -1, next() - 0.5] as const,
    }))
    const [, cast] = time(() => rays.forEach((ray) => Space.hit(held, ray)))
    const points = rays.map((ray) => ray.origin.map((v, i) => (i === 1 ? v / 4 : v)) as unknown as Space.Vec3)
    const [, near] = time(() => points.forEach((point) => Space.nearest(held, point)))
    report.push({
      triangles: (n * n * 2).toLocaleString("en"),
      "index (ms)": first.toFixed(1),
      "same mesh, next frame (ms)": again.toFixed(3),
      "first hit (µs a ray)": ((cast * 1000) / rays.length).toFixed(1),
      "nearest (µs a point)": ((near * 1000) / points.length).toFixed(1),
    })
  }
  if (shown) {
    console.log("One surface")
    console.table(report)
  }

  // A batch of many copies: placing them, then rays through them.
  const batch: Array<Record<string, string | number>> = []
  for (const copies of [1_000, 10_000]) {
    const side = Math.ceil(Math.sqrt(copies))
    const rows = Array.from({ length: copies }, (_, i) => ({
      position: [(i % side) * 1.5, 0, Math.floor(i / side) * 1.5] as const,
      rotation: [0, (i * 37) % 360, 0] as const,
    }))
    const [crowd, build] = time(() =>
      surfaces(Space.tags.instances.placements(rows).children(Space.tags.sphere.geometry({ radius: 0.5 }))),
    )
    const next = random(2)
    const rays = Array.from({ length: 10_000 }, () => ({
      origin: [next() * side * 1.5, 5, next() * side * 1.5] as const,
      direction: [next() - 0.5, -1, next() - 0.5] as const,
    }))
    const [, cast] = time(() => rays.forEach((ray) => Space.hit(crowd, ray)))
    batch.push({
      copies: copies.toLocaleString("en"),
      "surfaces (ms)": build.toFixed(1),
      "first hit (µs a ray)": ((cast * 1000) / rays.length).toFixed(1),
    })
  }
  if (shown) {
    console.log("A batch of spheres")
    console.table(batch)
  }

  // A mesh bent anew each frame is indexed anew each frame.
  const Swell = Deform.field("Swell", {
    params: Schema.Struct({ seconds: Schema.Finite }),
    map: ([x, y, z], { seconds }) => [x, y, z + 0.3 * Math.sin(x + seconds) * Math.cos(y - seconds)],
  })
  const bent: Array<Record<string, string | number>> = []
  for (const columns of [40, 90, 180]) {
    const resolution = Deform.Resolution.make({ columns, rows: columns })
    const frames = Array.from(
      { length: 10 },
      (_, frame) =>
        time(() =>
          surfaces(
            Space.tags.plane
              .geometry({ width: 16, height: 16, resolution })
              .rotation([-90, 0, 0])
              .deform(Swell.with({ seconds: frame / 24 })),
          ),
        )[1],
    )
    bent.push({ triangles: (columns * columns * 2).toLocaleString("en"), "a frame (ms)": median(frames).toFixed(1) })
  }
  if (shown) {
    console.log("A mesh bent each frame")
    console.table(bent)
  }
}
run(false)
run(true)

// The same questions, asked again, get the same answers, to the last bit.
const answers = () => {
  const held = surfaces(Space.tags.group.rotation([10, 20, 0]).children(Space.tags.mesh(hills(120))))
  const next = random(9)
  return JSON.stringify(
    Array.from({ length: 2_000 }, () =>
      Option.map(Space.hit(held, { origin: [next() * 20 - 10, 8, next() * 20 - 10], direction: [0, -1, 0] }), (hit) => [
        hit.distance,
        hit.triangle,
        ...hit.normal,
      ]),
    ),
  )
}
const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16)
console.log("Same answers twice:", digest(answers()) === digest(answers()), digest(answers()))
