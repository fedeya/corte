import { BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Animation, Film, Skia, Space, Video } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"

// Times a point cloud drawn with h.points against the same points drawn as instanced sprites,
// static and changing every frame, in order and shuffled, at several population sizes. Each
// frame's pixels are hashed: a shuffled frame has to match the same frame drawn in order.
//
//   bun benchmarks/space-points.ts                 # 1k, 10k and 100k, both ways, plus 1M points
//   bun benchmarks/space-points.ts 10000 points    # one size and one way

const video = { width: 1280, height: 720, fps: 30 }
const frames = 24
type Way = "points" | "sprites"

const galaxy = (count: number) => {
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const arm = i % 3
    const r = Math.sqrt(Animation.random(5, i, 0)) * 3
    const a = (arm * 2 * Math.PI) / 3 + r * 1.4 + Animation.random(5, i, 1) * 0.5
    positions.set([Math.cos(a) * r, (Animation.random(5, i, 2) - 0.5) * 0.3, Math.sin(a) * r], i * 3)
    colors.set([1, 0.55 + 0.45 * Animation.random(5, i, 3), 0.3 + 0.7 * (r / 3)], i * 3)
  }
  return { positions, colors }
}

const film = (way: Way, count: number, changing: boolean) => {
  const still = galaxy(count)
  const rows = Array.from({ length: count }, (_, i): Space.Instance => ({
    position: [still.positions[i * 3] ?? 0, still.positions[i * 3 + 1] ?? 0, still.positions[i * 3 + 2] ?? 0],
  }))
  const dot = Space.tags.sprite.geometry({ shape: "circle", diameter: 0.02 }).material({ unlit: true })
  const Sky = Space.view({
    name: "Galaxy",
    reads: { time: Video.Time },
    view: (h) => {
      const age = h.reads.time.age
      const turn = changing ? age * 0.5 : 0
      const [c, s] = [Math.cos(turn), Math.sin(turn)]
      const world = h.world
        .camera({
          position: [6 * Math.sin(age * 0.3), 3, 6 * Math.cos(age * 0.3)],
          target: [0, 0, 0],
          projection: { kind: "perspective", fov: 40 },
        })
        .environment({ background: "#05060A" })
      if (way === "points") {
        let positions = still.positions
        if (changing) {
          positions = new Float32Array(count * 3)
          for (let i = 0; i < count; i++) {
            const x = still.positions[i * 3] ?? 0
            const z = still.positions[i * 3 + 2] ?? 0
            positions[i * 3] = x * c - z * s
            positions[i * 3 + 1] = still.positions[i * 3 + 1] ?? 0
            positions[i * 3 + 2] = x * s + z * c
          }
        }
        return world.children(
          h.points.geometry({ positions, colors: still.colors, diameter: 0.02 }).material({ unlit: true }),
        )
      }
      const placed = changing
        ? rows.map(({ position: [x, y, z] = [0, 0, 0] }): Space.Instance => ({
            position: [x * c - z * s, y, x * s + z * c],
          }))
        : rows
      return world.children(h.instances.placements(placed).children(dot))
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

const run = Effect.fnUntraced(function* (way: Way, count: number, changing: boolean) {
  const prepared = yield* Film.prepare(film(way, count, changing))
  const canvas = yield* (yield* Rasterizer).prepare(prepared.assets)
  const draw = Effect.fnUntraced(function* (index: number) {
    const start = performance.now()
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(index))
    const described = performance.now()
    const rgba = yield* canvas.rgba(scene, { background: "#000000" })
    return { scene: described - start, total: performance.now() - start, hash: hash(rgba) }
  })
  const first = yield* draw(0)
  const ordered: Array<{ readonly scene: number; readonly total: number; readonly hash: number }> = []
  for (let i = 1; i < frames; i++) ordered.push(yield* draw(i))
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
  return {
    way,
    count,
    changing,
    firstMs: +first.total.toFixed(1),
    describeMs: +mean(ordered.map((f) => f.scene)).toFixed(2),
    frameMs: +mean(ordered.map((f) => f.total)).toFixed(2),
    shuffledMs: +(shuffled / order.length).toFixed(2),
    mismatched,
    rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  }
})

const [only, onlyWay] = process.argv.slice(2)
const sizes = only === undefined ? [1000, 10_000, 100_000] : [Number(only)]
const ways: ReadonlyArray<Way> = onlyWay === "points" || onlyWay === "sprites" ? [onlyWay] : ["points", "sprites"]

const program = Effect.gen(function* () {
  const results = []
  for (const count of sizes) {
    for (const way of ways) {
      for (const changing of [false, true]) {
        const result = yield* Effect.scoped(run(way, count, changing))
        console.log(JSON.stringify(result))
        results.push(result)
      }
    }
  }
  if (only === undefined && ways.includes("points")) {
    for (const changing of [false, true]) {
      const result = yield* Effect.scoped(run("points", 1_000_000, changing))
      console.log(JSON.stringify(result))
    }
  }
})

const services = Layer.mergeAll(BunServices.layer, FetchHttpClient.layer)
await Effect.runPromise(program.pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))))
