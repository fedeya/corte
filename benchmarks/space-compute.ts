import { BunServices } from "@effect/platform-bun"
import { Effect, Layer, Predicate, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Animation, Film, Skia, Space, Video } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import * as Native from "../packages/runtime/src/native.ts"

// Times a population that changes every frame drawn the way a film draws it today, numbers made
// in JavaScript a frame at a time, against the same population worked out on the GPU by
// Space.compute: a swirling cloud of points, and a field of boxes each lifted by a wave. The boxes
// go four ways: a row a copy (arrays), a row a copy lifted by a computed shader attribute
// (compute), columns of positions made in JavaScript a frame at a time (columns), and columns a
// run computes, which the GPU places the copies from (placed). Each
// frame's pixels are hashed: a shuffled frame has to match the same frame drawn in order. The
// renderer's counters say what each frame handed the GPU, how many draw calls and compute
// dispatches it made, and how many bytes of columns it held.
//
//   bun benchmarks/space-compute.ts                    # every size, every way
//   bun benchmarks/space-compute.ts 100000 cloud       # one size, one scene, every way
//   bun benchmarks/space-compute.ts 1000000 boxes placed   # one size, one scene, one way

const video = { width: 1280, height: 720, fps: 30 }
const frames = 24
type Scene = "cloud" | "boxes"
type Way = "arrays" | "compute" | "columns" | "placed"

// A swirl where inner points turn faster than outer ones: no single turn of the whole cloud.
const Swirl = Space.compute("Swirl", {
  params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }),
  outputs: { position: { size: 3, bounds: { low: [-3, -0.15, -3], high: [3, 0.15, 3] } }, color: { size: 3 } },
  wgsl: `
    let seed = u32(params.seed);
    let r = sqrt(random(input.index, seed)) * 3.0;
    let arm = f32(input.index % 3u) * 2.0943951;
    let a = arm + r * 1.4 + random(input.index, seed + 1u) * 0.5 + params.time / (0.4 + r);
    output.position = vec3f(cos(a) * r, (random(input.index, seed + 2u) - 0.5) * 0.3, sin(a) * r);
    output.color = vec3f(1.0, 0.55 + 0.45 * random(input.index, seed + 3u), 0.3 + 0.7 * r / 3.0);`,
})

// Boxes on a square grid, each raised by a wave that runs across it.
const Wave = Space.compute("Wave", {
  params: Schema.Struct({ time: Schema.Finite, side: Schema.Finite }),
  outputs: { lift: { size: 3, bounds: { low: [0, -0.5, 0], high: [0, 0.5, 0] } } },
  wgsl: `
    let side = u32(params.side);
    let x = f32(input.index % side) / params.side;
    let z = f32(input.index / side) / params.side;
    output.lift = vec3f(0.0, 0.5 * sin(6.2831853 * (x + z) * 2.0 - params.time * 3.0), 0.0);`,
})
// The same boxes, each placed where the wave lifts it.
const Field = Space.compute("Field", {
  params: Schema.Struct({ time: Schema.Finite, side: Schema.Finite }),
  outputs: { position: { size: 3, bounds: { low: [-3, -0.5, -3], high: [3, 0.5, 3] } } },
  wgsl: `
    let side = u32(params.side);
    let x = f32(input.index % side) / params.side;
    let z = f32(input.index / side) / params.side;
    output.position = vec3f(x * 6.0 - 3.0, 0.5 * sin(6.2831853 * (x + z) * 2.0 - params.time * 3.0), z * 6.0 - 3.0);`,
})
const Lift = Space.shader("Lift", {
  params: Schema.Struct({}),
  attributes: { lift: { step: "instance", size: 3 } },
  vertex: { maxDisplacement: () => 0.5 / 0.02, wgsl: "vertex.position += attributes.lift / 0.02;" },
})

const swirl = (count: number, time: number) => {
  const position = new Float32Array(count * 3)
  const color = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(Animation.random(5, i, 0)) * 3
    const a = ((i % 3) * 2 * Math.PI) / 3 + r * 1.4 + Animation.random(5, i, 1) * 0.5 + time / (0.4 + r)
    position[i * 3] = Math.cos(a) * r
    position[i * 3 + 1] = (Animation.random(5, i, 2) - 0.5) * 0.3
    position[i * 3 + 2] = Math.sin(a) * r
    color[i * 3] = 1
    color[i * 3 + 1] = 0.55 + 0.45 * Animation.random(5, i, 3)
    color[i * 3 + 2] = 0.3 + (0.7 * r) / 3
  }
  return { position, color }
}

const film = (scene: Scene, way: Way, count: number) => {
  const side = Math.ceil(Math.sqrt(count))
  const grid = Array.from({ length: count }, (_, i): Space.Instance => ({
    position: [((i % side) / side) * 6 - 3, 0, (Math.floor(i / side) / side) * 6 - 3],
  }))
  const Sky = Space.view({
    name: "Population",
    reads: { time: Video.Time },
    view: (h) => {
      const age = h.reads.time.age
      const world = h.world
        .camera({
          position: [6 * Math.sin(age * 0.3), 3, 6 * Math.cos(age * 0.3)],
          target: [0, 0, 0],
          projection: { kind: "perspective", fov: 40 },
        })
        .environment({ background: "#05060A" })
      if (scene === "cloud") {
        const { position: positions, color: colors } =
          way === "compute" ? Swirl.with({ time: age, seed: 5 }, { count }) : swirl(count, age)
        return world.children(h.points.geometry({ positions, colors, diameter: 0.02 }).material({ unlit: true }))
      }
      const box = h.box.scale(0.02).material({ color: "#8fd3ff", unlit: true })
      if (way === "placed") {
        return world.children(h.instances.placements(Field.with({ time: age, side }, { count })).children(box))
      }
      if (way === "columns") {
        const positions = new Float32Array(count * 3)
        for (let i = 0; i < count; i++) {
          const [u, v] = [(i % side) / side, Math.floor(i / side) / side]
          positions[i * 3] = u * 6 - 3
          positions[i * 3 + 1] = 0.5 * Math.sin(2 * Math.PI * (u + v) * 2 - age * 3)
          positions[i * 3 + 2] = v * 6 - 3
        }
        return world.children(h.instances.placements({ position: positions }).children(box))
      }
      if (way === "compute") {
        const { lift } = Wave.with({ time: age, side }, { count })
        return world.children(h.instances.placements(grid).children(box.material(Lift.with({}, { lift }))))
      }
      const placed = grid.map(({ position: [x, , z] = [0, 0, 0] }, i): Space.Instance => {
        const [u, v] = [(i % side) / side, Math.floor(i / side) / side]
        return { position: [x, 0.5 * Math.sin(2 * Math.PI * (u + v) * 2 - age * 3), z] }
      })
      return world.children(h.instances.placements(placed).children(box))
    },
  })
  const Shot = Video.view({
    name: "Shot",
    view: (h) => h.space(Sky(h, {})).geometry({ width: video.width, height: video.height }),
  })
  return Film.make({ video, timeline: () => Film.shot(Shot, { length: `${frames / video.fps} seconds` }) })
}

const hash = (rgba: Uint8Array) => {
  let h = 2_166_136_261
  for (let i = 0; i < rgba.length; i += 7) h = Math.imul(h ^ (rgba[i] ?? 0), 16_777_619)
  return h >>> 0
}

const Counters = Schema.Struct({
  uploadedBytes: Schema.Finite,
  draws: Schema.Finite,
  dispatches: Schema.Finite,
  columnBytes: Schema.Finite,
})
/** The renderer's counters, as the addon exports them: a call that answers an object to decode. */
type ReadCounters = () => object
const isReadCounters = (value: unknown): value is ReadCounters => Predicate.isFunction(value)
const Addon = Schema.Struct({ spaceCounters: Schema.declare(isReadCounters) })
const counters = Effect.gen(function* () {
  const { exports } = yield* Native.open
  const { spaceCounters } = yield* Schema.decodeUnknownEffect(Addon)(exports)
  return yield* Schema.decodeUnknownEffect(Counters)(spaceCounters())
})

const run = Effect.fnUntraced(function* (scene: Scene, way: Way, count: number) {
  const started = performance.now()
  const prepared = yield* Film.prepare(film(scene, way, count))
  const canvas = yield* (yield* Rasterizer).prepare(prepared.assets)
  const ready = performance.now() - started
  const draw = Effect.fnUntraced(function* (index: number) {
    const start = performance.now()
    const described = yield* prepared.sceneAt(Film.FrameIndex.make(index))
    const after = performance.now()
    const rgba = yield* canvas.rgba(described, { background: "#000000" })
    return { scene: after - start, total: performance.now() - start, hash: hash(rgba) }
  })
  const first = yield* draw(0)
  const before = yield* counters
  const ordered: Array<{ readonly scene: number; readonly total: number; readonly hash: number }> = []
  for (let i = 1; i < frames; i++) ordered.push(yield* draw(i))
  const after = yield* counters
  const order = Array.from({ length: frames - 1 }, (_, i) => i + 1).sort(
    (a, b) => Animation.random(9, a, 0) - Animation.random(9, b, 0),
  )
  let mismatched = 0
  let shuffled = 0
  for (const i of order) {
    const again = yield* draw(i)
    shuffled += again.total
    if (again.hash !== ordered[i - 1]?.hash) mismatched++
  }
  const mean = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0) / values.length
  const perFrame = (key: "uploadedBytes" | "draws" | "dispatches") => (after[key] - before[key]) / (frames - 1)
  return {
    scene,
    way,
    count,
    prepareMs: +(ready + first.total).toFixed(1),
    describeMs: +mean(ordered.map((f) => f.scene)).toFixed(2),
    frameMs: +mean(ordered.map((f) => f.total)).toFixed(2),
    shuffledMs: +(shuffled / order.length).toFixed(2),
    uploadedKiB: Math.round(perFrame("uploadedBytes") / 1024),
    draws: perFrame("draws"),
    dispatches: perFrame("dispatches"),
    columnsMiB: +(after.columnBytes / 1024 / 1024).toFixed(1),
    rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    mismatched,
  }
})

const [only, onlyScene, onlyWay] = process.argv.slice(2)
const plan: ReadonlyArray<readonly [Scene, number]> =
  only === undefined
    ? [
        ["cloud", 10_000],
        ["cloud", 100_000],
        ["cloud", 1_000_000],
        ["cloud", 4_000_000],
        ["boxes", 1000],
        ["boxes", 10_000],
        ["boxes", 50_000],
      ]
    : [[onlyScene === "boxes" ? "boxes" : "cloud", Number(only)]]

const program = Effect.gen(function* () {
  for (const [scene, count] of plan) {
    const ways: ReadonlyArray<Way> =
      scene === "cloud" ? ["arrays", "compute"] : ["arrays", "compute", "columns", "placed"]
    for (const way of ways.filter((way) => onlyWay === undefined || way === onlyWay)) {
      console.log(JSON.stringify(yield* Effect.scoped(run(scene, way, count))))
    }
  }
})

const services = Layer.mergeAll(BunServices.layer, FetchHttpClient.layer)
await Effect.runPromise(program.pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))))
